import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { openDb, migrate, type Db } from "../src/db/index.js";
import { buildApp } from "../src/app.js";
import { OwnerSessions } from "../src/auth/ownerSession.js";
import { AppError } from "../src/errors.js";
import { createPurchaseReturn, createSaleReturn } from "../src/services/returnsService.js";

let db: Db;
let app: Awaited<ReturnType<typeof buildApp>>;
const json = (response: { body: string }) => JSON.parse(response.body) as Record<string, any>;
const date = "2026-11-18";

beforeEach(async () => { db = openDb(":memory:"); migrate(db); app = await buildApp({ db, sessions: new OwnerSessions(() => 1_000_000) }); });
afterEach(async () => { await app.close(); db.close(); });

function addProduct(name: string, salePrice: number, qty: number): number {
  const id = Number(db.prepare("INSERT INTO products(name, type, cost_price, sale_price, qty) VALUES (?, 'accessory', ?, ?, ?)").run(name, Math.floor(salePrice / 2), salePrice, qty).lastInsertRowid);
  if (qty) db.prepare("INSERT INTO stock_movements(product_id, qty_change, reason, unit_cost) VALUES (?, ?, 'purchase', ?)").run(id, qty, Math.floor(salePrice / 2));
  return id;
}
function addPhone(imei: string, salePrice: number): number {
  return Number(db.prepare("INSERT INTO phones(brand, model, imei, condition, cost_price, sale_price, status) VALUES ('Apple', 'iPhone', ?, 'new', ?, ?, 'in_stock')").run(imei, Math.floor(salePrice / 2), salePrice).lastInsertRowid);
}
async function sell(kind: "products" | "phones", items: unknown[]): Promise<number> {
  const response = await app.inject({ method: "POST", url: "/api/v1/sales", payload: { kind, invoice_date: date, items } });
  expect(response.statusCode).toBe(201);
  return json(response).id as number;
}
const saleItemId = (invoiceId: number) => (db.prepare("SELECT id FROM sales_items WHERE invoice_id = ?").get(invoiceId) as { id: number }).id;
const postReturn = (payload: Record<string, unknown>) => app.inject({ method: "POST", url: "/api/v1/sale-returns", payload });
const one = <T,>(sql: string, ...params: unknown[]) => db.prepare(sql).get(...params) as T;

describe("sales returns", () => {
  it("refuses a return without an invoice at the schema and service layers", async () => {
    const rejected = await postReturn({
      return_date: date,
      items: [{ sales_item_id: 1 }],
    });
    expect(rejected.statusCode).toBe(400);
    expect(JSON.stringify(rejected.json())).toContain("المرتجع لازم يكون من فاتورة");
    let serviceError: unknown;
    try {
      createSaleReturn(db, {
        sales_invoice_id: 0,
        return_date: date,
        items: [{ sales_item_id: 1, qty: 1, restock: true }],
      });
    } catch (error) {
      serviceError = error;
    }
    expect(serviceError).toBeInstanceOf(AppError);
    expect((serviceError as AppError).code).toBe("SALE_RETURN_REQUIRES_INVOICE");
    expect((serviceError as AppError).messageAr).toBe("المرتجع لازم يكون من فاتورة");
  });

  it("returns part of a product line: stock goes back to its lot, cash goes out, qty is capped", async () => {
    const product = addProduct("شاحن", 1500, 5);
    db.prepare("INSERT INTO stock_lots(product_id, purchase_item_id, received_at, qty_in, qty_remaining, unit_cost) VALUES (?, NULL, ?, 5, 5, 300)").run(product, date);
    const invoice = await sell("products", [{ kind: "product", product_id: product, qty: 3, unit_price: 1500 }]);
    const item = saleItemId(invoice);

    const first = await postReturn({ sales_invoice_id: invoice, return_date: date, items: [{ sales_item_id: item, qty: 2 }] });
    expect(first.statusCode).toBe(201);
    expect(json(first)).toMatchObject({ number: 1, total_refund: 3000, subtotal: 3000, tax: 0, debt_reduction: 0 });
    expect(one<{ qty: number }>("SELECT qty FROM products WHERE id = ?", product).qty).toBe(4);
    expect(one<{ qty: number }>("SELECT SUM(qty_change) AS qty FROM stock_movements WHERE product_id = ?", product).qty).toBe(4);
    expect(one<Record<string, unknown>>("SELECT qty_change, reason, ref_type FROM stock_movements WHERE reason = 'sale_return'")).toMatchObject({ qty_change: 2, ref_type: "sales_return" });
    expect(one<{ qty_remaining: number }>("SELECT qty_remaining FROM stock_lots WHERE product_id = ?", product).qty_remaining).toBe(4);
    expect(one<Record<string, unknown>>("SELECT direction, amount, kind FROM transactions WHERE ref_type = 'sales_return'")).toMatchObject({ direction: "out", amount: 3000, kind: "sale_return" });
    expect(one<{ unit_cost: number }>("SELECT unit_cost FROM sales_return_items").unit_cost).toBe(300);

    const tooMany = await postReturn({ sales_invoice_id: invoice, return_date: date, items: [{ sales_item_id: item, qty: 2 }] });
    expect(tooMany.statusCode).toBe(409);
    const rest = await postReturn({ sales_invoice_id: invoice, return_date: date, items: [{ sales_item_id: item, qty: 1 }] });
    expect(rest.statusCode).toBe(201);
    expect(json(rest).number).toBe(2);
    expect(one<{ qty: number }>("SELECT qty FROM products WHERE id = ?", product).qty).toBe(5);
  });

  it("does not restock a damaged product but still refunds", async () => {
    const product = addProduct("جراب", 1000, 3);
    const invoice = await sell("products", [{ kind: "product", product_id: product, qty: 1, unit_price: 1000 }]);
    const response = await postReturn({ sales_invoice_id: invoice, return_date: date, items: [{ sales_item_id: saleItemId(invoice), qty: 1, restock: false }] });
    expect(response.statusCode).toBe(201);
    expect(one<{ qty: number }>("SELECT qty FROM products WHERE id = ?", product).qty).toBe(2);
    expect(one<{ amount: number }>("SELECT amount FROM transactions WHERE kind = 'sale_return'").amount).toBe(1000);
  });

  it("returns a sold phone to stock once, or marks it damaged", async () => {
    const phone = addPhone("490154203237518", 300000);
    const invoice = await sell("phones", [{ kind: "phone", phone_id: phone, unit_price: 300000 }]);
    const item = saleItemId(invoice);
    const first = await postReturn({ sales_invoice_id: invoice, return_date: date, items: [{ sales_item_id: item }] });
    expect(first.statusCode).toBe(201);
    expect(one<{ status: string }>("SELECT status FROM phones WHERE id = ?", phone).status).toBe("in_stock");
    expect(one<{ amount: number }>("SELECT amount FROM transactions WHERE kind = 'sale_return'").amount).toBe(300000);
    const again = await postReturn({ sales_invoice_id: invoice, return_date: date, items: [{ sales_item_id: item }] });
    expect(again.statusCode).toBe(409);

    const broken = addPhone("356938035643809", 250000);
    const invoice2 = await sell("phones", [{ kind: "phone", phone_id: broken, unit_price: 250000 }]);
    const damaged = await postReturn({ sales_invoice_id: invoice2, return_date: date, items: [{ sales_item_id: saleItemId(invoice2), restock: false }] });
    expect(damaged.statusCode).toBe(201);
    expect(one<{ status: string }>("SELECT status FROM phones WHERE id = ?", broken).status).toBe("damaged");
  });

  function addUnpaidSale(product: number, total = 1000): { invoiceId: number; itemId: number } {
    const invoiceId = Number(
      db.prepare("INSERT INTO sales_invoices(number,kind,invoice_date,subtotal,tax,total,status) VALUES ((SELECT COALESCE(MAX(number),0)+1 FROM sales_invoices),'products',?,?,0,?,'posted')").run(date, total, total).lastInsertRowid,
    );
    const itemId = Number(
      db.prepare("INSERT INTO sales_items(invoice_id,product_id,qty,unit_price,unit_cost,line_total) VALUES (?,?,1,?,?,?)").run(invoiceId, product, total, Math.floor(total / 2), total).lastInsertRowid,
    );
    return { invoiceId, itemId };
  }
  // Full debt: the whole return clears the invoice, no cash row is posted.
  it("reduces an unpaid sale's debt before refunding any cash", async () => {
    const product = addProduct("منتج مسدد", 1000, 2);
    db.prepare("INSERT INTO stock_lots(product_id,purchase_item_id,received_at,qty_in,qty_remaining,unit_cost) VALUES (?,NULL,?,2,2,500)").run(product, date);
    const { invoiceId, itemId } = addUnpaidSale(product);
    const response = await postReturn({ sales_invoice_id: invoiceId, return_date: date, items: [{ sales_item_id: itemId, qty: 1 }] });
    expect(response.statusCode).toBe(201);
    expect(json(response)).toMatchObject({ total_refund: 1000, debt_reduction: 1000 });
    expect(one<{ count: number }>("SELECT COUNT(*) AS count FROM transactions WHERE ref_type = 'sales_return'").count).toBe(0);
    expect(one<{ remaining: number }>("SELECT 1000 - COALESCE((SELECT SUM(amount) FROM payment_allocations WHERE doc_type='sales_invoice' AND doc_id=?),0) - COALESCE((SELECT SUM(debt_reduction) FROM sales_returns WHERE sales_invoice_id=?),0) AS remaining", invoiceId, invoiceId).remaining).toBe(0);
  });

  // Partial debt: only the excess over the remaining debt goes out of the drawer.
  it("refunds only the part of a return above the invoice's remaining debt", async () => {
    const product = addProduct("منتج باقي", 1000, 2);
    db.prepare("INSERT INTO stock_lots(product_id,purchase_item_id,received_at,qty_in,qty_remaining,unit_cost) VALUES (?,NULL,?,2,2,500)").run(product, date);
    const { invoiceId, itemId } = addUnpaidSale(product);
    const txId = Number(db.prepare("INSERT INTO transactions(account_id,direction,amount,kind,ref_type,ref_id,description,business_unit) VALUES ((SELECT id FROM accounts WHERE code='shop'),'in',400,'sale','sales_invoice',?,'دفعة','shop')").run(invoiceId).lastInsertRowid);
    db.prepare("INSERT INTO payment_allocations(party_type,doc_type,doc_id,transaction_id,amount) VALUES ('customer','sales_invoice',?,?,400)").run(invoiceId, txId);

    const response = await postReturn({ sales_invoice_id: invoiceId, return_date: date, items: [{ sales_item_id: itemId, qty: 1 }] });
    expect(response.statusCode).toBe(201);
    expect(json(response)).toMatchObject({ total_refund: 1000, debt_reduction: 600 });
    expect(one<{ amount: number }>("SELECT amount FROM transactions WHERE ref_type = 'sales_return'").amount).toBe(400);
    expect(one<{ remaining: number }>("SELECT 1000 - COALESCE((SELECT SUM(amount) FROM payment_allocations WHERE doc_type='sales_invoice' AND doc_id=?),0) - COALESCE((SELECT SUM(debt_reduction) FROM sales_returns WHERE sales_invoice_id=?),0) AS remaining", invoiceId, invoiceId).remaining).toBe(0);
  });

  it("rejects items of another invoice and repeats of the same request id", async () => {
    const product = addProduct("كابل", 700, 5);
    const a = await sell("products", [{ kind: "product", product_id: product, qty: 1, unit_price: 700 }]);
    const b = await sell("products", [{ kind: "product", product_id: product, qty: 1, unit_price: 700 }]);
    const wrong = await postReturn({ sales_invoice_id: a, return_date: date, items: [{ sales_item_id: saleItemId(b), qty: 1 }] });
    expect(wrong.statusCode).toBe(400);
    const payload = { request_id: "ret-1", sales_invoice_id: a, return_date: date, items: [{ sales_item_id: saleItemId(a), qty: 1 }] };
    const first = await postReturn(payload);
    const second = await postReturn(payload);
    expect(first.statusCode).toBe(201);
    expect(json(second).id).toBe(json(first).id);
    expect(one<{ count: number }>("SELECT COUNT(*) AS count FROM transactions WHERE kind = 'sale_return'").count).toBe(1);
  });
});

function addPurchase(kind: "products" | "phones", total: number): number {
  const supplier = Number(db.prepare("INSERT INTO suppliers(name) VALUES ('مورد')").run().lastInsertRowid);
  const invoice = Number(db.prepare("INSERT INTO purchase_invoices(number, kind, supplier_id, invoice_date, subtotal, total, status) VALUES ((SELECT COALESCE(MAX(number), 0) + 1 FROM purchase_invoices), ?, ?, ?, ?, ?, 'posted')").run(kind, supplier, date, total, total).lastInsertRowid);
  // A paid purchase: one cash row + one allocation (the Part B model).
  const txId = Number(db.prepare("INSERT INTO transactions(account_id, direction, amount, kind, ref_type, ref_id, description, business_unit) VALUES ((SELECT id FROM accounts WHERE code = 'shop'), 'out', ?, 'purchase', 'purchase_invoice', ?, 'شراء', 'shop')").run(total, invoice).lastInsertRowid);
  db.prepare("INSERT INTO payment_allocations(party_type, doc_type, doc_id, transaction_id, amount) VALUES ('supplier', 'purchase_invoice', ?, ?, ?)").run(invoice, txId, total);
  return invoice;
}
function codeOf(fn: () => unknown): string {
  try { fn(); } catch (error) { return (error as AppError).code; }
  return "OK";
}

describe("purchase returns", () => {
  it("sends goods back to the supplier: stock out, cash in, only what is still in stock", () => {
    const product = addProduct("قطعة غيار", 2000, 0);
    const invoice = addPurchase("products", 5000);
    const item = Number(db.prepare("INSERT INTO purchase_items(invoice_id, product_id, qty, unit_cost, line_total) VALUES (?, ?, 5, 1000, 5000)").run(invoice, product).lastInsertRowid);
    db.prepare("INSERT INTO stock_lots(product_id, purchase_item_id, received_at, qty_in, qty_remaining, unit_cost) VALUES (?, ?, ?, 5, 5, 1000)").run(product, item, date);
    db.prepare("INSERT INTO stock_movements(product_id, qty_change, reason, unit_cost) VALUES (?, 5, 'purchase', 1000)").run(product);
    db.prepare("UPDATE products SET qty = 5 WHERE id = ?").run(product);

    const result = createPurchaseReturn(db, { purchase_invoice_id: invoice, return_date: date, items: [{ purchase_item_id: item, qty: 2 }] });
    expect(result).toMatchObject({ number: 1, total_refund: 2000 });
    expect(one<{ qty: number }>("SELECT qty FROM products WHERE id = ?", product).qty).toBe(3);
    expect(one<{ qty: number }>("SELECT SUM(qty_change) AS qty FROM stock_movements WHERE product_id = ?", product).qty).toBe(3);
    expect(one<{ qty_remaining: number }>("SELECT qty_remaining FROM stock_lots WHERE product_id = ?", product).qty_remaining).toBe(3);
    expect(one<Record<string, unknown>>("SELECT direction, amount, kind FROM transactions WHERE ref_type = 'purchase_return'")).toMatchObject({ direction: "in", amount: 2000, kind: "purchase_return" });

    expect(codeOf(() => createPurchaseReturn(db, { purchase_invoice_id: invoice, return_date: date, items: [{ purchase_item_id: item, qty: 4 }] }))).toBe("RETURN_QTY_EXCEEDED");
    db.prepare("UPDATE stock_lots SET qty_remaining = 1 WHERE product_id = ?").run(product); // part of the batch was sold
    expect(codeOf(() => createPurchaseReturn(db, { purchase_invoice_id: invoice, return_date: date, items: [{ purchase_item_id: item, qty: 2 }] }))).toBe("RETURN_LOT_SHORT");
    expect(one<{ count: number }>("SELECT COUNT(*) AS count FROM purchase_returns").count).toBe(1);
  });

  it("returns an in-stock phone to the supplier once; a sold phone cannot be returned", () => {
    const phone = addPhone("490154203237518", 300000);
    const invoice = addPurchase("phones", 150000);
    const item = Number(db.prepare("INSERT INTO purchase_items(invoice_id, phone_id, qty, unit_cost, line_total) VALUES (?, ?, 1, 150000, 150000)").run(invoice, phone).lastInsertRowid);
    const result = createPurchaseReturn(db, { purchase_invoice_id: invoice, return_date: date, items: [{ purchase_item_id: item, qty: 1 }] });
    expect(result).toMatchObject({ total_refund: 150000 });
    expect(one<{ status: string }>("SELECT status FROM phones WHERE id = ?", phone).status).toBe("returned_to_supplier");
    expect(one<{ amount: number }>("SELECT amount FROM transactions WHERE kind = 'purchase_return'").amount).toBe(150000);
    expect(codeOf(() => createPurchaseReturn(db, { purchase_invoice_id: invoice, return_date: date, items: [{ purchase_item_id: item, qty: 1 }] }))).toBe("RETURN_QTY_EXCEEDED");

    const sold = addPhone("356938035643809", 250000);
    db.prepare("UPDATE phones SET status = 'sold' WHERE id = ?").run(sold);
    const invoice2 = addPurchase("phones", 125000);
    const item2 = Number(db.prepare("INSERT INTO purchase_items(invoice_id, phone_id, qty, unit_cost, line_total) VALUES (?, ?, 1, 125000, 125000)").run(invoice2, sold).lastInsertRowid);
    expect(codeOf(() => createPurchaseReturn(db, { purchase_invoice_id: invoice2, return_date: date, items: [{ purchase_item_id: item2, qty: 1 }] }))).toBe("RETURN_PHONE_NOT_IN_STOCK");
  });
});
