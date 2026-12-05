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
  if (qty) db.prepare("INSERT INTO stock_movements(product_id, qty_change, reason, unit_cost) VALUES (?, ?, 'purchase', ?)").run(id, qty, Math.floor(salePrice / 2));
  return id;
}

function addPhone(imei: string, salePrice: number): number {
  return Number(db.prepare("INSERT INTO phones(brand, model, imei, condition, cost_price, sale_price, status) VALUES ('Apple', 'iPhone', ?, 'new', ?, ?, 'in_stock')").run(imei, Math.floor(salePrice / 2), salePrice).lastInsertRowid);
}

const productLine = (product_id: number, qty: number, unit_price: number) => ({ kind: "product", product_id, qty, unit_price });
const phoneLine = (phone_id: number, unit_price: number) => ({ kind: "phone", phone_id, unit_price });

describe("sales posting", () => {
  it("sells one and multiple products, decreases stock, and receives cash in shop", async () => {
    const charger = addProduct("شاحن", 1500, 5);
    const cable = addProduct("كابل", 700, 4);
    const response = await app.inject({ method: "POST", url: "/api/v1/sales", payload: { request_id: "sale-products-1", kind: "products", invoice_date: date, items: [productLine(charger, 2, 1500), productLine(cable, 1, 700)] } });
    expect(response.statusCode).toBe(201);
    const sale = json(response);
    expect(sale.number).toBe(1);
    expect(sale.subtotal).toBe(3700);
    expect(sale.tax).toBe(0);
    expect(sale.total).toBe(3700);
    expect((db.prepare("SELECT qty FROM products WHERE id = ?").get(charger) as { qty: number }).qty).toBe(3);
    expect((db.prepare("SELECT SUM(qty_change) AS qty FROM stock_movements WHERE product_id = ?").get(charger) as { qty: number }).qty).toBe(3);
    expect((db.prepare("SELECT qty_change, reason, ref_type, ref_id FROM stock_movements WHERE ref_id = ? AND product_id = ?").get(sale.id, charger) as Record<string, unknown>)).toMatchObject({ qty_change: -2, reason: "sale", ref_type: "sales_invoice", ref_id: sale.id });
    expect((db.prepare("SELECT direction, amount, kind, ref_id, account_id FROM transactions WHERE ref_type = 'sales_invoice' AND ref_id = ?").get(sale.id) as Record<string, unknown>)).toMatchObject({ direction: "in", amount: 3700, kind: "sale", ref_id: sale.id });
  });

  it("rejects insufficient or inactive products without changing data", async () => {
    const low = addProduct("مخزون قليل", 1000, 1);
    const insufficient = await app.inject({ method: "POST", url: "/api/v1/sales", payload: { kind: "products", invoice_date: date, items: [productLine(low, 2, 1000)] } });
    expect(insufficient.statusCode).toBe(409);
    expect((db.prepare("SELECT qty FROM products WHERE id = ?").get(low) as { qty: number }).qty).toBe(1);
    db.prepare("UPDATE products SET is_active = 0 WHERE id = ?").run(low);
    const inactive = await app.inject({ method: "POST", url: "/api/v1/sales", payload: { kind: "products", invoice_date: date, items: [productLine(low, 1, 1000)] } });
    expect(inactive.statusCode).toBe(409);
    expect((db.prepare("SELECT COUNT(*) AS count FROM sales_invoices").get() as { count: number }).count).toBe(0);
  });

  it("sells more than half the stock (regression) and reports INSUFFICIENT_STOCK only when truly short", async () => {
    // Regression: decrementProductQty used to re-check stock after inserting the -qty
    // movement, so selling more than half the balance falsely failed (5 - 3 < 3).
    const product = addProduct("مخزون كافٍ", 1000, 5);
    const ok = await app.inject({ method: "POST", url: "/api/v1/sales", payload: { kind: "products", invoice_date: date, items: [productLine(product, 3, 1000)] } });
    expect(ok.statusCode).toBe(201);
    expect((db.prepare("SELECT qty FROM products WHERE id = ?").get(product) as { qty: number }).qty).toBe(2);

    const over = await app.inject({ method: "POST", url: "/api/v1/sales", payload: { kind: "products", invoice_date: date, items: [productLine(product, 3, 1000)] } });
    expect(over.statusCode).toBe(409);
    expect(json(over).code).toBe("INSUFFICIENT_STOCK");
    expect((db.prepare("SELECT qty FROM products WHERE id = ?").get(product) as { qty: number }).qty).toBe(2);
    expect((db.prepare("SELECT COUNT(*) AS count FROM sales_invoices").get() as { count: number }).count).toBe(1);
  });

  it("sells a phone once and changes its status", async () => {
    const phone = addPhone("490154203237518", 300000);
    const first = await app.inject({ method: "POST", url: "/api/v1/sales", payload: { kind: "phones", invoice_date: date, items: [phoneLine(phone, 300000)] } });
    expect(first.statusCode).toBe(201);
    expect((db.prepare("SELECT status FROM phones WHERE id = ?").get(phone) as { status: string }).status).toBe("sold");
    const second = await app.inject({ method: "POST", url: "/api/v1/sales", payload: { kind: "phones", invoice_date: date, items: [phoneLine(phone, 300000)] } });
    expect(second.statusCode).toBe(409);
    expect((db.prepare("SELECT COUNT(*) AS count FROM sales_invoices").get() as { count: number }).count).toBe(1);
  });

  it("rejects duplicate items, changed sale price, and repeated request id", async () => {
    const product = addProduct("جراب", 1200, 3);
    const duplicate = await app.inject({ method: "POST", url: "/api/v1/sales", payload: { kind: "products", invoice_date: date, items: [productLine(product, 1, 1200), productLine(product, 1, 1200)] } });
    expect(duplicate.statusCode).toBe(400);
    const changed = await app.inject({ method: "POST", url: "/api/v1/sales", payload: { kind: "products", invoice_date: date, items: [productLine(product, 1, 1300)] } });
    expect(changed.statusCode).toBe(409);
    const payload = { request_id: "same-sale", kind: "products", invoice_date: date, items: [productLine(product, 1, 1200)] };
    const first = await app.inject({ method: "POST", url: "/api/v1/sales", payload });
    const second = await app.inject({ method: "POST", url: "/api/v1/sales", payload });
    expect(first.statusCode).toBe(201);
    expect(second.statusCode).toBe(201);
    expect(json(second).id).toBe(json(first).id);
    expect((db.prepare("SELECT COUNT(*) AS count FROM sales_invoices").get() as { count: number }).count).toBe(1);
    expect((db.prepare("SELECT COUNT(*) AS count FROM transactions").get() as { count: number }).count).toBe(1);
  });

  it("snapshots enabled tax and rolls back concurrent phone sales", async () => {
    db.prepare("UPDATE settings SET value = '1' WHERE key = 'tax_enabled'").run();
    db.prepare("UPDATE settings SET value = '1400' WHERE key = 'tax_rate_bp'").run();
    const product = addProduct("سماعة", 10000, 2);
    const taxed = await app.inject({ method: "POST", url: "/api/v1/sales", payload: { kind: "products", invoice_date: date, items: [productLine(product, 1, 10000)] } });
    expect(json(taxed)).toMatchObject({ subtotal: 10000, tax_rate_bp: 1400, tax: 1400, total: 11400 });
    const phone = addPhone("356938035643809", 250000);
    const responses = await Promise.all([
      app.inject({ method: "POST", url: "/api/v1/sales", payload: { kind: "phones", invoice_date: date, items: [phoneLine(phone, 250000)] } }),
      app.inject({ method: "POST", url: "/api/v1/sales", payload: { kind: "phones", invoice_date: date, items: [phoneLine(phone, 250000)] } }),
    ]);
    expect(responses.map((item) => item.statusCode).sort()).toEqual([201, 409]);
    expect((db.prepare("SELECT status FROM phones WHERE id = ?").get(phone) as { status: string }).status).toBe("sold");
  });
});

describe("sales listing", () => {
  it("supports search, date filters, pagination, and details", async () => {
    const product = addProduct("شاحن سريع", 1000, 3);
    await app.inject({ method: "POST", url: "/api/v1/sales", payload: { kind: "products", invoice_date: date, items: [productLine(product, 1, 1000)] } });
    const list = await app.inject({ url: "/api/v1/sales?page=1&page_size=1&search=1&date_from=2026-11-18&date_to=2026-11-18" });
    expect(list.statusCode).toBe(200);
    expect(json(list).items).toHaveLength(1);
    const detail = await app.inject({ url: `/api/v1/sales/${json(list).items[0].id}` });
    expect(detail.statusCode).toBe(200);
    expect(json(detail).items).toHaveLength(1);
  });
});
