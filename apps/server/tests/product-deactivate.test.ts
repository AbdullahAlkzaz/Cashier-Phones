import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { openDb, migrate, type Db } from "../src/db/index.js";
import {
  activateProduct,
  deactivateProduct,
} from "../src/services/inventoryService.js";

let db: Db;
beforeEach(() => {
  db = openDb(":memory:");
  migrate(db);
});
afterEach(() => {
  db.close();
});

function addProduct(): number {
  return Number(
    db
      .prepare(
        "INSERT INTO products(name, type, cost_price, sale_price, qty) VALUES ('منتج', 'accessory', 0, 100, 0)",
      )
      .run().lastInsertRowid,
  );
}
function move(productId: number, qty: number, reason: "purchase" | "sale"): void {
  db.prepare(
    "INSERT INTO stock_movements(product_id, qty_change, reason, unit_cost) VALUES (?, ?, ?, 0)",
  ).run(productId, qty, reason);
  db.prepare("UPDATE products SET qty = qty + ? WHERE id = ?").run(qty, productId);
}
const isActive = (id: number) =>
  (db.prepare("SELECT is_active FROM products WHERE id = ?").get(id) as { is_active: number })
    .is_active;
const qty = (id: number) =>
  (db.prepare("SELECT qty FROM products WHERE id = ?").get(id) as { qty: number }).qty;
const movementCount = (id: number) =>
  (
    db
      .prepare("SELECT COUNT(*) AS c FROM stock_movements WHERE product_id = ?")
      .get(id) as { c: number }
  ).c;

describe("deactivating a product", () => {
  it("is allowed while stock remains, and stock/history are untouched", () => {
    const id = addProduct();
    move(id, 3, "purchase");
    deactivateProduct(db, id);
    expect(isActive(id)).toBe(0);
    expect(qty(id)).toBe(3);
    expect(movementCount(id)).toBe(1);
  });

  it("can be undone with activate", () => {
    const id = addProduct();
    move(id, 2, "purchase");
    move(id, -2, "sale");
    deactivateProduct(db, id);
    expect(isActive(id)).toBe(0);
    activateProduct(db, id);
    expect(isActive(id)).toBe(1);
  });

  it("rejects an unknown product", () => {
    expect(() => deactivateProduct(db, 9999)).toThrow();
  });
});
