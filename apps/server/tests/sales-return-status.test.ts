import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { openDb, migrate, type Db } from "../src/db/index.js";
import { buildApp } from "../src/app.js";
import { OwnerSessions } from "../src/auth/ownerSession.js";

let db: Db;
let app: Awaited<ReturnType<typeof buildApp>>;
const json = (response: { body: string }) => JSON.parse(response.body) as Record<string, any>;
const date = "2026-11-18";

beforeEach(async () => { db = openDb(":memory:"); migrate(db); app = await buildApp({ db, sessions: new OwnerSessions(() => 1_000_000) }); });
afterEach(async () => { await app.close(); db.close(); });

function addProduct(name: string, salePrice: number, qty: number): number {
  const id = Number(db.prepare("INSERT INTO products(name, type, cost_price, sale_price, qty) VALUES (?, 'accessory', ?, ?, ?)").run(name, Math.floor(salePrice / 2), salePrice, qty).lastInsertRowid);
  db.prepare("INSERT INTO stock_movements(product_id, qty_change, reason, unit_cost) VALUES (?, ?, 'purchase', ?)").run(id, qty, Math.floor(salePrice / 2));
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
const itemIds = (invoiceId: number) => (db.prepare("SELECT id FROM sales_items WHERE invoice_id = ? ORDER BY id").all(invoiceId) as Array<{ id: number }>).map((r) => r.id);
const postReturn = (payload: Record<string, unknown>) => app.inject({ method: "POST", url: "/api/v1/sale-returns", payload });
const listSales = async (query = "") => json(await app.inject({ method: "GET", url: `/api/v1/sales${query}` })).items as Array<Record<string, any>>;
const statusOf = async (invoice: number) => (await listSales()).find((s) => s.id === invoice)!;

describe("sale return status (derived)", () => {
  it("goes none -> partial -> full and never changes the invoice", async () => {
    const product = addProduct("شاحن", 1500, 10);
    const invoice = await sell("products", [{ kind: "product", product_id: product, qty: 3, unit_price: 1500 }]);
    const [item] = itemIds(invoice);
    const before = db.prepare("SELECT subtotal, tax, total, status FROM sales_invoices WHERE id = ?").get(invoice);
    const itemsBefore = db.prepare("SELECT * FROM sales_items WHERE invoice_id = ?").all(invoice);

    expect(await statusOf(invoice)).toMatchObject({ return_status: "none", returned_qty: 0, returned_total: 0 });

    expect((await postReturn({ sales_invoice_id: invoice, return_date: date, items: [{ sales_item_id: item, qty: 1 }] })).statusCode).toBe(201);
    expect(await statusOf(invoice)).toMatchObject({ return_status: "partial", returned_qty: 1, returned_total: 1500 });

    expect((await postReturn({ sales_invoice_id: invoice, return_date: date, items: [{ sales_item_id: item, qty: 2 }] })).statusCode).toBe(201);
    expect(await statusOf(invoice)).toMatchObject({ return_status: "full", returned_qty: 3, returned_total: 4500 });

    expect(db.prepare("SELECT subtotal, tax, total, status FROM sales_invoices WHERE id = ?").get(invoice)).toEqual(before);
    expect(db.prepare("SELECT * FROM sales_items WHERE invoice_id = ?").all(invoice)).toEqual(itemsBefore);
  });

  it("is partial when only one of two lines is returned", async () => {
    const a = addProduct("جراب", 1000, 5);
    const b = addProduct("كابل", 500, 5);
    const invoice = await sell("products", [
      { kind: "product", product_id: a, qty: 1, unit_price: 1000 },
      { kind: "product", product_id: b, qty: 1, unit_price: 500 },
    ]);
    const [first] = itemIds(invoice);
    expect((await postReturn({ sales_invoice_id: invoice, return_date: date, items: [{ sales_item_id: first, qty: 1 }] })).statusCode).toBe(201);
    expect(await statusOf(invoice)).toMatchObject({ return_status: "partial", returned_qty: 1, returned_total: 1000 });
  });

  it("marks an invoice with a returned phone as full", async () => {
    const phone = addPhone("490154203237518", 300000);
    const invoice = await sell("phones", [{ kind: "phone", phone_id: phone, unit_price: 300000 }]);
    expect((await postReturn({ sales_invoice_id: invoice, return_date: date, items: [{ sales_item_id: itemIds(invoice)[0] }] })).statusCode).toBe(201);
    expect(await statusOf(invoice)).toMatchObject({ return_status: "full", returned_total: 300000 });
  });

  it("filters by return_filter and exposes the fields on the detail", async () => {
    const product = addProduct("شاحن", 1500, 10);
    const plain = await sell("products", [{ kind: "product", product_id: product, qty: 1, unit_price: 1500 }]);
    const returned = await sell("products", [{ kind: "product", product_id: product, qty: 2, unit_price: 1500 }]);
    await postReturn({ sales_invoice_id: returned, return_date: date, items: [{ sales_item_id: itemIds(returned)[0], qty: 1 }] });

    expect((await listSales("?return_filter=has_return")).map((s) => s.id)).toEqual([returned]);
    expect((await listSales("?return_filter=none")).map((s) => s.id)).toEqual([plain]);
    expect((await listSales("?return_filter=all")).length).toBe(2);

    const detail = json(await app.inject({ method: "GET", url: `/api/v1/sales/${returned}` }));
    expect(detail).toMatchObject({ return_status: "partial", returned_qty: 1, returned_total: 1500 });
  });
});
