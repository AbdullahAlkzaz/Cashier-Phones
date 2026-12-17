import { afterEach, describe, expect, test } from "vitest";
import { buildApp } from "../app.js";
import { freshDb } from "../testUtils.js";

const LOCAL_TOKEN = "b".repeat(64);
const OWNER_PASSWORD = "owner-pass-123";

async function setupApp() {
  const db = freshDb();
  const app = await buildApp({ db, localSetupToken: LOCAL_TOKEN, dataDir: ":memory:" });
  await app.inject({ method: "POST", url: "/api/v1/setup", payload: { password: OWNER_PASSWORD, shop_name: "متجر" } });
  const login = await app.inject({
    method: "POST",
    url: "/api/v1/auth/login",
    headers: { "x-cashier-local-token": LOCAL_TOKEN },
    payload: { secret: OWNER_PASSWORD },
  });
  const ownerToken = (login.json() as { owner_token: string }).owner_token;
  const owner = { "x-cashier-local-token": LOCAL_TOKEN, "x-owner-token": ownerToken };
  return { app, db, owner };
}

function seedSupplier(db: any, name: string, categories: string | null = null) {
  const info = db
    .prepare("INSERT INTO suppliers(name, phone, categories, is_active) VALUES (?, NULL, ?, 1)")
    .run(name, categories);
  return Number(info.lastInsertRowid);
}
function seedProduct(db: any, name: string) {
  const info = db
    .prepare(
      "INSERT INTO products(name, type, cost_price, sale_price, qty, min_qty, is_active) VALUES (?, 'accessory', 1000, 1500, 0, 0, 1)",
    )
    .run(name);
  return Number(info.lastInsertRowid);
}
function seedModel(db: any) {
  const b = db
    .prepare(
      "INSERT INTO device_brands(name,name_norm,aliases,source,is_active) VALUES ('Apple','apple','[]','seed',1)",
    )
    .run();
  const m = db
    .prepare(
      "INSERT INTO device_models(brand_id,name,name_norm,device_type,release_year,aliases,search_text,source,is_active) VALUES (?,?,?,?,?,'[]',?, 'seed',1)",
    )
    .run(Number(b.lastInsertRowid), "iPhone 15", "iphone 15", "phone", 2023, "apple iphone 15");
  return Number(m.lastInsertRowid);
}

function counts(db: any) {
  const purchaseInvoices = (db.prepare("SELECT COUNT(*) AS c FROM purchase_invoices").get() as any).c as number;
  const purchaseItems = (db.prepare("SELECT COUNT(*) AS c FROM purchase_items").get() as any).c as number;
  const stockMovements = (db.prepare("SELECT COUNT(*) AS c FROM stock_movements").get() as any).c as number;
  const cashTx = (db.prepare("SELECT COUNT(*) AS c FROM transactions").get() as any).c as number;
  const cashOut = (db.prepare("SELECT COALESCE(SUM(amount),0) AS s FROM transactions WHERE direction='out'").get() as any).s as number;
  return { purchaseInvoices, purchaseItems, stockMovements, cashTx, cashOut };
}

describe("purchase order convert (actual route)", () => {
  const apps: Array<Awaited<ReturnType<typeof buildApp>>> = [];
  afterEach(async () => {
    await Promise.all(apps.splice(0).map((a) => a.close()));
  });

  test("same request_id twice => one invoice, stock and cashbox once", async () => {
    const { app, db, owner } = await setupApp();
    apps.push(app);
    const supplier = seedSupplier(db, "مورد");
    const productId = seedProduct(db, "شاشة");
    const po = (
      await app.inject({
        method: "POST",
        url: "/api/v1/purchase-orders",
        headers: owner,
        payload: { supplier_id: supplier, kind: "products", items: [{ product_id: productId, qty_ordered: 5 }] },
      })
    ).json() as any;

    const body = {
      request_id: "recv-1",
      invoice_date: "2026-12-17",
      paid_now: 3000,
      items: [{ order_item_id: po.items[0].id, qty_received: 3, unit_cost: 1000 }],
      close_with_received: false,
    };

    const before = counts(db);
    const r1 = await app.inject({
      method: "POST",
      url: `/api/v1/purchase-orders/${po.id}/convert`,
      headers: owner,
      payload: body,
    });
    expect(r1.statusCode).toBe(200);
    const b1 = r1.json() as any;
    expect(b1.invoice.id).toBeTruthy();
    expect(b1.order.items[0].qty_received).toBe(3);

    const after1 = counts(db);
    expect(after1.purchaseInvoices).toBe(before.purchaseInvoices + 1);
    expect(after1.purchaseItems).toBe(before.purchaseItems + 1);
    expect(after1.stockMovements).toBe(before.stockMovements + 1);
    expect(after1.cashTx).toBe(before.cashTx + 1);
    expect(after1.cashOut).toBe(before.cashOut + 3000);
    expect((db.prepare("SELECT qty FROM products WHERE id=?").get(productId) as any).qty).toBe(3);

    // retry with same request_id
    const r2 = await app.inject({
      method: "POST",
      url: `/api/v1/purchase-orders/${po.id}/convert`,
      headers: owner,
      payload: body,
    });
    expect(r2.statusCode).toBe(200);
    const b2 = r2.json() as any;
    expect(b2.invoice.id).toBe(b1.invoice.id);
    expect(b2.order.items[0].qty_received).toBe(3);

    const after2 = counts(db);
    expect(after2).toEqual(after1);
    expect((db.prepare("SELECT qty FROM products WHERE id=?").get(productId) as any).qty).toBe(3);
  });

  test("regular item + same item extra in one save => received and stock counted once per total", async () => {
    const { app, db, owner } = await setupApp();
    apps.push(app);
    const supplier = seedSupplier(db, "مورد");
    const productId = seedProduct(db, "كابل");
    const po = (
      await app.inject({
        method: "POST",
        url: "/api/v1/purchase-orders",
        headers: owner,
        payload: { supplier_id: supplier, kind: "products", items: [{ product_id: productId, qty_ordered: 2 }] },
      })
    ).json() as any;

    const before = counts(db);
    const r = await app.inject({
      method: "POST",
      url: `/api/v1/purchase-orders/${po.id}/convert`,
      headers: owner,
      payload: {
        request_id: "recv-2",
        invoice_date: "2026-12-17",
        paid_now: 0,
        items: [{ order_item_id: po.items[0].id, qty_received: 2, unit_cost: 500 }],
        extras: { product_items: [{ product_id: productId, qty_received: 1, unit_cost: 500 }], phone_items: [] },
      },
    });
    expect(r.statusCode).toBe(200);
    const body = r.json() as any;

    // 2 normal + 1 extra same product = 3 received total
    expect(body.order.items[0].qty_received).toBe(3);
    // over-receive raises ordered qty to 3
    expect(body.order.items[0].qty_ordered).toBe(3);
    expect((db.prepare("SELECT qty FROM products WHERE id=?").get(productId) as any).qty).toBe(3);

    const after = counts(db);
    expect(after.purchaseInvoices).toBe(before.purchaseInvoices + 1);
    // two invoice lines (normal + extra) but both in same invoice
    expect(after.purchaseItems).toBe(before.purchaseItems + 2);
    expect(after.stockMovements).toBe(before.stockMovements + 2);
    // paid_now 0 => no cash tx
    expect(after.cashTx).toBe(before.cashTx);
    expect(after.cashOut).toBe(before.cashOut);
    // invoice total = 2*500 + 1*500
    expect(body.invoice.total).toBe(1500);
  });

  test("phone extra with model existing in the order", async () => {
    const { app, db, owner } = await setupApp();
    apps.push(app);
    const supplier = seedSupplier(db, "مورد هواتف", "phones,accessories");
    const modelId = seedModel(db);
    const po = (
      await app.inject({
        method: "POST",
        url: "/api/v1/purchase-orders",
        headers: owner,
        payload: {
          supplier_id: supplier,
          kind: "phones",
          items: [{ device_model_id: modelId, description: "Apple iPhone 15", qty_ordered: 1 }],
        },
      })
    ).json() as any;

    const phonePayload = {
      brand: "Apple",
      model: "iPhone 15",
      color: "Black",
      condition: "new",
      sale_price: 50000,
    };

    const before = counts(db);
    const r = await app.inject({
      method: "POST",
      url: `/api/v1/purchase-orders/${po.id}/convert`,
      headers: owner,
      payload: {
        request_id: "recv-3",
        invoice_date: "2026-12-17",
        paid_now: 0,
        items: [
          {
            order_item_id: po.items[0].id,
            qty_received: 1,
            phones: [{ unit_cost: 40000, phone: { ...phonePayload, imei: "490154203237518" } }],
          },
        ],
        extras: {
          product_items: [],
          phone_items: [
            {
              device_model_id: modelId,
              description: "Apple iPhone 15",
              phones: [{ unit_cost: 40000, phone: { ...phonePayload, imei: "490154203237526" } }],
            },
          ],
        },
      },
    });
    expect(r.statusCode).toBe(200);
    const body = r.json() as any;

    // 1 normal + 1 extra same model = 2 received, ordered raised to 2
    expect(body.order.items[0].qty_received).toBe(2);
    expect(body.order.items[0].qty_ordered).toBe(2);
    expect(body.order.status).toBe("converted");

    const after = counts(db);
    expect(after.purchaseInvoices).toBe(before.purchaseInvoices + 1);
    expect(after.purchaseItems).toBe(before.purchaseItems + 2);
    // 2 phones inserted
    const phones = (db.prepare("SELECT COUNT(*) AS c FROM phones").get() as any).c as number;
    expect(phones).toBe(2);
    const imeis = db.prepare("SELECT imei FROM phones ORDER BY imei").all() as any[];
    expect(imeis.map((x) => x.imei)).toEqual(["490154203237518", "490154203237526"]);
    // no cash (paid_now 0)
    expect(after.cashTx).toBe(before.cashTx);
  });

  test("request_id already used by an invoice without purchase_order_id => 409, no link/apply", async () => {
    const { app, db, owner } = await setupApp();
    apps.push(app);
    const supplier = seedSupplier(db, "مورد");
    const productId = seedProduct(db, "شاحن");

    // A normal purchase (not PO) already recorded with the same request_id.
    const normal = await app.inject({
      method: "POST",
      url: "/api/v1/purchases",
      headers: owner,
      payload: {
        request_id: "shared-req",
        kind: "products",
        supplier_id: supplier,
        invoice_date: "2026-12-17",
        paid_now: 0,
        items: [{ kind: "product", product_id: productId, qty: 1, unit_cost: 700 }],
      },
    });
    expect(normal.statusCode).toBe(201);
    const normalInvoiceId = (normal.json() as any).id;

    const po = (
      await app.inject({
        method: "POST",
        url: "/api/v1/purchase-orders",
        headers: owner,
        payload: { supplier_id: supplier, kind: "products", items: [{ product_id: productId, qty_ordered: 2 }] },
      })
    ).json() as any;

    const before = counts(db);
    const qtyBefore = (db.prepare("SELECT qty FROM products WHERE id=?").get(productId) as any).qty;

    const r = await app.inject({
      method: "POST",
      url: `/api/v1/purchase-orders/${po.id}/convert`,
      headers: owner,
      payload: {
        request_id: "shared-req",
        invoice_date: "2026-12-17",
        paid_now: 0,
        items: [{ order_item_id: po.items[0].id, qty_received: 2, unit_cost: 700 }],
      },
    });
    expect(r.statusCode).toBe(409);
    expect((r.json() as any).code).toBe("DUPLICATE_PURCHASE_REQUEST");

    const after = counts(db);
    expect(after).toEqual(before);
    expect((db.prepare("SELECT qty FROM products WHERE id=?").get(productId) as any).qty).toBe(qtyBefore);
    const row = db.prepare("SELECT purchase_order_id FROM purchase_invoices WHERE id=?").get(normalInvoiceId) as any;
    expect(row.purchase_order_id).toBeNull();
    const poRow = db.prepare("SELECT status FROM purchase_orders WHERE id=?").get(po.id) as any;
    expect(poRow.status).toBe("open");
  });
});
