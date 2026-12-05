import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { openDb, migrate, type Db } from "../src/db/index.js";
import { buildApp } from "../src/app.js";
import { OwnerSessions } from "../src/auth/ownerSession.js";

let db: Db;
let app: Awaited<ReturnType<typeof buildApp>>;
const json = (response: { body: string }) => JSON.parse(response.body) as Record<string, any>;
const date = "2026-11-18";
const KEY = "11111111-1111-4111-8111-111111111111";
const KEY2 = "22222222-2222-4222-8222-222222222222";

beforeEach(async () => {
  db = openDb(":memory:");
  migrate(db);
  app = await buildApp({ db, sessions: new OwnerSessions(() => 1_000_000) });
});
afterEach(async () => {
  await app.close();
  db.close();
});

function addProduct(name: string, salePrice: number, qty: number): number {
  const id = Number(
    db
      .prepare(
        "INSERT INTO products(name, type, cost_price, sale_price, qty) VALUES (?, 'accessory', ?, ?, ?)",
      )
      .run(name, Math.floor(salePrice / 2), salePrice, qty).lastInsertRowid,
  );
  if (qty)
    db.prepare(
      "INSERT INTO stock_movements(product_id, qty_change, reason, unit_cost) VALUES (?, ?, 'purchase', ?)",
    ).run(id, qty, Math.floor(salePrice / 2));
  return id;
}

function counts() {
  return db
    .prepare(
      `SELECT
        (SELECT COUNT(*) FROM sales_invoices) invoices,
        (SELECT COUNT(*) FROM sales_items) items,
        (SELECT COUNT(*) FROM transactions WHERE ref_type='sales_invoice') txs,
        (SELECT COUNT(*) FROM stock_movements WHERE reason='sale') stock`,
    )
    .get() as { invoices: number; items: number; txs: number; stock: number };
}

describe("sale idempotency", () => {
  it("double submit returns same invoice and one set of stock/cash rows; counter advances once", async () => {
    const product = addProduct("شاحن", 1500, 10);
    const payload = {
      idempotency_key: KEY,
      kind: "products",
      invoice_date: date,
      items: [{ kind: "product", product_id: product, qty: 2, unit_price: 1500 }],
    };

    const first = await app.inject({ method: "POST", url: "/api/v1/sales", payload });
    const second = await app.inject({ method: "POST", url: "/api/v1/sales", payload });

    expect(first.statusCode).toBe(201);
    expect(second.statusCode).toBe(201);
    expect(json(second).id).toBe(json(first).id);
    expect(json(second).number).toBe(json(first).number);

    const c = counts();
    expect(c.invoices).toBe(1);
    expect(c.items).toBe(1);
    expect(c.txs).toBe(1);
    expect(c.stock).toBe(1);
    expect(
      (db.prepare("SELECT last_value FROM counters WHERE name='sale'").get() as { last_value: number }).last_value,
    ).toBe(1);
    expect(
      (db.prepare("SELECT qty FROM products WHERE id=?").get(product) as { qty: number }).qty,
    ).toBe(8);
  });

  it("same key with different payload returns 409 IDEMPOTENCY_CONFLICT", async () => {
    const product = addProduct("كابل", 700, 10);
    const base = {
      idempotency_key: KEY,
      kind: "products",
      invoice_date: date,
      items: [{ kind: "product", product_id: product, qty: 1, unit_price: 700 }],
    };
    const first = await app.inject({ method: "POST", url: "/api/v1/sales", payload: base });
    expect(first.statusCode).toBe(201);

    const conflict = await app.inject({
      method: "POST",
      url: "/api/v1/sales",
      payload: { ...base, items: [{ kind: "product", product_id: product, qty: 2, unit_price: 700 }] },
    });
    expect(conflict.statusCode).toBe(409);
    expect(json(conflict).code).toBe("IDEMPOTENCY_CONFLICT");
    expect(json(conflict).message_ar).toContain("مفتاح منع التكرار");
    expect(counts().invoices).toBe(1);
  });

  it("concurrent submits with same key produce one invoice", async () => {
    const product = addProduct("سماعة", 1000, 10);
    const payload = {
      idempotency_key: KEY2,
      kind: "products",
      invoice_date: date,
      items: [{ kind: "product", product_id: product, qty: 1, unit_price: 1000 }],
    };

    const [a, b] = await Promise.all([
      app.inject({ method: "POST", url: "/api/v1/sales", payload }),
      app.inject({ method: "POST", url: "/api/v1/sales", payload }),
    ]);

    expect([a.statusCode, b.statusCode].sort()).toEqual([201, 201]);
    expect(json(a).id).toBe(json(b).id);
    expect(counts().invoices).toBe(1);
    expect(counts().txs).toBe(1);
    expect(counts().stock).toBe(1);
  });

  it("no key keeps current behavior", async () => {
    const product = addProduct("جراب", 500, 10);
    const payload = {
      kind: "products",
      invoice_date: date,
      items: [{ kind: "product", product_id: product, qty: 1, unit_price: 500 }],
    };
    const first = await app.inject({ method: "POST", url: "/api/v1/sales", payload });
    const second = await app.inject({ method: "POST", url: "/api/v1/sales", payload });
    expect(first.statusCode).toBe(201);
    expect(second.statusCode).toBe(201);
    expect(json(second).id).not.toBe(json(first).id);
    expect(counts().invoices).toBe(2);
  });

  it("literal retry replays even if idempotency_key is sent in a different JSON position", async () => {
    const product = addProduct("غطاء", 900, 10);
    const base = {
      kind: "products",
      invoice_date: date,
      items: [{ kind: "product", product_id: product, qty: 1, unit_price: 900 }],
    };
    const first = await app.inject({
      method: "POST",
      url: "/api/v1/sales",
      payload: { idempotency_key: KEY, ...base },
    });
    const second = await app.inject({
      method: "POST",
      url: "/api/v1/sales",
      payload: { ...base, idempotency_key: KEY },
    });
    expect(first.statusCode).toBe(201);
    expect(second.statusCode).toBe(201);
    expect(json(second).id).toBe(json(first).id);
    expect(counts().invoices).toBe(1);
  });
});
