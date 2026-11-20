import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { openDb, migrate, type Db } from "../src/db/index.js";
import { buildApp } from "../src/app.js";
import { OwnerSessions } from "../src/auth/ownerSession.js";

let db: Db;
let app: Awaited<ReturnType<typeof buildApp>>;
const date = "2026-11-18";

beforeEach(async () => {
  db = openDb(":memory:");
  migrate(db);
  app = await buildApp({ db, sessions: new OwnerSessions(() => 1_000_000) });
});
afterEach(async () => {
  await app.close();
  db.close();
});

function addProduct(name: string, salePrice: number, qty: number, minQty: number): number {
  const id = Number(
    db
      .prepare(
        "INSERT INTO products(name, type, cost_price, sale_price, qty, min_qty) VALUES (?, 'accessory', ?, ?, ?, ?)",
      )
      .run(name, Math.floor(salePrice / 2), salePrice, qty, minQty).lastInsertRowid,
  );
  if (qty)
    db
      .prepare(
        "INSERT INTO stock_movements(product_id, qty_change, reason, unit_cost) VALUES (?, ?, 'purchase', ?)",
      )
      .run(id, qty, Math.floor(salePrice / 2));
  return id;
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
const movementQty = (id: number) =>
  (
    db
      .prepare("SELECT COALESCE(SUM(qty_change), 0) AS qty FROM stock_movements WHERE product_id = ?")
      .get(id) as { qty: number }
  ).qty;
const projectionQty = (id: number) =>
  (db.prepare("SELECT qty FROM products WHERE id = ?").get(id) as { qty: number }).qty;
const invoiceCount = () =>
  (db.prepare("SELECT COUNT(*) AS count FROM sales_invoices").get() as { count: number }).count;

describe("sales vs min_qty (min_qty is a warning only)", () => {
  it("sells 5 of 6 when min_qty is 3", async () => {
    const id = addProduct("منتج بحد أدنى", 1000, 6, 3);
    const response = await sell(id, 5, 1000);
    expect(response.statusCode).toBe(201);
    expect(movementQty(id)).toBe(1);
    expect(projectionQty(id)).toBe(1);
    expect(invoiceCount()).toBe(1);
  });

  it("still rejects more than the balance and changes nothing", async () => {
    const id = addProduct("منتج بحد أدنى", 1000, 6, 3);
    const response = await sell(id, 7, 1000);
    expect(response.statusCode).toBe(409);
    expect(movementQty(id)).toBe(6);
    expect(projectionQty(id)).toBe(6);
    expect(invoiceCount()).toBe(0);
  });

  it("sells the whole balance even when min_qty is higher", async () => {
    const id = addProduct("منتج بحد أدنى عالي", 1000, 2, 5);
    const response = await sell(id, 2, 1000);
    expect(response.statusCode).toBe(201);
    expect(movementQty(id)).toBe(0);
    expect(projectionQty(id)).toBe(0);
  });
});
