import { describe, expect, it } from "vitest";
import { freshDb } from "../src/testUtils.js";
import * as allocationsRepo from "../src/repositories/paymentAllocationsRepository.js";
import { createSale } from "../src/services/salesService.js";

type Db = ReturnType<typeof freshDb>;
const DAY = "2026-11-29";

function sellableProduct(db: Db, name: string, price: number): number {
  const id = Number(
    db
      .prepare(
        "INSERT INTO products(name, type, cost_price, sale_price, qty) VALUES (?, 'accessory', ?, ?, 3)",
      )
      .run(name, Math.floor(price / 2), price).lastInsertRowid,
  );
  db.prepare(
    "INSERT INTO stock_lots(product_id, purchase_item_id, received_at, qty_in, qty_remaining, unit_cost) VALUES (?, NULL, ?, 3, 3, ?)",
  ).run(id, DAY, Math.floor(price / 2));
  db.prepare(
    "INSERT INTO stock_movements(product_id, qty_change, reason, unit_cost) VALUES (?, 3, 'purchase', ?)",
  ).run(id, Math.floor(price / 2));
  return id;
}

function saleInput(productId: number, payments?: Array<{ account: string; amount: number }>) {
  return {
    kind: "products" as const,
    invoice_date: DAY,
    items: [{ kind: "product" as const, product_id: productId, qty: 1, unit_price: 1000 }],
    payments,
  };
}

describe("sale payment allocations (0029 write path)", () => {
  it("allocates the whole cash payment in the same transaction", () => {
    const db = freshDb();
    const productId = sellableProduct(db, "شاحن", 1000);
    const sale = createSale(db, saleInput(productId)) as { id: number };
    const rows = allocationsRepo.allocationsOf(db, "sales_invoice", sale.id);
    expect(rows).toHaveLength(1);
    const tx = db
      .prepare("SELECT ref_type, ref_id, amount FROM transactions WHERE id=?")
      .get(rows[0]!.transaction_id) as { ref_type: string; ref_id: number; amount: number };
    expect(tx).toMatchObject({ ref_type: "sales_invoice", ref_id: sale.id, amount: 1000 });
    expect(rows[0]!.amount).toBe(1000);
    expect(allocationsRepo.invoiceRemaining(db, "sales_invoice", sale.id)).toBe(0);
    db.close();
  });

  it("writes one allocation per split for mixed payments", () => {
    const db = freshDb();
    db.prepare("INSERT INTO accounts(code,name,type) VALUES ('instapay','إنستاباي','instapay')").run();
    const productId = sellableProduct(db, "كابل", 1000);
    const sale = createSale(
      db,
      saleInput(productId, [
        { account: "shop", amount: 400 },
        { account: "instapay", amount: 600 },
      ]),
    ) as { id: number };
    const rows = allocationsRepo.allocationsOf(db, "sales_invoice", sale.id);
    expect(rows).toHaveLength(2);
    expect(rows.map((r) => r.amount).sort((a, b) => a - b)).toEqual([400, 600]);
    const amounts = db
      .prepare(
        `SELECT t.account_id, t.amount, a.code FROM transactions t
         JOIN accounts a ON a.id = t.account_id
         WHERE t.id IN (?, ?) ORDER BY t.id`,
      )
      .all(rows[0]!.transaction_id, rows[1]!.transaction_id) as Array<{
      code: string;
      amount: number;
    }>;
    expect(amounts.map((r) => `${r.code}:${r.amount}`).sort()).toEqual([
      "instapay:600",
      "shop:400",
    ]);
    const duplicates = db
      .prepare(
        `SELECT COUNT(*) AS n FROM (
           SELECT doc_type, doc_id, transaction_id FROM payment_allocations
           GROUP BY doc_type, doc_id, transaction_id HAVING COUNT(*) > 1
         )`,
      )
      .get() as { n: number };
    expect(duplicates.n).toBe(0);
    expect(allocationsRepo.invoiceRemaining(db, "sales_invoice", sale.id)).toBe(0);
    db.close();
  });
});
