import { describe, expect, test } from "vitest";
import { freshDb, signedSum } from "../testUtils.js";
import { getAccountsDebts, getFinancialPosition } from "./accountsService.js";

type Db = ReturnType<typeof freshDb>;

function cash(db: Db, code: string, direction: "in" | "out", amount: number) {
  const account = db.prepare("SELECT id FROM accounts WHERE code = ?").get(code) as { id: number };
  db.prepare(
    `INSERT INTO transactions(account_id, direction, amount, kind, ref_type, business_unit)
     VALUES (?, ?, ?, 'adjustment', 'test', 'shop')`,
  ).run(account.id, direction, amount);
}

function stock(db: Db) {
  const productId = Number(
    db
      .prepare("INSERT INTO products(name, type, cost_price, qty) VALUES ('قطعة', 'accessory', 1500, 4)")
      .run().lastInsertRowid,
  );
  db.prepare(
    `INSERT INTO stock_lots(product_id, received_at, qty_in, qty_remaining, unit_cost)
     VALUES (?, '2026-11-01', 4, 4, 1500)`,
  ).run(productId);
  db.prepare(
    `INSERT INTO phones(brand, model, imei, condition, cost_price, status)
     VALUES ('Samsung', 'A15', '356000000000001', 'new', 8000, 'in_stock')`,
  ).run();
  return 4 * 1500 + 8000;
}

describe("financial position figures match their sources", () => {
  test("cash equals the sum of transaction balances, and debts match the debts screen", () => {
    const db = freshDb();
    cash(db, "shop", "in", 120_000);
    cash(db, "repair", "in", 30_000);
    cash(db, "shop", "out", 20_000);

    db.prepare("INSERT INTO customers(name) VALUES ('عميل مركز مالي')").run();
    const customerId = Number(
      (db.prepare("SELECT id FROM customers LIMIT 1").get() as { id: number }).id,
    );
    db.prepare(
      "INSERT INTO customer_openings(customer_id, opening_date, total) VALUES (?, '2026-11-20', 40000)",
    ).run(customerId);

    db.prepare("INSERT INTO suppliers(name) VALUES ('مورد مركز مالي')").run();
    const supplierId = Number(
      (db.prepare("SELECT id FROM suppliers LIMIT 1").get() as { id: number }).id,
    );
    db.prepare(
      `INSERT INTO purchase_invoices(number, kind, supplier_id, invoice_date, subtotal, total)
       VALUES (1, 'products', ?, '2026-11-18', 25000, 25000)`,
    ).run(supplierId);

    const stockCost = stock(db);
    const position = getFinancialPosition(db);
    const debts = getAccountsDebts(db, { page: 1, pageSize: 10 });

    const shop = db.prepare("SELECT id FROM accounts WHERE code = 'shop'").get() as { id: number };
    const repair = db.prepare("SELECT id FROM accounts WHERE code = 'repair'").get() as { id: number };
    expect(position.cash).toBe(signedSum(db, shop.id) + signedSum(db, repair.id));
    expect(position.stock_cost).toBe(stockCost);
    expect(position.receivables).toBe(debts.totals.receivables);
    expect(position.payables).toBe(debts.totals.payables);
    expect(position.receivables).toBe(40_000);
    expect(position.payables).toBe(25_000);
    expect(position.net).toBe(
      position.cash + position.stock_cost + position.receivables - position.payables,
    );
    db.close();
  });
});
