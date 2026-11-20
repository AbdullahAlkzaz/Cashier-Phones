import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { openDb, migrate, type Db } from "../src/db/index.js";
import { buildApp } from "../src/app.js";
import { OwnerSessions } from "../src/auth/ownerSession.js";
import { insertStockLot } from "../src/services/fifoService.js";

let db: Db;
let app: Awaited<ReturnType<typeof buildApp>>;
const date = "2026-11-20";

beforeEach(async () => {
  db = openDb(":memory:");
  migrate(db);
  app = await buildApp({ db, sessions: new OwnerSessions(() => 1_000_000) });
});
afterEach(async () => {
  await app.close();
  db.close();
});

function addProduct(name: string, salePrice: number, costPrice: number): number {
  return Number(
    db
      .prepare(
        "INSERT INTO products(name, type, cost_price, sale_price, qty) VALUES (?, 'accessory', ?, ?, 0)",
      )
      .run(name, costPrice, salePrice).lastInsertRowid,
  );
}

/** Stock without a purchase lot (an opening balance). */
function addUnlotted(productId: number, qty: number, unitCost: number): void {
  db.prepare(
    "INSERT INTO stock_movements(product_id, qty_change, reason, unit_cost) VALUES (?, ?, 'purchase', ?)",
  ).run(productId, qty, unitCost);
  db.prepare("UPDATE products SET qty = qty + ? WHERE id = ?").run(qty, productId);
}

/** Stock that came from a purchase: a movement plus its lot. */
function addLot(productId: number, receivedAt: string, qty: number, unitCost: number): void {
  addUnlotted(productId, qty, unitCost);
  insertStockLot(db, {
    product_id: productId,
    purchase_item_id: null,
    received_at: receivedAt,
    qty,
    unit_cost: unitCost,
  });
}

const sell = (product_id: number, qty: number, unit_price: number) =>
  app.inject({
    method: "POST",
    url: "/api/v1/sales",
    payload: {
      kind: "products",
      invoice_date: date,
      items: [{ kind: "product", product_id, qty, unit_price }],
    },
  });
const lotsOf = (productId: number) =>
  db
    .prepare("SELECT qty_remaining FROM stock_lots WHERE product_id = ? ORDER BY received_at, id")
    .all(productId)
    .map((row) => (row as { qty_remaining: number }).qty_remaining);
const saleLots = () =>
  db
    .prepare("SELECT lot_id, qty, unit_cost FROM sale_item_lots ORDER BY id")
    .all() as Array<{ lot_id: number | null; qty: number; unit_cost: number }>;
const saleItem = (productId: number) =>
  db
    .prepare("SELECT qty, unit_cost, cost_total FROM sales_items WHERE product_id = ?")
    .get(productId) as { qty: number; unit_cost: number; cost_total: number };
const movementQty = (id: number) =>
  (
    db
      .prepare("SELECT COALESCE(SUM(qty_change), 0) AS qty FROM stock_movements WHERE product_id = ?")
      .get(id) as { qty: number }
  ).qty;

describe("FIFO cost lots", () => {
  it("sells the oldest lots first, each at its own purchase price", async () => {
    const id = addProduct("منتج FIFO", 20000, 9000);
    addLot(id, "2026-11-01", 10, 10000);
    addLot(id, "2026-11-08", 10, 12000);
    addLot(id, "2026-11-15", 10, 9000);

    const response = await sell(id, 14, 20000);
    expect(response.statusCode).toBe(201);

    const item = saleItem(id);
    expect(item.cost_total).toBe(10 * 10000 + 4 * 12000);
    expect(item.unit_cost).toBe(10571); // 148000 / 14 rounded, display only
    const used = saleLots();
    expect(used).toHaveLength(2);
    expect(used[0]).toMatchObject({ qty: 10, unit_cost: 10000 });
    expect(used[1]).toMatchObject({ qty: 4, unit_cost: 12000 });
    expect(lotsOf(id)).toEqual([0, 6, 10]);
    expect(movementQty(id)).toBe(16);
  });

  it("a later sale continues from where the previous one stopped", async () => {
    const id = addProduct("منتج FIFO", 20000, 9000);
    addLot(id, "2026-11-01", 10, 10000);
    addLot(id, "2026-11-08", 10, 12000);
    expect((await sell(id, 14, 20000)).statusCode).toBe(201);
    expect((await sell(id, 6, 20000)).statusCode).toBe(201);
    const rows = db
      .prepare("SELECT cost_total FROM sales_items WHERE product_id = ? ORDER BY id")
      .all(id) as Array<{ cost_total: number }>;
    expect(rows.map((r) => r.cost_total)).toEqual([148000, 6 * 12000]);
    expect(lotsOf(id)).toEqual([0, 0]);
  });

  it("consumes stock without a lot first, at products.cost_price", async () => {
    const id = addProduct("رصيد افتتاحي", 20000, 7000);
    addUnlotted(id, 5, 7000);
    addLot(id, "2026-11-10", 5, 9000);

    expect((await sell(id, 7, 20000)).statusCode).toBe(201);
    expect(saleItem(id).cost_total).toBe(5 * 7000 + 2 * 9000);
    const used = saleLots();
    expect(used[0]).toMatchObject({ lot_id: null, qty: 5, unit_cost: 7000 });
    expect(used[1]).toMatchObject({ qty: 2, unit_cost: 9000 });
    expect(lotsOf(id)).toEqual([3]);
  });

  it("rejects selling more than the balance and leaves the lots untouched", async () => {
    const id = addProduct("منتج FIFO", 20000, 9000);
    addLot(id, "2026-11-01", 3, 10000);
    const response = await sell(id, 4, 20000);
    expect(response.statusCode).toBe(409);
    expect(lotsOf(id)).toEqual([3]);
    expect(saleLots()).toHaveLength(0);
    expect(movementQty(id)).toBe(3);
  });
});
