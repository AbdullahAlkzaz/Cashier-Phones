import { describe, expect, it } from "vitest";
import ExcelJS from "exceljs";
import { DEFAULT_TEMPLATES, PERMISSION_CATALOG } from "@cashier/shared";
import { buildApp } from "../src/app.js";
import { listInventoryReportAlerts, inventoryReportSummary } from "../src/repositories/reportsRepository.js";
import { listShortages, getProductsForShortageExport } from "../src/repositories/inventoryRepository.js";
import { buildShortagesExport } from "../src/services/shortagesService.js";
import { freshDb } from "../src/testUtils.js";

function seedProduct(db: ReturnType<typeof freshDb>, opts: { name: string; sku?: string; barcode?: string; min_qty?: number; is_active?: number }) {
  const info = db
    .prepare(
      "INSERT INTO products(name, sku, barcode, type, cost_price, sale_price, min_qty, is_active) VALUES (?,?,?,?,0,0,?,?)",
    )
    .run(opts.name, opts.sku ?? null, opts.barcode ?? null, "accessory", opts.min_qty ?? 0, opts.is_active ?? 1);
  return Number(info.lastInsertRowid);
}

function addMovement(db: ReturnType<typeof freshDb>, productId: number, qty: number, at = "2026-05-01T10:00:00.000Z") {
  db.prepare(
    "INSERT INTO stock_movements(product_id, qty_change, reason, ref_type, ref_id, unit_cost, at) VALUES (?,?,?,?,?,?,?)",
  ).run(productId, qty, "adjustment", "test", 1, 100, at);
}

function seedSupplier(db: ReturnType<typeof freshDb>, name: string) {
  return Number(db.prepare("INSERT INTO suppliers(name) VALUES (?)").run(name).lastInsertRowid);
}

let purchaseSeq = 0;
function seedPurchase(db: ReturnType<typeof freshDb>, opts: { supplierId: number | null; status: string; invoiceDate: string; items: Array<{ productId: number; unitCost: number; qty?: number }> }) {
  purchaseSeq += 1;
  const inv = db
    .prepare(
      "INSERT INTO purchase_invoices(number, request_id, kind, supplier_id, invoice_date, subtotal, discount, tax_rate_bp, tax, total, status) VALUES (?,?,?,?,?,?,0,0,0,?,'posted')",
    )
    .run(purchaseSeq, `req-${purchaseSeq}-${Math.random()}`, "products", opts.supplierId, opts.invoiceDate, 1000, 1000);
  const invoiceId = Number(inv.lastInsertRowid);
  db.prepare("UPDATE purchase_invoices SET status=? WHERE id=?").run(opts.status, invoiceId);
  for (const item of opts.items) {
    db.prepare(
      "INSERT INTO purchase_items(invoice_id, product_id, description, qty, unit_cost, discount, line_total) VALUES (?,?,?,?,?,0,?)",
    ).run(invoiceId, item.productId, "x", item.qty ?? 1, item.unitCost, item.unitCost * (item.qty ?? 1));
  }
  return invoiceId;
}

async function loginOwner(app: Awaited<ReturnType<typeof buildApp>>) {
  const res = await app.inject({ method: "POST", url: "/api/v1/owner/unlock", payload: { password: "supersecret1" } });
  expect(res.statusCode).toBe(200);
  return res.json<{ token: string }>().token;
}

async function pairAndLoginCashier(app: Awaited<ReturnType<typeof buildApp>>, ownerToken: string, lanKey: string) {
  const created = await app.inject({
    method: "POST",
    url: "/api/v1/users",
    headers: { "x-owner-token": ownerToken },
    payload: { name: "كاشير", role: "cashier", pin: "1234" },
  });
  expect(created.statusCode).toBe(201);
  const { id: userId } = created.json<{ id: number }>();
  const codeRes = await app.inject({
    method: "POST",
    url: "/api/v1/pairing-codes",
    headers: { "x-owner-token": ownerToken },
    payload: { kind: "cashier_pc" },
  });
  const { code } = codeRes.json<{ code: string }>();
  const paired = await app.inject({
    method: "POST",
    url: "/api/v1/devices/pair",
    payload: { code, name: "جهاز الكاشير", lan_key: lanKey },
  });
  const { token: deviceToken } = paired.json<{ token: string }>();
  const login = await app.inject({
    method: "POST",
    url: "/api/v1/auth/login",
    headers: { "x-device-token": deviceToken },
    payload: { secret: "1234" },
  });
  const { session_token: sessionToken } = login.json<{ session_token: string }>();
  return { userId, deviceToken, sessionToken };
}

async function pairAndLoginTechnician(app: Awaited<ReturnType<typeof buildApp>>, ownerToken: string, lanKey: string) {
  const created = await app.inject({
    method: "POST",
    url: "/api/v1/users",
    headers: { "x-owner-token": ownerToken },
    payload: { name: "فني", role: "technician", pin: "5555" },
  });
  expect(created.statusCode).toBe(201);
  const codeRes = await app.inject({
    method: "POST",
    url: "/api/v1/pairing-codes",
    headers: { "x-owner-token": ownerToken },
    payload: { kind: "repair_pc" },
  });
  const { code } = codeRes.json<{ code: string }>();
  const paired = await app.inject({
    method: "POST",
    url: "/api/v1/devices/pair",
    payload: { code, name: "جهاز الصيانة", lan_key: lanKey },
  });
  const { token: deviceToken } = paired.json<{ token: string }>();
  const login = await app.inject({
    method: "POST",
    url: "/api/v1/auth/login",
    headers: { "x-device-token": deviceToken },
    payload: { secret: "5555" },
  });
  const { session_token: sessionToken } = login.json<{ session_token: string }>();
  return { deviceToken, sessionToken };
}

describe("shortages repository", () => {
  it("matches dashboard low-stock count and excludes inactive products", () => {
    const db = freshDb();
    const p1 = seedProduct(db, { name: "جراب", min_qty: 5 }); // low
    addMovement(db, p1, 2);
    const p2 = seedProduct(db, { name: "شاحن", min_qty: 3 }); // out
    addMovement(db, p2, 0);
    const p3 = seedProduct(db, { name: "سماعة", min_qty: 2 }); // ok
    addMovement(db, p3, 5);
    const p4 = seedProduct(db, { name: "قديم", min_qty: 10, is_active: 0 }); // inactive excluded
    addMovement(db, p4, 0);

    const summary = inventoryReportSummary(db);
    const alerts = listInventoryReportAlerts(db, 1, 100);
    const shortages = listShortages(db, { search: "", page: 1, pageSize: 100 });

    expect(summary.low_stock_products + summary.out_of_stock_products).toBe(2);
    expect(alerts.total).toBe(2);
    expect(shortages.total).toBe(2);
    expect(shortages.out_count).toBe(1);
    expect(shortages.low_count).toBe(1);
    expect(shortages.items.map((r) => r.name).sort()).toEqual(["جراب", "شاحن"]);
    expect(shortages.items.find((r) => r.name === "قديم")).toBeUndefined();
    // default sort: out first, then shortage size desc
    expect(shortages.items[0]?.name).toBe("شاحن"); // out
    expect(shortages.items[1]?.name).toBe("جراب"); // low
    db.close();
  });

  it("sorts out first then by shortage size desc then name and returns counts for filters", () => {
    const db = freshDb();
    const pOut = seedProduct(db, { name: "أ_out", min_qty: 2 });
    addMovement(db, pOut, 0); // shortage 2
    const pLowBig = seedProduct(db, { name: "ب_big", min_qty: 10 });
    addMovement(db, pLowBig, 1); // shortage 9
    const pLowSmall = seedProduct(db, { name: "ج_small", min_qty: 3 });
    addMovement(db, pLowSmall, 2); // shortage 1
    const rows = listShortages(db, { search: "", page: 1, pageSize: 100 });
    expect(rows.out_count).toBe(1);
    expect(rows.low_count).toBe(2);
    expect(rows.items.map((r) => r.name)).toEqual(["أ_out", "ب_big", "ج_small"]);
    const onlyOut = listShortages(db, { search: "", status: "out", page: 1, pageSize: 100 });
    expect(onlyOut.total).toBe(1);
    expect(onlyOut.out_count).toBe(1);
    expect(onlyOut.low_count).toBe(2);
    db.close();
  });

  it("derives last supplier from latest posted purchase and ignores void/draft/individual seller", () => {
    const db = freshDb();
    const supplierA = seedSupplier(db, "مورد أ");
    const supplierB = seedSupplier(db, "مورد ب");
    const p1 = seedProduct(db, { name: "كابل", min_qty: 5 });
    addMovement(db, p1, 1);
    const p2 = seedProduct(db, { name: "سماعة", min_qty: 5 });
    addMovement(db, p2, 1);
    const p3 = seedProduct(db, { name: "ماوس", min_qty: 5 });
    addMovement(db, p3, 0);

    // p1: older posted supplier A, latest posted supplier B, latest overall is void -> should pick B
    seedPurchase(db, { supplierId: supplierA, status: "posted", invoiceDate: "2026-01-01", items: [{ productId: p1, unitCost: 1000 }] });
    seedPurchase(db, { supplierId: supplierB, status: "posted", invoiceDate: "2026-02-01", items: [{ productId: p1, unitCost: 2500 }] });
    seedPurchase(db, { supplierId: supplierA, status: "void", invoiceDate: "2026-03-01", items: [{ productId: p1, unitCost: 9999 }] });
    // draft ignored
    seedPurchase(db, { supplierId: supplierA, status: "draft", invoiceDate: "2026-04-01", items: [{ productId: p1, unitCost: 8888 }] });

    // p2: individual seller (null supplier) on latest posted purchase => no supplier
    seedPurchase(db, { supplierId: null, status: "posted", invoiceDate: "2026-02-01", items: [{ productId: p2, unitCost: 700 }] });

    // p3: never purchased => no supplier

    const rows = listShortages(db, { search: "", page: 1, pageSize: 100 }).items;
    const r1 = rows.find((r) => r.product_id === p1)!;
    const r2 = rows.find((r) => r.product_id === p2)!;
    const r3 = rows.find((r) => r.product_id === p3)!;

    expect(r1.last_supplier_name).toBe("مورد ب");
    expect(r1.last_supplier_id).toBe(supplierB);
    expect(r1.last_unit_cost).toBe(2500);

    expect(r2.last_supplier_name).toBeNull();
    expect(r2.last_supplier_id).toBeNull();
    expect(r2.last_unit_cost).toBe(700); // cost exists but supplier is null

    expect(r3.last_supplier_name).toBeNull();
    expect(r3.last_unit_cost).toBeNull();
    db.close();
  });

  it("computes suggested_qty and handles min_qty 0 / qty 0 edge case", () => {
    const db = freshDb();
    const p1 = seedProduct(db, { name: "صفر", min_qty: 0 });
    addMovement(db, p1, 0); // current 0, min 0 => shortage (qty <= min_qty) suggested 1
    const p2 = seedProduct(db, { name: "ناقص", min_qty: 5 });
    addMovement(db, p2, 2); // suggested 3

    const rows = listShortages(db, { search: "", page: 1, pageSize: 100 }).items;
    expect(rows.find((r) => r.product_id === p1)?.suggested_qty).toBe(1);
    expect(rows.find((r) => r.product_id === p2)?.suggested_qty).toBe(3);
    db.close();
  });
});

describe("shortages export", () => {
  it("groups by supplier, adds بدون مورد sheet, sanitizes names, and excludes cost when not requested", async () => {
    const db = freshDb();
    const supplier = seedSupplier(db, "مورد/أ:*?");
    const p1 = seedProduct(db, { name: "كابل", barcode: "111", min_qty: 5 });
    addMovement(db, p1, 0);
    seedPurchase(db, { supplierId: supplier, status: "posted", invoiceDate: "2026-01-01", items: [{ productId: p1, unitCost: 1500 }] });
    const p2 = seedProduct(db, { name: "سماعة", barcode: "222", min_qty: 2 });
    addMovement(db, p2, 0);
    // p2 has no supplier

    const buf = await buildShortagesExport(
      db,
      { items: [{ product_id: p1, qty_requested: 4 }, { product_id: p2, qty_requested: 2 }], include_last_cost: false },
      new Date("2026-05-01T10:00:00Z"),
    );

    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(buf as unknown as ArrayBuffer);
    expect(wb.worksheets.length).toBe(2);
    const names = wb.worksheets.map((s) => s.name);
    expect(names.some((n) => n.includes("مورد"))).toBe(true);
    expect(names).toContain("بدون مورد");

    // no sheet name contains illegal chars
    for (const n of names) {
      expect(n).not.toMatch(/[\[\]:*?/\\]/);
      expect(n.length).toBeLessThanOrEqual(31);
    }

    // cost column must not exist
    for (const sheet of wb.worksheets) {
      const headerRow = sheet.getRow(3);
      const headers: string[] = [];
      headerRow.eachCell((cell) => headers.push(String(cell.value ?? "")));
      expect(headers).not.toContain("آخر سعر شراء");
      expect(headers.join(" ")).not.toContain("سعر البيع");
      expect(headers.join(" ")).not.toContain("الحد");
      expect(headers.join(" ")).not.toContain("الحالية");
    }

    // recomputed from DB (names present)
    const allText = wb.worksheets.flatMap((s) => {
      const out: string[] = [];
      s.eachRow((row) => row.eachCell((cell) => out.push(String(cell.value ?? ""))));
      return out;
    }).join(" | ");
    expect(allText).toContain("كابل");
    expect(allText).toContain("سماعة");
    db.close();
  });

  it("includes last purchase cost only when requested and uses server data for unknown ids", async () => {
    const db = freshDb();
    const supplier = seedSupplier(db, "مورد");
    const p1 = seedProduct(db, { name: "كابل", barcode: "111", min_qty: 5 });
    addMovement(db, p1, 0);
    seedPurchase(db, { supplierId: supplier, status: "posted", invoiceDate: "2026-01-01", items: [{ productId: p1, unitCost: 1500 }] });

    const buf = await buildShortagesExport(
      db,
      { items: [{ product_id: p1, qty_requested: 4 }], include_last_cost: true },
      new Date("2026-05-01T10:00:00Z"),
    );
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(buf as unknown as ArrayBuffer);
    const sheet = wb.worksheets[0]!;
    const headerRow = sheet.getRow(3);
    const headers: string[] = [];
    headerRow.eachCell((cell) => headers.push(String(cell.value ?? "")));
    expect(headers).toContain("آخر سعر شراء");
    // value should be 15.00 EGP (1500 piasters)
    let foundCost = false;
    sheet.eachRow((row) => row.eachCell((cell) => { if (cell.value === 15) foundCost = true; }));
    expect(foundCost).toBe(true);

    await expect(
      buildShortagesExport(db, { items: [{ product_id: 99999, qty_requested: 1 }], include_last_cost: false }),
    ).rejects.toMatchObject({ code: "PRODUCT_NOT_FOUND" });

    db.close();
  });
});

describe("shortages routes permissions", () => {
  it("registers permission and keeps it out of staff templates and OWNER_ONLY", () => {
    expect(PERMISSION_CATALOG).toContain("view.shortages");
    expect(PERMISSION_CATALOG).toContain("action.shortages.export");
    expect(DEFAULT_TEMPLATES.cashier).not.toContain("view.shortages");
    expect(DEFAULT_TEMPLATES.cashier).not.toContain("action.shortages.export");
    expect(DEFAULT_TEMPLATES.technician).not.toContain("view.shortages");
    expect(DEFAULT_TEMPLATES.technician).not.toContain("action.shortages.export");
  });

  it("owner 200; cashier/technician default 403; view-only and view+export grants", async () => {
    const db = freshDb();
    const app = await buildApp({ db });
    const setup = await app.inject({ method: "POST", url: "/api/v1/setup", payload: { password: "supersecret1" } });
    const { lan_access_key: lanKey } = setup.json<{ lan_access_key: string }>();
    const ownerToken = await loginOwner(app);
    db.prepare("UPDATE settings SET value='1' WHERE key='auth_enforced'").run();

    const p = seedProduct(db, { name: "صنف", min_qty: 2 });
    addMovement(db, p, 0);

    const listOwner = await app.inject({ method: "GET", url: "/api/v1/inventory/shortages?page=1&page_size=20", headers: { "x-owner-token": ownerToken } });
    expect(listOwner.statusCode).toBe(200);
    const exportOwner = await app.inject({
      method: "POST",
      url: "/api/v1/inventory/shortages/export",
      headers: { "x-owner-token": ownerToken },
      payload: { items: [{ product_id: p, qty_requested: 1 }], include_last_cost: false },
    });
    expect(exportOwner.statusCode).toBe(200);

    const cashier = await pairAndLoginCashier(app, ownerToken, lanKey);
    const tech = await pairAndLoginTechnician(app, ownerToken, lanKey);

    // default cashier/technician: 403 on both
    for (const actor of [cashier, tech]) {
      const list = await app.inject({ method: "GET", url: "/api/v1/inventory/shortages?page=1&page_size=20", headers: { "x-device-token": actor.deviceToken, "x-session-token": actor.sessionToken } });
      expect(list.statusCode).toBe(403);
      const exp = await app.inject({ method: "POST", url: "/api/v1/inventory/shortages/export", headers: { "x-device-token": actor.deviceToken, "x-session-token": actor.sessionToken }, payload: { items: [{ product_id: p, qty_requested: 1 }], include_last_cost: false } });
      expect(exp.statusCode).toBe(403);
    }

    // view only => list 200, export 403
    const grantView = await app.inject({ method: "PUT", url: `/api/v1/users/${cashier.userId}/permissions`, headers: { "x-owner-token": ownerToken }, payload: { permissions: ["view.shortages"] } });
    expect(grantView.statusCode).toBe(200);
    const listViewOnly = await app.inject({ method: "GET", url: "/api/v1/inventory/shortages?page=1&page_size=20", headers: { "x-device-token": cashier.deviceToken, "x-session-token": cashier.sessionToken } });
    expect(listViewOnly.statusCode).toBe(200);
    const exportViewOnly = await app.inject({ method: "POST", url: "/api/v1/inventory/shortages/export", headers: { "x-device-token": cashier.deviceToken, "x-session-token": cashier.sessionToken }, payload: { items: [{ product_id: p, qty_requested: 1 }], include_last_cost: false } });
    expect(exportViewOnly.statusCode).toBe(403);

    // both => 200
    const grantBoth = await app.inject({ method: "PUT", url: `/api/v1/users/${cashier.userId}/permissions`, headers: { "x-owner-token": ownerToken }, payload: { permissions: ["view.shortages", "action.shortages.export"] } });
    expect(grantBoth.statusCode).toBe(200);
    const exportBoth = await app.inject({ method: "POST", url: "/api/v1/inventory/shortages/export", headers: { "x-device-token": cashier.deviceToken, "x-session-token": cashier.sessionToken }, payload: { items: [{ product_id: p, qty_requested: 1 }], include_last_cost: false } });
    expect(exportBoth.statusCode).toBe(200);

    await app.close();
    db.close();
  });

  it("rejects include_last_cost without view.cost and validates qty_requested", async () => {
    const db = freshDb();
    const app = await buildApp({ db });
    const setup = await app.inject({ method: "POST", url: "/api/v1/setup", payload: { password: "supersecret1" } });
    const { lan_access_key: lanKey } = setup.json<{ lan_access_key: string }>();
    const ownerToken = await loginOwner(app);
    db.prepare("UPDATE settings SET value='1' WHERE key='auth_enforced'").run();
    const p = seedProduct(db, { name: "صنف", min_qty: 2 });
    addMovement(db, p, 0);

    const cashier = await pairAndLoginCashier(app, ownerToken, lanKey);
    // grant export permission but no view.cost
    const grant = await app.inject({
      method: "PUT",
      url: `/api/v1/users/${cashier.userId}/permissions`,
      headers: { "x-owner-token": ownerToken },
      payload: { permissions: ["action.shortages.export", "view.shortages"] },
    });
    expect(grant.statusCode).toBe(200);

    const denied = await app.inject({
      method: "POST",
      url: "/api/v1/inventory/shortages/export",
      headers: { "x-device-token": cashier.deviceToken, "x-session-token": cashier.sessionToken },
      payload: { items: [{ product_id: p, qty_requested: 1 }], include_last_cost: true },
    });
    expect(denied.statusCode).toBe(403);
    expect(denied.json<{ message_ar: string }>().message_ar).toContain("صلاحية");

    const badQty = await app.inject({
      method: "POST",
      url: "/api/v1/inventory/shortages/export",
      headers: { "x-owner-token": ownerToken },
      payload: { items: [{ product_id: p, qty_requested: 0 }], include_last_cost: false },
    });
    expect(badQty.statusCode).toBe(400);
    const badBody = badQty.json<{ code: string; fields?: Array<{ path: string }> }>();
    expect(badBody.code).toBe("VALIDATION");
    expect(badBody.fields?.some((f) => f.path.includes("qty_requested"))).toBe(true);

    const unknown = await app.inject({
      method: "POST",
      url: "/api/v1/inventory/shortages/export",
      headers: { "x-owner-token": ownerToken },
      payload: { items: [{ product_id: 999999, qty_requested: 1 }], include_last_cost: false },
    });
    expect(unknown.statusCode).toBe(404);
    expect(unknown.json<{ message_ar: string }>().message_ar).toBeTruthy();

    await app.close();
    db.close();
  });
});
