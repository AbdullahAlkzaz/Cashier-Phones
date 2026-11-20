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

async function addSupplier(headers: Record<string, string>, name: string) {
  const res = await app.inject({
    method: "POST",
    url: "/api/v1/suppliers",
    headers,
    payload: { name },
  });
  expect(res.statusCode).toBe(201);
  return json(res);
}

function addProduct(name: string): number {
  return Number(
    db
      .prepare(
        "INSERT INTO products(name, type, cost_price, sale_price, qty) VALUES (?, 'accessory', 0, 0, 0)",
      )
      .run(name).lastInsertRowid,
  );
}

async function buy(
  headers: Record<string, string>,
  supplierId: number,
  date: string,
  items: Array<{ product_id: number; qty: number; unit_cost: number }>,
) {
  const res = await app.inject({
    method: "POST",
    url: "/api/v1/purchases",
    headers,
    payload: {
      supplier_id: supplierId,
      kind: "products",
      invoice_date: date,
      items: items.map((item) => ({ kind: "product", ...item })),
    },
  });
  expect(res.statusCode).toBe(201);
  return json(res);
}

async function get(headers: Record<string, string>, url: string) {
  return json(await app.inject({ url, headers }));
}

describe("supplier details", () => {
  it("requires owner access for every details endpoint", async () => {
    for (const part of ["summary", "purchases", "top-products", "phones"]) {
      const res = await app.inject({ url: "/api/v1/suppliers/1/" + part });
      expect(res.statusCode, part).toBe(403);
    }
  });

  it("returns 404 for an unknown supplier", async () => {
    const headers = await ownerHeaders();
    const res = await app.inject({
      url: "/api/v1/suppliers/999/summary",
      headers,
    });
    expect(res.statusCode).toBe(404);
    expect(json(res).code).toBe("SUPPLIER_NOT_FOUND");
  });

  it("summarises only this supplier, excludes void invoices, and honours the date range", async () => {
    const headers = await ownerHeaders();
    const a = await addSupplier(headers, "أ");
    const b = await addSupplier(headers, "ب");
    const p1 = addProduct("كابل");
    const p2 = addProduct("شاحن");
    await buy(headers, a.id, "2026-11-01", [
      { product_id: p1, qty: 2, unit_cost: 1000 },
      { product_id: p2, qty: 1, unit_cost: 500 },
    ]);
    const inv2 = await buy(headers, a.id, "2026-11-10", [
      { product_id: p1, qty: 1, unit_cost: 1500 },
    ]);
    await buy(headers, b.id, "2026-11-12", [
      { product_id: p1, qty: 5, unit_cost: 900 },
    ]);
    const base = "/api/v1/suppliers/" + a.id + "/summary";
    const all = await get(headers, base);
    expect(all.supplier.name).toBe("أ");
    expect(all.stats).toMatchObject({
      invoice_count: 2,
      void_count: 0,
      total_purchases: 4000,
      first_invoice_date: "2026-11-01",
      last_invoice_date: "2026-11-10",
    });
    const ranged = await get(headers, base + "?date_from=2026-11-05");
    expect(ranged.stats).toMatchObject({
      invoice_count: 1,
      total_purchases: 1500,
    });
    db.prepare("UPDATE purchase_invoices SET status = 'void' WHERE id = ?").run(
      inv2.id,
    );
    const afterVoid = await get(headers, base);
    expect(afterVoid.stats).toMatchObject({
      invoice_count: 1,
      void_count: 1,
      total_purchases: 2500,
      last_invoice_date: "2026-11-01",
    });
  });

  it("lists invoices newest first with pagination and status and date filters", async () => {
    const headers = await ownerHeaders();
    const a = await addSupplier(headers, "أ");
    const p1 = addProduct("كابل");
    const inv1 = await buy(headers, a.id, "2026-11-01", [
      { product_id: p1, qty: 1, unit_cost: 1000 },
    ]);
    const inv2 = await buy(headers, a.id, "2026-11-10", [
      { product_id: p1, qty: 1, unit_cost: 1500 },
    ]);
    const base = "/api/v1/suppliers/" + a.id + "/purchases";
    const first = await get(headers, base + "?page=1&page_size=1");
    expect(first.total).toBe(2);
    expect(first.items).toHaveLength(1);
    expect(first.items[0].id).toBe(inv2.id);
    const second = await get(headers, base + "?page=2&page_size=1");
    expect(second.items[0].id).toBe(inv1.id);
    expect((await get(headers, base + "?date_to=2026-11-05")).total).toBe(1);
    db.prepare("UPDATE purchase_invoices SET status = 'void' WHERE id = ?").run(
      inv2.id,
    );
    expect((await get(headers, base + "?status=void")).total).toBe(1);
    expect((await get(headers, base + "?status=posted")).total).toBe(1);
    expect((await get(headers, base)).total).toBe(2);
  });

  it("aggregates top products with last unit cost, and ignores void invoices and other suppliers", async () => {
    const headers = await ownerHeaders();
    const a = await addSupplier(headers, "أ");
    const b = await addSupplier(headers, "ب");
    const p1 = addProduct("كابل");
    const p2 = addProduct("شاحن");
    await buy(headers, a.id, "2026-11-01", [
      { product_id: p1, qty: 2, unit_cost: 1000 },
      { product_id: p2, qty: 1, unit_cost: 500 },
    ]);
    const inv2 = await buy(headers, a.id, "2026-11-10", [
      { product_id: p1, qty: 1, unit_cost: 1500 },
    ]);
    await buy(headers, b.id, "2026-11-12", [
      { product_id: p1, qty: 5, unit_cost: 900 },
    ]);
    const base = "/api/v1/suppliers/" + a.id + "/top-products";
    const rows = await get(headers, base);
    expect(rows).toHaveLength(2);
    expect(rows[0]).toMatchObject({
      product_id: p1,
      name: "كابل",
      total_qty: 3,
      total_cost: 3500,
      invoice_count: 2,
      last_unit_cost: 1500,
      last_invoice_date: "2026-11-10",
    });
    expect(rows[1]).toMatchObject({ product_id: p2, total_cost: 500 });
    const ranged = await get(headers, base + "?date_from=2026-11-05");
    expect(ranged).toHaveLength(1);
    expect(ranged[0]).toMatchObject({ total_qty: 1, total_cost: 1500 });
    db.prepare("UPDATE purchase_invoices SET status = 'void' WHERE id = ?").run(
      inv2.id,
    );
    const afterVoid = await get(headers, base);
    expect(afterVoid[0]).toMatchObject({
      product_id: p1,
      total_qty: 2,
      last_unit_cost: 1000,
    });
  });

  it("lists the phones bought from this supplier and supports search", async () => {
    const headers = await ownerHeaders();
    const a = await addSupplier(headers, "أ");
    const b = await addSupplier(headers, "ب");
    const res = await app.inject({
      method: "POST",
      url: "/api/v1/purchases",
      headers,
      payload: {
        supplier_id: a.id,
        kind: "phones",
        invoice_date: "2026-11-03",
        items: [
          {
            kind: "phone",
            unit_cost: 5000,
            phone: {
              brand: "Samsung",
              model: "A15",
              imei: "490154203237518",
              condition: "new",
            },
          },
        ],
      },
    });
    expect(res.statusCode).toBe(201);
    const base = "/api/v1/suppliers/" + a.id + "/phones";
    const list = await get(headers, base);
    expect(list.total).toBe(1);
    expect(list.items[0]).toMatchObject({
      imei: "490154203237518",
      brand: "Samsung",
      model: "A15",
      unit_cost: 5000,
      invoice_number: json(res).number,
    });
    expect((await get(headers, base + "?search=4901")).total).toBe(1);
    expect((await get(headers, base + "?search=zzz")).total).toBe(0);
    expect(
      (await get(headers, "/api/v1/suppliers/" + b.id + "/phones")).total,
    ).toBe(0);
  });
});
