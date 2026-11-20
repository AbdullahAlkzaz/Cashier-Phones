import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { openDb, migrate, type Db } from "../src/db/index.js";
import { buildApp } from "../src/app.js";
import { OwnerSessions } from "../src/auth/ownerSession.js";

let db: Db;
let app: Awaited<ReturnType<typeof buildApp>>;
const json = (r: { body: string }) => JSON.parse(r.body) as Record<string, any>;

beforeEach(async () => {
  db = openDb(":memory:");
  migrate(db);
  app = await buildApp({ db, sessions: new OwnerSessions(() => 1_000_000) });
});
afterEach(async () => {
  await app.close();
  db.close();
});

async function ownerHeaders(): Promise<Record<string, string>> {
  await app.inject({
    method: "POST",
    url: "/api/v1/setup",
    payload: { password: "supersecret1" },
  });
  const unlocked = await app.inject({
    method: "POST",
    url: "/api/v1/owner/unlock",
    payload: { password: "supersecret1" },
  });
  return { "x-owner-token": json(unlocked).token as string };
}

async function makeSupplier(headers: Record<string, string>): Promise<number> {
  const res = await app.inject({
    method: "POST",
    url: "/api/v1/suppliers",
    headers,
    payload: { name: "مورد الجملة" },
  });
  expect(res.statusCode).toBe(201);
  return json(res).id as number;
}

const newProduct = (extra: Record<string, unknown> = {}) => ({
  kind: "new_product",
  qty: 3,
  unit_cost: 5000,
  product: { name: "كفر جديد", type: "accessory", sale_price: 9000, ...extra },
});

function purchase(
  headers: Record<string, string>,
  body: Record<string, unknown>,
) {
  return app.inject({
    method: "POST",
    url: "/api/v1/purchases",
    headers,
    payload: { kind: "products", invoice_date: "2026-01-05", ...body },
  });
}

const count = (sql: string, ...args: unknown[]) =>
  (db.prepare(sql).get(...args) as { c: number }).c;

describe("new product from a purchase invoice", () => {
  it("creates the product, stock, movement and cost in one invoice", async () => {
    const headers = await ownerHeaders();
    const supplier_id = await makeSupplier(headers);
    const res = await purchase(headers, {
      supplier_id,
      items: [newProduct()],
    });
    expect(res.statusCode).toBe(201);
    expect(json(res).total).toBe(15000);

    const product = db
      .prepare("SELECT * FROM products WHERE name = ?")
      .get("كفر جديد") as Record<string, any>;
    expect(product).toBeTruthy();
    expect(product.sku).toMatch(/^PRD-\d{6}$/);
    expect(product.sale_price).toBe(9000);
    expect(product.cost_price).toBe(5000);
    expect(product.qty).toBe(3);
    expect(product.is_active).toBe(1);
    expect(
      count(
        "SELECT COALESCE(SUM(qty_change), 0) AS c FROM stock_movements WHERE product_id = ?",
        product.id,
      ),
    ).toBe(3);
  });

  it("mixes new and existing products in the same invoice", async () => {
    const headers = await ownerHeaders();
    const supplier_id = await makeSupplier(headers);
    const existing = await app.inject({
      method: "POST",
      url: "/api/v1/products",
      headers,
      payload: { name: "شاحن", type: "accessory", sku: "CH-1" },
    });
    expect(existing.statusCode).toBe(201);
    const res = await purchase(headers, {
      supplier_id,
      items: [
        {
          kind: "product",
          product_id: json(existing).id,
          qty: 2,
          unit_cost: 1000,
        },
        newProduct(),
      ],
    });
    expect(res.statusCode).toBe(201);
    expect(json(res).total).toBe(2 * 1000 + 3 * 5000);
    expect(count("SELECT COUNT(*) AS c FROM products")).toBe(2);
    expect(count("SELECT COUNT(*) AS c FROM stock_movements")).toBe(2);
  });

  it("leaves no orphan product when the invoice is rejected (no supplier)", async () => {
    const headers = await ownerHeaders();
    const res = await purchase(headers, { items: [newProduct()] });
    expect(res.statusCode).toBeGreaterThanOrEqual(400);
    expect(res.statusCode).toBeLessThan(500);
    expect(count("SELECT COUNT(*) AS c FROM products")).toBe(0);
    expect(count("SELECT COUNT(*) AS c FROM purchase_invoices")).toBe(0);
  });

  it("rejects a barcode that belongs to another product and changes nothing", async () => {
    const headers = await ownerHeaders();
    const supplier_id = await makeSupplier(headers);
    await app.inject({
      method: "POST",
      url: "/api/v1/products",
      headers,
      payload: { name: "موجود", type: "accessory", barcode: "B-1" },
    });
    const res = await purchase(headers, {
      supplier_id,
      items: [newProduct({ barcode: "B-1" })],
    });
    expect(res.statusCode).toBe(409);
    expect(count("SELECT COUNT(*) AS c FROM products")).toBe(1);
    expect(count("SELECT COUNT(*) AS c FROM purchase_invoices")).toBe(0);
  });

  it("is idempotent: the same request_id never creates the product twice", async () => {
    const headers = await ownerHeaders();
    const supplier_id = await makeSupplier(headers);
    const body = {
      request_id: "req-new-product-1",
      supplier_id,
      items: [newProduct()],
    };
    const first = await purchase(headers, body);
    const second = await purchase(headers, body);
    expect(first.statusCode).toBe(201);
    expect(second.statusCode).toBe(201);
    expect(json(second).id).toBe(json(first).id);
    expect(
      count("SELECT COUNT(*) AS c FROM products WHERE name = ?", "كفر جديد"),
    ).toBe(1);
    expect(count("SELECT COUNT(*) AS c FROM purchase_invoices")).toBe(1);
  });

  it("is not allowed inside a phones invoice", async () => {
    const headers = await ownerHeaders();
    const supplier_id = await makeSupplier(headers);
    const res = await purchase(headers, {
      kind: "phones",
      supplier_id,
      items: [newProduct()],
    });
    expect(res.statusCode).toBeGreaterThanOrEqual(400);
    expect(res.statusCode).toBeLessThan(500);
    expect(count("SELECT COUNT(*) AS c FROM products")).toBe(0);
  });

  it("requires the owner", async () => {
    const res = await app.inject({
      method: "POST",
      url: "/api/v1/purchases",
      payload: {
        kind: "products",
        invoice_date: "2026-01-05",
        supplier_id: 1,
        items: [newProduct()],
      },
    });
    expect(res.statusCode).toBe(403);
  });
});
