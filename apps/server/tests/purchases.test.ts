import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { openDb, migrate, type Db } from "../src/db/index.js";
import { buildApp } from "../src/app.js";
import { OwnerSessions } from "../src/auth/ownerSession.js";

let db: Db;
let app: Awaited<ReturnType<typeof buildApp>>;
const json = (response: { body: string }) => JSON.parse(response.body) as Record<string, any>;
const date = "2026-11-18";

beforeEach(async () => {
  db = openDb(":memory:");
  migrate(db);
  db.prepare("INSERT INTO suppliers(id, name) VALUES (1, 'مورد اختبار')").run();
  app = await buildApp({ db, sessions: new OwnerSessions(() => 1_000_000) });
});
afterEach(async () => { await app.close(); db.close(); });

async function ownerHeaders(): Promise<Record<string, string>> {
  await app.inject({ method: "POST", url: "/api/v1/setup", payload: { password: "supersecret1" } });
  const unlocked = await app.inject({ method: "POST", url: "/api/v1/owner/unlock", payload: { password: "supersecret1" } });
  return { "x-owner-token": json(unlocked).token as string };
}

function addProduct(name: string, salePrice = 0): number {
  return Number(db.prepare("INSERT INTO products(name, type, cost_price, sale_price, qty) VALUES (?, 'accessory', 0, ?, 0)").run(name, salePrice).lastInsertRowid);
}

const productLine = (product_id: number, qty: number, unit_cost: number) => ({ kind: "product", product_id, qty, unit_cost });
const phoneLine = (imei: string, unit_cost: number) => ({ kind: "phone", unit_cost, phone: { brand: "Apple", model: "iPhone", storage: "128GB", color: "أسود", imei, condition: "new", sale_price: 0 } });

describe("purchase posting", () => {
  it("posts one and multiple product lines atomically to stock and shop cashbox", async () => {
    const headers = await ownerHeaders();
    const charger = addProduct("شاحن");
    const cable = addProduct("كابل");
    const response = await app.inject({
      method: "POST", url: "/api/v1/purchases", headers,
      payload: { request_id: "purchase-products-1", supplier_id: 1, kind: "products", invoice_date: date, items: [productLine(charger, 2, 1500), productLine(cable, 3, 700)] },
    });
    expect(response.statusCode).toBe(201);
    const invoice = json(response);
    expect(invoice.number).toBe(1);
    expect(invoice.subtotal).toBe(5100);
    expect(invoice.tax).toBe(0);
    expect(invoice.total).toBe(5100);
    expect(invoice.items).toHaveLength(2);
    expect((db.prepare("SELECT qty FROM products WHERE id = ?").get(charger) as { qty: number }).qty).toBe(2);
    expect((db.prepare("SELECT qty FROM products WHERE id = ?").get(cable) as { qty: number }).qty).toBe(3);
    expect((db.prepare("SELECT COUNT(*) AS count FROM stock_movements WHERE ref_type = 'purchase_invoice' AND ref_id = ?").get(invoice.id) as { count: number }).count).toBe(2);
    expect((db.prepare("SELECT account_id, direction, amount, kind, ref_id FROM transactions WHERE ref_type = 'purchase_invoice' AND ref_id = ?").get(invoice.id) as Record<string, unknown>)).toMatchObject({ direction: "out", amount: 5100, kind: "purchase", ref_id: invoice.id });
  });

  it("creates a phone, links its purchase item, and rejects a duplicate IMEI", async () => {
    const headers = await ownerHeaders();
    const first = await app.inject({ method: "POST", url: "/api/v1/purchases", headers, payload: { supplier_id: 1, kind: "phones", invoice_date: date, items: [phoneLine("490154203237518", 250000)] } });
    expect(first.statusCode).toBe(201);
    const firstBody = json(first);
    const phone = db.prepare("SELECT id, status, cost_price, purchase_item_id FROM phones WHERE imei = ?").get("490154203237518") as { id: number; status: string; cost_price: number; purchase_item_id: number };
    expect(phone).toMatchObject({ status: "in_stock", cost_price: 250000 });
    expect(phone.purchase_item_id).toBe(firstBody.items[0].id);
    expect((db.prepare("SELECT product_id FROM stock_movements WHERE ref_id = ?").get(firstBody.id) as unknown)).toBeUndefined();

    const duplicate = await app.inject({ method: "POST", url: "/api/v1/purchases", headers, payload: { supplier_id: 1, kind: "phones", invoice_date: date, items: [phoneLine("490154203237518", 250000)] } });
    expect(duplicate.statusCode).toBe(409);
    expect((db.prepare("SELECT COUNT(*) AS count FROM purchase_invoices").get() as { count: number }).count).toBe(1);
  });

  it("rolls back invoice, phone rows, and cash when a later phone line fails", async () => {
    const headers = await ownerHeaders();
    const response = await app.inject({ method: "POST", url: "/api/v1/purchases", headers, payload: { supplier_id: 1, kind: "phones", invoice_date: date, items: [phoneLine("490154203237518", 250000), phoneLine("490154203237518", 300000)] } });
    expect(response.statusCode).toBe(409);
    expect((db.prepare("SELECT COUNT(*) AS count FROM purchase_invoices").get() as { count: number }).count).toBe(0);
    expect((db.prepare("SELECT COUNT(*) AS count FROM purchase_items").get() as { count: number }).count).toBe(0);
    expect((db.prepare("SELECT COUNT(*) AS count FROM phones").get() as { count: number }).count).toBe(0);
    expect((db.prepare("SELECT COUNT(*) AS count FROM transactions").get() as { count: number }).count).toBe(0);
    expect((db.prepare("SELECT last_value FROM counters WHERE name = 'purchase'").get() as { last_value: number }).last_value).toBe(0);
  });

  it("is idempotent for a repeated request id and does not create a second invoice", async () => {
    const headers = await ownerHeaders();
    const product = addProduct("جراب");
    const payload = { request_id: "same-request", supplier_id: 1, kind: "products", invoice_date: date, items: [productLine(product, 1, 1200)] };
    const first = await app.inject({ method: "POST", url: "/api/v1/purchases", headers, payload });
    const second = await app.inject({ method: "POST", url: "/api/v1/purchases", headers, payload });
    expect(first.statusCode).toBe(201);
    expect(second.statusCode).toBe(201);
    expect(json(second).id).toBe(json(first).id);
    expect((db.prepare("SELECT COUNT(*) AS count FROM purchase_invoices").get() as { count: number }).count).toBe(1);
    expect((db.prepare("SELECT COUNT(*) AS count FROM transactions").get() as { count: number }).count).toBe(1);
  });

  it.skip("updates products.cost_price with the weighted average and audits the change once", async () => {
    const headers = await ownerHeaders();
    const charger = addProduct("شاحن");
    const first = await app.inject({ method: "POST", url: "/api/v1/purchases", headers, payload: { supplier_id: 1, kind: "products", invoice_date: date, items: [productLine(charger, 2, 1500)] } });
    expect(first.statusCode).toBe(201);
    expect((db.prepare("SELECT cost_price, qty FROM products WHERE id = ?").get(charger) as { cost_price: number; qty: number })).toMatchObject({ cost_price: 1500, qty: 2 });

    const second = await app.inject({ method: "POST", url: "/api/v1/purchases", headers, payload: { supplier_id: 1, kind: "products", invoice_date: date, items: [productLine(charger, 3, 700)] } });
    expect(second.statusCode).toBe(201);
    // (2*1500 + 3*700) / 5 = 1020 piasters; qty is the movement-derived projection.
    expect((db.prepare("SELECT cost_price, qty FROM products WHERE id = ?").get(charger) as { cost_price: number; qty: number })).toMatchObject({ cost_price: 1020, qty: 5 });

    const rows = db.prepare("SELECT before_json, after_json FROM audit_log WHERE action = 'purchase.cost_updated' ORDER BY id").all() as Array<{ before_json: string; after_json: string }>;
    expect(rows).toHaveLength(2);
    expect(rows[0]).toMatchObject({ before_json: JSON.stringify({ cost_price: 0 }), after_json: JSON.stringify({ cost_price: 1500 }) });
    expect(rows[1]).toMatchObject({ before_json: JSON.stringify({ cost_price: 1500 }), after_json: JSON.stringify({ cost_price: 1020 }) });
  });

  it("rejects invalid quantity or cost before posting", async () => {
    const headers = await ownerHeaders();
    const product = addProduct("سماعة");
    const response = await app.inject({ method: "POST", url: "/api/v1/purchases", headers, payload: { supplier_id: 1, kind: "products", invoice_date: date, items: [productLine(product, 0, 100)] } });
    expect(response.statusCode).toBe(400);
    expect((db.prepare("SELECT COUNT(*) AS count FROM purchase_invoices").get() as { count: number }).count).toBe(0);
  });
});

describe("purchase listing", () => {
  it("search by supplier name, supplier/kind/status filters and has_unposted", async () => {
    const headers = await ownerHeaders();
    db.prepare("INSERT INTO suppliers(id, name) VALUES (2, 'مورد ثانٍ')").run();
    const product = addProduct("شاحن سريع");
    await app.inject({ method: "POST", url: "/api/v1/purchases", headers, payload: { supplier_id: 1, kind: "products", invoice_date: date, paid_now: 0, items: [productLine(product, 1, 1000)] } });
    await app.inject({ method: "POST", url: "/api/v1/purchases", headers, payload: { supplier_id: 2, kind: "products", invoice_date: date, paid_now: 0, items: [productLine(product, 1, 2000)] } });
    await app.inject({ method: "POST", url: "/api/v1/purchases", headers, payload: { supplier_id: 2, kind: "products", invoice_date: date, paid_now: 300, items: [productLine(product, 1, 500)] } });

    const byName = await app.inject({ url: "/api/v1/purchases?search=ثانٍ" });
    expect(json(byName).total).toBe(2);
    const bySupplier = await app.inject({ url: "/api/v1/purchases?supplier_id=2" });
    expect(json(bySupplier).total).toBe(2);
    const byKind = await app.inject({ url: "/api/v1/purchases?kind=phones" });
    expect(json(byKind).total).toBe(0);
    const byStatus = await app.inject({ url: "/api/v1/purchases?payment_status=partial" });
    expect(json(byStatus).total).toBe(1);
    expect(json(byStatus).items[0]).toMatchObject({ paid: 300, remaining: 200, payment_status: "partial" });
    const unpaid = await app.inject({ url: "/api/v1/purchases?payment_status=unpaid" });
    expect(json(unpaid).total).toBe(2);
    expect(json(unpaid).has_unposted).toBe(false);

    db.prepare("UPDATE purchase_invoices SET status = 'draft' WHERE id = 1").run();
    const draft = await app.inject({ url: "/api/v1/purchases?page=1&page_size=1" });
    expect(json(draft).has_unposted).toBe(true);
  });

  it("GET /purchases/summary reports Cairo-month cards without N+1 list reads", async () => {
    // A fixed Cairo-aware clock keeps month boundaries deterministic.
    const summaryApp = await buildApp({ db, authClock: () => Date.UTC(2026, 10, 15, 12) });
    try {
      await summaryApp.inject({ method: "POST", url: "/api/v1/setup", payload: { password: "supersecret1" } });
      const unlocked = await summaryApp.inject({ method: "POST", url: "/api/v1/owner/unlock", payload: { password: "supersecret1" } });
      const headers = { "x-owner-token": json(unlocked).token as string };
      const product = addProduct("شاحن سريع");
      await summaryApp.inject({ method: "POST", url: "/api/v1/purchases", headers, payload: { supplier_id: 1, kind: "products", invoice_date: "2026-11-15", paid_now: 0, items: [productLine(product, 1, 1000)] } });
      await summaryApp.inject({ method: "POST", url: "/api/v1/purchases", headers, payload: { supplier_id: 1, kind: "products", invoice_date: "2026-10-31", paid_now: 0, items: [productLine(product, 1, 500)] } });
      db.prepare("INSERT INTO supplier_payment_schedule(supplier_id, due_date, original_due_date, amount, status) VALUES (1, '2026-11-01', '2026-10-20', 700, 'scheduled')").run();
      const summary = await summaryApp.inject({ url: "/api/v1/purchases/summary", headers });
      expect(summary.statusCode).toBe(200);
      expect(json(summary)).toMatchObject({
        month_purchases: 1000,
        month_invoice_count: 1,
        month_returns: 0,
        payable: 1500,
        overdue_count: 1,
        overdue_amount: 700,
      });
    } finally {
      await summaryApp.close();
    }
  });

  it("supports search, date filters, pagination, and details", async () => {
    const headers = await ownerHeaders();
    const product = addProduct("شاحن سريع");
    for (let i = 0; i < 2; i++) await app.inject({ method: "POST", url: "/api/v1/purchases", headers, payload: { supplier_id: 1, kind: "products", invoice_date: i === 0 ? date : "2026-11-17", items: [productLine(product, 1, 1000 + i)] } });
    const list = await app.inject({ url: "/api/v1/purchases?page=1&page_size=1&search=2&date_from=2026-11-17&date_to=2026-11-18" });
    expect(list.statusCode).toBe(200);
    expect(json(list).items).toHaveLength(1);
    expect(json(list).total).toBe(1);
    const detail = await app.inject({ url: `/api/v1/purchases/${json(list).items[0].id}` });
    expect(detail.statusCode).toBe(200);
    expect(json(detail).items).toHaveLength(1);
  });
});

describe("purchase supplier requirement", () => {
  const count = (table: string) =>
    (db.prepare(`SELECT COUNT(*) AS c FROM ${table}`).get() as { c: number }).c;

  it("rejects posting without a supplier and changes nothing", async () => {
    const headers = await ownerHeaders();
    const product = addProduct("شاحن");
    const response = await app.inject({
      method: "POST", url: "/api/v1/purchases", headers,
      payload: { kind: "products", invoice_date: date, items: [productLine(product, 1, 1000)] },
    });
    expect(response.statusCode).toBe(400);
    expect(count("purchase_invoices")).toBe(0);
    expect(count("purchase_items")).toBe(0);
    expect(count("stock_movements")).toBe(0);
    expect(count("transactions")).toBe(0);
  });

  it("rejects an unknown supplier", async () => {
    const headers = await ownerHeaders();
    const product = addProduct("كابل");
    const response = await app.inject({
      method: "POST", url: "/api/v1/purchases", headers,
      payload: { supplier_id: 999, kind: "products", invoice_date: date, items: [productLine(product, 1, 1000)] },
    });
    expect(response.statusCode).toBe(404);
    expect(count("purchase_invoices")).toBe(0);
  });

  it("accepts a new supplier created inline and links it to the invoice", async () => {
    const headers = await ownerHeaders();
    const product = addProduct("جراب");
    const response = await app.inject({
      method: "POST", url: "/api/v1/purchases", headers,
      payload: { new_supplier: { name: "مورد جديد" }, kind: "products", invoice_date: date, items: [productLine(product, 1, 1000)] },
    });
    expect(response.statusCode).toBe(201);
    const row = db.prepare("SELECT s.name FROM purchase_invoices pi JOIN suppliers s ON s.id = pi.supplier_id WHERE pi.id = ?").get(json(response).id) as { name: string };
    expect(row.name).toBe("مورد جديد");
  });
});

describe("purchase header edit", () => {
  const post = async (headers: Record<string, string>) => {
    const product = addProduct("شاحن");
    const res = await app.inject({
      method: "POST", url: "/api/v1/purchases", headers,
      payload: { supplier_id: 1, kind: "products", invoice_date: date, items: [productLine(product, 2, 1500)] },
    });
    return json(res).id as number;
  };
  const patch = (headers: Record<string, string>, id: number, payload: unknown) =>
    app.inject({ method: "PATCH", url: `/api/v1/purchases/${id}`, headers, payload: payload as object });

  it("updates notes and supplier, and audits old/new values with the reason", async () => {
    const headers = await ownerHeaders();
    db.prepare("INSERT INTO suppliers(id, name) VALUES (2, 'مورد ثاني')").run();
    const id = await post(headers);
    const res = await patch(headers, id, { supplier_id: 2, notes: "تصحيح", reason: "اختيار مورد خاطئ" });
    expect(res.statusCode).toBe(200);
    expect(json(res).supplier_id).toBe(2);
    const row = db.prepare("SELECT before_json, after_json FROM audit_log WHERE action = 'purchase.update'").get() as { before_json: string; after_json: string };
    expect(JSON.parse(row.before_json)).toEqual({ supplier_id: 1, notes: null });
    expect(JSON.parse(row.after_json)).toEqual({ supplier_id: 2, notes: "تصحيح", reason: "اختيار مورد خاطئ" });
  });

  it("requires a reason", async () => {
    const headers = await ownerHeaders();
    const id = await post(headers);
    const res = await patch(headers, id, { notes: "x" });
    expect(res.statusCode).toBe(400);
  });

  it("rejects amount, items, and date fields", async () => {
    const headers = await ownerHeaders();
    const id = await post(headers);
    for (const extra of [{ total: 1 }, { items: [] }, { invoice_date: "2026-01-01" }]) {
      const res = await patch(headers, id, { notes: "x", reason: "سبب تجريبي", ...extra });
      expect(res.statusCode).toBe(400);
    }
    expect((db.prepare("SELECT total FROM purchase_invoices WHERE id = ?").get(id) as { total: number }).total).toBe(3000);
  });

  it("rejects non-owner, unknown supplier, and no-op edits", async () => {
    const headers = await ownerHeaders();
    const id = await post(headers);
    const anon = await app.inject({ method: "PATCH", url: `/api/v1/purchases/${id}`, payload: { notes: "x", reason: "سبب تجريبي" } });
    expect([401, 403]).toContain(anon.statusCode);
    const unknown = await patch(headers, id, { supplier_id: 999, reason: "سبب تجريبي" });
    expect(unknown.statusCode).toBe(404);
    const noop = await patch(headers, id, { supplier_id: 1, reason: "سبب تجريبي" });
    expect(noop.statusCode).toBe(400);
    expect((db.prepare("SELECT COUNT(*) AS c FROM audit_log WHERE action = 'purchase.update'").get() as { c: number }).c).toBe(0);
  });
});
