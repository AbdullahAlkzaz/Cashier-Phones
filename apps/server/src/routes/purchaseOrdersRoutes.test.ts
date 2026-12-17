import { afterEach, describe, expect, test } from "vitest";
import { buildApp } from "../app.js";
import { freshDb } from "../testUtils.js";
import { permissionForRoute } from "../auth/routePermissions.js";

const LOCAL_TOKEN = "b".repeat(64);
const OWNER_PASSWORD = "owner-pass-123";

async function setupApp() {
  const db = freshDb();
  const app = await buildApp({ db, localSetupToken: LOCAL_TOKEN, dataDir: ":memory:" });
  await app.inject({ method: "POST", url: "/api/v1/setup", payload: { password: OWNER_PASSWORD, shop_name: "متجر" } });
  const login = await app.inject({ method: "POST", url: "/api/v1/auth/login", headers: { "x-cashier-local-token": LOCAL_TOKEN }, payload: { secret: OWNER_PASSWORD } });
  const ownerToken = (login.json() as { owner_token: string }).owner_token;
  const owner = { "x-cashier-local-token": LOCAL_TOKEN, "x-owner-token": ownerToken };
  return { app, db, owner };
}

async function enableAuth(app: Awaited<ReturnType<typeof buildApp>>, owner: Record<string, string>) {
  // create local cashier pc device by touching auth/me
  await app.inject({ method: "GET", url: "/api/v1/auth/me", headers: owner });
  // prereqs: active cashier with PIN, local cashier device, every user has >=1 permission
  const cashier = await app.inject({ method: "POST", url: "/api/v1/users", headers: owner, payload: { name: "كاشير تفعيل", role: "cashier", pin: "1234" } });
  if (cashier.statusCode === 201) {
    const id = (cashier.json() as any).id;
    await app.inject({ method: "PUT", url: `/api/v1/users/${id}/permissions`, headers: owner, payload: { permissions: ["page.home"] } });
  }
  const users = (await app.inject({ method: "GET", url: "/api/v1/users", headers: owner })).json() as any[];
  for (const u of users) {
    const cur = await app.inject({ method: "GET", url: `/api/v1/users/${u.id}/permissions`, headers: owner });
    const body = cur.json() as any;
    const perms = Array.isArray(body) ? body : (body?.permissions ?? []);
    if (perms.length === 0) {
      await app.inject({ method: "PUT", url: `/api/v1/users/${u.id}/permissions`, headers: owner, payload: { permissions: ["page.home"] } });
    }
  }
  const res = await app.inject({ method: "PUT", url: "/api/v1/settings/auth-enforced", headers: owner, payload: { enabled: true } });
  expect(res.statusCode).toBe(200);
}

let pinSeq = 2000;
async function makeStaff(
  app: Awaited<ReturnType<typeof buildApp>>,
  owner: Record<string, string>,
  name: string,
  role: "cashier" | "technician",
  permissions: string[],
) {
  const pin = String(++pinSeq);
  const created = await app.inject({ method: "POST", url: "/api/v1/users", headers: owner, payload: { name, role, pin } });
  expect(created.statusCode).toBe(201);
  const id = (created.json() as { id: number }).id;
  const perms = await app.inject({ method: "PUT", url: `/api/v1/users/${id}/permissions`, headers: owner, payload: { permissions } });
  expect(perms.statusCode).toBe(200);
  // pair a device
  const codeRes = await app.inject({ method: "POST", url: "/api/v1/pairing-codes", headers: owner, payload: { kind: "mobile" } });
  expect(codeRes.statusCode).toBe(201);
  const code = (codeRes.json() as { code: string }).code;
  const pair = await app.inject({ method: "POST", url: "/api/v1/devices/pair", payload: { code, name } });
  expect(pair.statusCode).toBe(201);
  const deviceToken = (pair.json() as { token: string }).token;
  const login = await app.inject({ method: "POST", url: "/api/v1/auth/login", headers: { "x-device-token": deviceToken }, payload: { secret: pin } });
  expect(login.statusCode).toBe(200);
  const session = (login.json() as { session_token: string }).session_token;
  return { headers: { "x-device-token": deviceToken, "x-session-token": session }, id };
}

function seedSupplier(db: any, name: string, categories: string | null = null) {
  const info = db.prepare("INSERT INTO suppliers(name, phone, categories, is_active) VALUES (?, NULL, ?, 1)").run(name, categories);
  return Number(info.lastInsertRowid);
}
function seedProduct(db: any, name: string, minQty = 0) {
  const info = db.prepare("INSERT INTO products(name, type, cost_price, sale_price, qty, min_qty, is_active) VALUES (?, 'accessory', 1000, 1500, 0, ?, 1)").run(name, minQty);
  return Number(info.lastInsertRowid);
}
function seedModel(db: any) {
  const b = db.prepare("INSERT INTO device_brands(name,name_norm,aliases,source,is_active) VALUES ('Apple','apple','[]','seed',1)").run();
  const m = db.prepare("INSERT INTO device_models(brand_id,name,name_norm,device_type,release_year,aliases,search_text,source,is_active) VALUES (?,?,?,?,?,'[]',?, 'seed',1)").run(Number(b.lastInsertRowid), 'iPhone 15', 'iphone 15', 'phone', 2023, 'apple iphone 15');
  return Number(m.lastInsertRowid);
}

describe("purchase orders routes", () => {
  const apps: Array<Awaited<ReturnType<typeof buildApp>>> = [];
  afterEach(async () => { await Promise.all(apps.splice(0).map((a) => a.close())); });

  test("route permissions are mapped", () => {
    expect(permissionForRoute("GET", "/api/v1/purchase-orders")).toBe("view.purchase_orders");
    expect(permissionForRoute("POST", "/api/v1/purchase-orders")).toBe("action.purchase_order.manage");
    expect(permissionForRoute("GET", "/api/v1/purchase-orders/:id")).toBe("view.purchase_orders");
    expect(permissionForRoute("PATCH", "/api/v1/purchase-orders/:id")).toBe("action.purchase_order.manage");
    expect(permissionForRoute("POST", "/api/v1/purchase-orders/:id/cancel")).toBe("action.purchase_order.manage");
    expect(permissionForRoute("POST", "/api/v1/purchase-orders/:id/convert")).toBe("action.purchase_order.receive");
    expect(permissionForRoute("POST", "/api/v1/purchase-orders/:id/items")).toBe("action.purchase_order.manage");
    expect(permissionForRoute("PATCH", "/api/v1/purchase-orders/:id/items/:itemId")).toBe("action.purchase_order.manage");
    expect(permissionForRoute("DELETE", "/api/v1/purchase-orders/:id/items/:itemId")).toBe("action.purchase_order.manage");
  });

  test("create product/phone order, OPEN_ORDER_EXISTS, append, create_new, merge, idempotency", async () => {
    const { app, db, owner } = await setupApp();
    apps.push(app);
    const supplier = seedSupplier(db, "مورد اكسسوارات");
    const phoneSupplier = seedSupplier(db, "مورد هواتف", "phones,accessories");
    const p1 = seedProduct(db, "جراب");
    const modelId = seedModel(db);

    const create = await app.inject({ method: "POST", url: "/api/v1/purchase-orders", headers: owner, payload: { request_id: "po-1", supplier_id: supplier, kind: "products", items: [{ product_id: p1, qty_ordered: 3 }] } });
    expect(create.statusCode).toBe(201);
    const order = create.json() as any;
    expect(order.number).toBe(1);
    expect(order.status).toBe("open");
    expect(order.items[0].qty_ordered).toBe(3);

    // idempotency
    const again = await app.inject({ method: "POST", url: "/api/v1/purchase-orders", headers: owner, payload: { request_id: "po-1", supplier_id: supplier, kind: "products", items: [{ product_id: p1, qty_ordered: 3 }] } });
    expect(again.statusCode).toBe(201);
    expect((again.json() as any).id).toBe(order.id);

    // OPEN_ORDER_EXISTS
    const dup = await app.inject({ method: "POST", url: "/api/v1/purchase-orders", headers: owner, payload: { supplier_id: supplier, kind: "products", items: [{ product_id: p1, qty_ordered: 1 }] } });
    expect(dup.statusCode).toBe(409);
    expect((dup.json() as any).code).toBe("OPEN_ORDER_EXISTS");
    expect((dup.json() as any).details.open_order.id).toBe(order.id);

    // append merges same product
    const appended = await app.inject({ method: "POST", url: "/api/v1/purchase-orders", headers: owner, payload: { supplier_id: supplier, kind: "products", append_to_order_id: order.id, items: [{ product_id: p1, qty_ordered: 2 }] } });
    expect(appended.statusCode).toBe(201);
    expect((appended.json() as any).items[0].qty_ordered).toBe(5);

    // create_new
    const p2 = seedProduct(db, "شاحن");
    const fresh = await app.inject({ method: "POST", url: "/api/v1/purchase-orders", headers: owner, payload: { supplier_id: supplier, kind: "products", create_new: true, items: [{ product_id: p2, qty_ordered: 1 }] } });
    expect(fresh.statusCode).toBe(201);
    expect((fresh.json() as any).id).not.toBe(order.id);

    // phone order requires phone-capable supplier
    const badPhone = await app.inject({ method: "POST", url: "/api/v1/purchase-orders", headers: owner, payload: { supplier_id: supplier, kind: "phones", items: [{ device_model_id: modelId, description: "Apple iPhone 15", qty_ordered: 1 }] } });
    expect(badPhone.statusCode).toBe(400);
    expect((badPhone.json() as any).code).toBe("SUPPLIER_CANNOT_SELL_PHONES");

    const phoneOrder = await app.inject({ method: "POST", url: "/api/v1/purchase-orders", headers: owner, payload: { supplier_id: phoneSupplier, kind: "phones", items: [{ device_model_id: modelId, description: "Apple iPhone 15", qty_ordered: 2 }] } });
    expect(phoneOrder.statusCode).toBe(201);
    expect((phoneOrder.json() as any).kind).toBe("phones");
  });

  test("edit/delete item and supplier while open; reject after cancel/convert", async () => {
    const { app, db, owner } = await setupApp();
    apps.push(app);
    const s1 = seedSupplier(db, "مورد 1");
    const s2 = seedSupplier(db, "مورد 2");
    const p1 = seedProduct(db, "سماعة");
    const p2 = seedProduct(db, "كابل");
    const created = await app.inject({ method: "POST", url: "/api/v1/purchase-orders", headers: owner, payload: { supplier_id: s1, kind: "products", items: [{ product_id: p1, qty_ordered: 2 }] } });
    const order = created.json() as any;
    const itemId = order.items[0].id;

    const upd = await app.inject({ method: "PATCH", url: `/api/v1/purchase-orders/${order.id}`, headers: owner, payload: { supplier_id: s2, note: "ملاحظة" } });
    expect(upd.statusCode).toBe(200);
    expect((upd.json() as any).supplier_id).toBe(s2);

    const add = await app.inject({ method: "POST", url: `/api/v1/purchase-orders/${order.id}/items`, headers: owner, payload: { items: [{ product_id: p2, qty_ordered: 1 }] } });
    expect(add.statusCode).toBe(200);
    expect((add.json() as any).items.length).toBe(2);

    const updItem = await app.inject({ method: "PATCH", url: `/api/v1/purchase-orders/${order.id}/items/${itemId}`, headers: owner, payload: { qty_ordered: 4 } });
    expect(updItem.statusCode).toBe(200);
    expect(((updItem.json() as any).items.find((i:any)=>i.id===itemId).qty_ordered)).toBe(4);

    const del = await app.inject({ method: "DELETE", url: `/api/v1/purchase-orders/${order.id}/items/${(add.json() as any).items.find((i:any)=>i.product_id===p2).id}`, headers: owner });
    expect(del.statusCode).toBe(200);

    const cancel = await app.inject({ method: "POST", url: `/api/v1/purchase-orders/${order.id}/cancel`, headers: owner });
    expect(cancel.statusCode).toBe(200);
    expect((cancel.json() as any).status).toBe("cancelled");

    const editAfter = await app.inject({ method: "PATCH", url: `/api/v1/purchase-orders/${order.id}`, headers: owner, payload: { note: "x" } });
    expect(editAfter.statusCode).toBe(409);
    expect((editAfter.json() as any).code).toBe("PURCHASE_ORDER_NOT_OPEN");
  });

  test("convert creates real purchase (stock/cash/debt) and PO counters independent", async () => {
    const { app, db, owner } = await setupApp();
    apps.push(app);
    const supplier = seedSupplier(db, "مورد");
    const p1 = seedProduct(db, "شاشة", 0);
    const beforePurchaseCounter = (db.prepare("SELECT last_value FROM counters WHERE name='purchase'").get() as any).last_value;

    const po = (await app.inject({ method: "POST", url: "/api/v1/purchase-orders", headers: owner, payload: { supplier_id: supplier, kind: "products", items: [{ product_id: p1, qty_ordered: 5 }] } })).json() as any;
    expect(po.number).toBe(1);

    const convert = await app.inject({ method: "POST", url: `/api/v1/purchase-orders/${po.id}/convert`, headers: owner, payload: {
      invoice_date: "2026-12-17",
      paid_now: 3000,
      items: [{ order_item_id: po.items[0].id, qty_received: 3, unit_cost: 1000 }],
      close_with_received: false,
    }});
    expect(convert.statusCode).toBe(200);
    const body = convert.json() as any;
    expect(body.invoice.total).toBe(3000);
    expect(body.invoice.purchase_order_id).toBe(po.id);
    expect(body.order.items[0].qty_received).toBe(3);
    expect(body.order.status).toBe("open"); // partial

    // stock moved
    const stock = (db.prepare("SELECT qty FROM products WHERE id=?").get(p1) as any).qty;
    expect(stock).toBe(3);
    // cash/debt: total 3000, paid 3000
    const inv = db.prepare("SELECT total FROM purchase_invoices WHERE id=?").get(body.invoice.id) as any;
    expect(inv.total).toBe(3000);

    // purchase counter advanced but PO counter unaffected by purchases; PO counter unaffected here
    const afterPurchaseCounter = (db.prepare("SELECT last_value FROM counters WHERE name='purchase'").get() as any).last_value;
    expect(afterPurchaseCounter).toBe(beforePurchaseCounter + 1);
    const poCounter = (db.prepare("SELECT last_value FROM counters WHERE name='purchase_order'").get() as any).last_value;
    expect(poCounter).toBe(1);

    // complete remaining
    const convert2 = await app.inject({ method: "POST", url: `/api/v1/purchase-orders/${po.id}/convert`, headers: owner, payload: {
      invoice_date: "2026-12-17",
      paid_now: 2000,
      items: [{ order_item_id: po.items[0].id, qty_received: 2, unit_cost: 1000 }],
    }});
    expect(convert2.statusCode).toBe(200);
    const body2 = convert2.json() as any;
    expect(body2.order.status).toBe("converted");
    expect(body2.order.items[0].qty_received).toBe(5);
    const stock2 = (db.prepare("SELECT qty FROM products WHERE id=?").get(p1) as any).qty;
    expect(stock2).toBe(5);

    // counters: purchase counter +1 again, PO counter still 1
    const afterPurchaseCounter2 = (db.prepare("SELECT last_value FROM counters WHERE name='purchase'").get() as any).last_value;
    expect(afterPurchaseCounter2).toBe(beforePurchaseCounter + 2);
    const poCounter2 = (db.prepare("SELECT last_value FROM counters WHERE name='purchase_order'").get() as any).last_value;
    expect(poCounter2).toBe(1);
  });

  test("failed convert does not change order and no financial effect", async () => {
    const { app, db, owner } = await setupApp();
    apps.push(app);
    const supplier = seedSupplier(db, "مورد");
    const p1 = seedProduct(db, "بطارية", 0);
    const po = (await app.inject({ method: "POST", url: "/api/v1/purchase-orders", headers: owner, payload: { supplier_id: supplier, kind: "products", items: [{ product_id: p1, qty_ordered: 2 }] } })).json() as any;
    const stockBefore = (db.prepare("SELECT qty FROM products WHERE id=?").get(p1) as any).qty;
    const txCountBefore = (db.prepare("SELECT COUNT(*) AS c FROM transactions").get() as any).c;

    // invalid: unit_cost missing => 400
    const bad = await app.inject({ method: "POST", url: `/api/v1/purchase-orders/${po.id}/convert`, headers: owner, payload: {
      invoice_date: "2026-12-17",
      paid_now: 1000,
      items: [{ order_item_id: po.items[0].id, qty_received: 1 }],
    }});
    expect(bad.statusCode).toBe(400);

    const poAfter = (await app.inject({ method: "GET", url: `/api/v1/purchase-orders/${po.id}`, headers: owner })).json() as any;
    expect(poAfter.items[0].qty_received).toBe(0);
    expect(poAfter.status).toBe("open");
    const stockAfter = (db.prepare("SELECT qty FROM products WHERE id=?").get(p1) as any).qty;
    expect(stockAfter).toBe(stockBefore);
    const txCountAfter = (db.prepare("SELECT COUNT(*) AS c FROM transactions").get() as any).c;
    expect(txCountAfter).toBe(txCountBefore);
  });

  test("cancel has no financial/stock effect", async () => {
    const { app, db, owner } = await setupApp();
    apps.push(app);
    const supplier = seedSupplier(db, "مورد");
    const p1 = seedProduct(db, "غطاء", 0);
    const po = (await app.inject({ method: "POST", url: "/api/v1/purchase-orders", headers: owner, payload: { supplier_id: supplier, kind: "products", items: [{ product_id: p1, qty_ordered: 2 }] } })).json() as any;
    const stockBefore = (db.prepare("SELECT qty FROM products WHERE id=?").get(p1) as any).qty;
    const txBefore = (db.prepare("SELECT COUNT(*) AS c FROM transactions").get() as any).c;
    const res = await app.inject({ method: "POST", url: `/api/v1/purchase-orders/${po.id}/cancel`, headers: owner });
    expect(res.statusCode).toBe(200);
    expect((db.prepare("SELECT qty FROM products WHERE id=?").get(p1) as any).qty).toBe(stockBefore);
    expect((db.prepare("SELECT COUNT(*) AS c FROM transactions").get() as any).c).toBe(txBefore);
  });

  test("shortages exclude on-order items and show تحت الطلب status", async () => {
    const { app, db, owner } = await setupApp();
    apps.push(app);
    const supplier = seedSupplier(db, "مورد");
    const p1 = seedProduct(db, "صنف ناقص", 5); // min 5, qty 0 => out
    const p2 = seedProduct(db, "صنف ناقص 2", 5);
    // create open PO for p1
    await app.inject({ method: "POST", url: "/api/v1/purchase-orders", headers: owner, payload: { supplier_id: supplier, kind: "products", items: [{ product_id: p1, qty_ordered: 3 }] } });

    const res = await app.inject({ method: "GET", url: "/api/v1/inventory/shortages?status=all", headers: owner });
    expect(res.statusCode).toBe(200);
    const body = res.json() as any;
    const row1 = body.items.find((r: any) => r.product_id === p1);
    const row2 = body.items.find((r: any) => r.product_id === p2);
    expect(row1).toBeTruthy();
    expect(row1.status).toBe("on_order");
    expect(row1.on_order_qty).toBe(3);
    expect(row1.on_order_po_number).toBe(1);
    expect(row1.on_order_supplier_name).toBe("مورد");
    // suggested = min_qty - current_qty - on_order = 5 - 0 - 3 = 2
    expect(row1.suggested_qty).toBe(2);
    expect(row2.status).toBe("out");

    // excluded from out/low filters
    const out = await app.inject({ method: "GET", url: "/api/v1/inventory/shortages?status=out", headers: owner });
    const outIds = (out.json() as any).items.map((r: any) => r.product_id);
    expect(outIds).not.toContain(p1);
    expect(outIds).toContain(p2);
  });

  test("permissions: owner 200, staff with permission 200, without 403 (auth enforced)", async () => {
    const { app, db, owner } = await setupApp();
    apps.push(app);
    const supplier = seedSupplier(db, "مورد");
    const p1 = seedProduct(db, "منتج");

    // create staff BEFORE enabling auth
    const noPerm = await makeStaff(app, owner, "كاشير بلا صلاحية", "cashier", ["page.sales"]);
    const viewer = await makeStaff(app, owner, "عارض", "cashier", ["view.purchase_orders"]);
    const manager = await makeStaff(app, owner, "مدير مشتريات", "cashier", ["view.purchase_orders", "action.purchase_order.manage"]);

    await enableAuth(app, owner);

    // owner can list
    const ownerRes = await app.inject({ method: "GET", url: "/api/v1/purchase-orders", headers: owner });
    expect(ownerRes.statusCode).toBe(200);

    // staff without permissions
    const noPermRes = await app.inject({ method: "GET", url: "/api/v1/purchase-orders", headers: noPerm.headers });
    expect(noPermRes.statusCode).toBe(403);

    // staff with view permission
    const viewRes = await app.inject({ method: "GET", url: "/api/v1/purchase-orders", headers: viewer.headers });
    expect(viewRes.statusCode).toBe(200);
    const createNo = await app.inject({ method: "POST", url: "/api/v1/purchase-orders", headers: viewer.headers, payload: { supplier_id: supplier, kind: "products", items: [{ product_id: p1, qty_ordered: 1 }] } });
    expect(createNo.statusCode).toBe(403);

    // staff with manage permission
    const createOk = await app.inject({ method: "POST", url: "/api/v1/purchase-orders", headers: manager.headers, payload: { supplier_id: supplier, kind: "products", items: [{ product_id: p1, qty_ordered: 1 }] } });
    expect(createOk.statusCode).toBe(201);
  });

  test("convert requires action.purchase_order.receive", async () => {
    const { app, db, owner } = await setupApp();
    apps.push(app);
    const supplier = seedSupplier(db, "مورد");
    const p1 = seedProduct(db, "منتج");
    const po = (await app.inject({ method: "POST", url: "/api/v1/purchase-orders", headers: owner, payload: { supplier_id: supplier, kind: "products", items: [{ product_id: p1, qty_ordered: 1 }] } })).json() as any;

    const noReceive = await makeStaff(app, owner, "بدون استلام", "cashier", ["view.purchase_orders", "action.purchase_order.manage"]);
    const receiver = await makeStaff(app, owner, "مستلم", "cashier", ["view.purchase_orders", "action.purchase_order.receive"]);
    await enableAuth(app, owner);

    const denied = await app.inject({ method: "POST", url: `/api/v1/purchase-orders/${po.id}/convert`, headers: noReceive.headers, payload: { invoice_date: "2026-12-17", paid_now: 1000, items: [{ order_item_id: po.items[0].id, qty_received: 1, unit_cost: 1000 }] } });
    expect(denied.statusCode).toBe(403);

    const ok = await app.inject({ method: "POST", url: `/api/v1/purchase-orders/${po.id}/convert`, headers: receiver.headers, payload: { invoice_date: "2026-12-17", paid_now: 1000, items: [{ order_item_id: po.items[0].id, qty_received: 1, unit_cost: 1000 }] } });
    expect(ok.statusCode).toBe(200);
  });

  test("PO number sequence has no gaps and is independent of purchase invoices", async () => {
    const { app, db, owner } = await setupApp();
    apps.push(app);
    const supplier = seedSupplier(db, "مورد");
    const p1 = seedProduct(db, "منتج1");
    const p2 = seedProduct(db, "منتج2");
    const p3 = seedProduct(db, "منتج3");
    const a = (await app.inject({ method: "POST", url: "/api/v1/purchase-orders", headers: owner, payload: { supplier_id: supplier, kind: "products", create_new: true, items: [{ product_id: p1, qty_ordered: 1 }] } })).json() as any;
    // create a normal purchase invoice (advances purchase counter)
    await app.inject({ method: "POST", url: "/api/v1/purchases", headers: owner, payload: { kind: "products", supplier_id: supplier, invoice_date: "2026-12-17", items: [{ kind: "product", product_id: p2, qty: 1, unit_cost: 100 }], paid_now: 100 } });
    const b = (await app.inject({ method: "POST", url: "/api/v1/purchase-orders", headers: owner, payload: { supplier_id: supplier, kind: "products", create_new: true, items: [{ product_id: p3, qty_ordered: 1 }] } })).json() as any;
    expect(a.number).toBe(1);
    expect(b.number).toBe(2);
    const poCounter = (db.prepare("SELECT last_value FROM counters WHERE name='purchase_order'").get() as any).last_value;
    const purchaseCounter = (db.prepare("SELECT last_value FROM counters WHERE name='purchase'").get() as any).last_value;
    expect(poCounter).toBe(2);
    expect(purchaseCounter).toBe(1);
  });

  test("partial receive with close_with_received=true converts order and remainder returns to shortages by balance", async () => {
    const { app, db, owner } = await setupApp();
    apps.push(app);
    const supplier = seedSupplier(db, "مورد");
    // min 5, qty 0 => shortage (out). Order 5 covers it as on_order.
    const p1 = seedProduct(db, "صنف ناقص جزئي", 5);

    const po = (await app.inject({
      method: "POST",
      url: "/api/v1/purchase-orders",
      headers: owner,
      payload: { supplier_id: supplier, kind: "products", items: [{ product_id: p1, qty_ordered: 5 }] },
    })).json() as any;
    expect(po.status).toBe("open");

    const convert = await app.inject({
      method: "POST",
      url: `/api/v1/purchase-orders/${po.id}/convert`,
      headers: owner,
      payload: {
        invoice_date: "2026-12-17",
        paid_now: 3000,
        items: [{ order_item_id: po.items[0].id, qty_received: 3, unit_cost: 1000 }],
        close_with_received: true,
      },
    });
    expect(convert.statusCode).toBe(200);
    const body = convert.json() as any;
    expect(body.order.status).toBe("converted");
    expect(body.order.items[0].qty_ordered).toBe(5);
    expect(body.order.items[0].qty_received).toBe(3);
    expect(body.order.items[0].qty_remaining).toBe(2);

    // Stock reflects what was actually received.
    const stock = (db.prepare("SELECT qty FROM products WHERE id=?").get(p1) as any).qty;
    expect(stock).toBe(3);

    // Remainder must show in shortages by balance (PO closed => no on_order coverage).
    const shortages = await app.inject({ method: "GET", url: "/api/v1/inventory/shortages?status=all", headers: owner });
    expect(shortages.statusCode).toBe(200);
    const row = (shortages.json() as any).items.find((r: any) => r.product_id === p1);
    expect(row).toBeTruthy();
    expect(row.status).not.toBe("on_order");
    expect(row.on_order_qty).toBe(0);
    expect(row.current_qty).toBe(3);
    expect(row.min_qty).toBe(5);
    expect(row.suggested_qty).toBe(2);
  });

  test("convert allows over-receive and extra product when manager receives (and rolls back on failure)", async () => {
    const { app, db, owner } = await setupApp();
    await enableAuth(app, owner);
    const staff = await makeStaff(app, owner, "مستلم", "cashier", ["action.purchase_order.receive", "action.purchase_order.manage", "action.purchase.create"]);

    const supplierId = seedSupplier(db, "مورد");
    const p1 = seedProduct(db, "صنف1");
    const pExtra = seedProduct(db, "صنف زيادة");

    const created = await app.inject({ method: "POST", url: "/api/v1/purchase-orders", headers: owner, payload: { supplier_id: supplierId, kind: "products", items: [{ product_id: p1, qty_ordered: 2 }] } });
    expect(created.statusCode).toBe(201);
    const orderId = (created.json() as any).id;

    // over-receive qty (3 > remaining 2) + extra product
    const ok = await app.inject({
      method: "POST",
      url: `/api/v1/purchase-orders/${orderId}/convert`,
      headers: staff.headers,
      payload: {
        invoice_date: "2026-12-17",
        paid_now: 3500,
        items: [{ order_item_id: (created.json() as any).items[0].id, qty_received: 3, unit_cost: 1000 }],
        extras: { product_items: [{ product_id: pExtra, qty_received: 1, unit_cost: 500 }], phone_items: [] },
      },
    });
    expect(ok.statusCode).toBe(200);
    const body = ok.json() as any;
    expect(body.order.status).toBe("converted");
    expect(body.invoice.items.length).toBe(2); // 3 of p1 + 1 extra
    // order has extra line
    const detail = await app.inject({ method: "GET", url: `/api/v1/purchase-orders/${orderId}`, headers: owner });
    const items = (detail.json() as any).items;
    expect(items.length).toBe(2);
    const extraLine = items.find((it: any) => it.product_id === pExtra);
    expect(extraLine.qty_ordered).toBe(1);
    expect(extraLine.qty_received).toBe(1);

    // rollback: over-receive on a fresh order but cause purchase failure via invalid payments account
    const p2 = seedProduct(db, "صنف2");
    const created2 = await app.inject({ method: "POST", url: "/api/v1/purchase-orders", headers: owner, payload: { supplier_id: supplierId, kind: "products", items: [{ product_id: p2, qty_ordered: 2 }] } });
    const order2 = created2.json() as any;
    const bad = await app.inject({
      method: "POST",
      url: `/api/v1/purchase-orders/${order2.id}/convert`,
      headers: staff.headers,
      payload: {
        invoice_date: "2026-12-17",
        items: [{ order_item_id: order2.items[0].id, qty_received: 3, unit_cost: 1000 }],
        payments: [{ account_id: 999999, amount: 3000 }],
        paid_now: 3000,
      },
    });
    expect(bad.statusCode).toBeGreaterThanOrEqual(400);
    const after = (await app.inject({ method: "GET", url: `/api/v1/purchase-orders/${order2.id}`, headers: owner })).json() as any;
    expect(after.status).toBe("open");
    expect(after.items[0].qty_ordered).toBe(2); // not expanded
    expect(after.items[0].qty_received).toBe(0);
    await app.close();
  });

  test("convert rejects extras/over-receive without manage permission", async () => {
    const { app, db, owner } = await setupApp();
    await enableAuth(app, owner);
    const receiverOnly = await makeStaff(app, owner, "مستلم فقط", "cashier", ["action.purchase_order.receive", "action.purchase.create"]);

    const supplierId = seedSupplier(db, "مورد2");
    const p1 = seedProduct(db, "صنف أ");
    const pExtra = seedProduct(db, "صنف ب");
    const created = await app.inject({ method: "POST", url: "/api/v1/purchase-orders", headers: owner, payload: { supplier_id: supplierId, kind: "products", items: [{ product_id: p1, qty_ordered: 1 }] } });
    const order = (created.json() as any);

    const over = await app.inject({
      method: "POST", url: `/api/v1/purchase-orders/${order.id}/convert`, headers: receiverOnly.headers,
      payload: { invoice_date: "2026-12-17", items: [{ order_item_id: order.items[0].id, qty_received: 2, unit_cost: 1000 }] },
    });
    expect(over.statusCode).toBe(403);

    const extra = await app.inject({
      method: "POST", url: `/api/v1/purchase-orders/${order.id}/convert`, headers: receiverOnly.headers,
      payload: { invoice_date: "2026-12-17", paid_now: 1500, items: [{ order_item_id: order.items[0].id, qty_received: 1, unit_cost: 1000 }], extras: { product_items: [{ product_id: pExtra, qty_received: 1, unit_cost: 500 }], phone_items: [] } },
    });
    expect(extra.statusCode).toBe(403);
    await app.close();
  });
});
