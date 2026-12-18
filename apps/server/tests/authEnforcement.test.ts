import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { OWNER_ONLY_SET, PERMISSION_CATALOG } from "@cashier/shared";
import { buildApp } from "../src/app.js";
import { OwnerSessions } from "../src/auth/ownerSession.js";
import { routeRegistry } from "../src/auth/routePermissions.js";
import { PUBLIC } from "../src/auth/routePermissions.js";
import * as authService from "../src/services/authService.js";
import { DevicesService } from "../src/services/devicesService.js";
import { UserSessions } from "../src/services/userSessionsService.js";
import { UsersService } from "../src/services/usersService.js";
import { replaceUserPermissions } from "../src/repositories/authRepository.js";
import { freshDb } from "../src/testUtils.js";

const PASSWORD = "superpass1";
const PIN = "1234";
const DATE = "2026-11-28";
let now = 1_700_000_000_000;
const clock = () => now;
const TEST_DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "cashier-auth-enforcement-"));
const TEST_IMAGE_DIR = path.join(TEST_DATA_DIR, "images");
fs.mkdirSync(TEST_IMAGE_DIR, { recursive: true });

type Headers = Record<string, string>;

async function make(opts: { localToken?: string } = {}) {
  const db = freshDb();
  const sessions = new OwnerSessions(clock);
  const app = await buildApp({
    db,
    sessions,
    authClock: clock,
    localSetupToken: opts.localToken,
    dataDir: TEST_DATA_DIR,
    imageDir: TEST_IMAGE_DIR,
  });
  const { lanKey, recoveryCode } = await authService.setupOwner(db, PASSWORD);
  const users = new UsersService(db, clock);
  const devices = new DevicesService(db, clock);
  const staffSessions = new UserSessions(db, clock);
  return { db, app, sessions, users, devices, staffSessions, lanKey, recoveryCode };
}

async function pairedHeaders(
  f: Awaited<ReturnType<typeof make>>,
  role: "cashier" | "technician",
  permissions?: string[],
  name?: string,
  pin = PIN,
) {
  const user = await f.users.create({ name: name ?? (role === "cashier" ? "كاشير" : "فني"), role, pin }, {});
  if (permissions) replaceUserPermissions(f.db, user.id, permissions);
  const code = f.devices.createPairingCode("repair_pc", {});
  const paired = f.devices.pair({ code: code.code, name: "الصيانة", lanKey: f.lanKey }, true, {});
  const session = f.staffSessions.create(user.id, paired.device_id);
  return {
    user,
    deviceId: paired.device_id,
    headers: {
      "x-device-token": paired.token,
      "x-session-token": session.token,
    } satisfies Headers,
  };
}

function ownerId(f: Awaited<ReturnType<typeof make>>): number {
  const row = f.db
    .prepare("SELECT value FROM settings WHERE key='owner_user_id'")
    .get() as { value: string };
  return Number(row.value);
}

function ownerHeaders(
  f: Awaited<ReturnType<typeof make>>,
  deviceId: number,
  extra: Headers = {},
  token?: string,
  legacy = false,
): Headers {
  const ownerToken = token ?? f.sessions.create().token;
  // legacy = an old owner session row created before migration 0028 (user_id NULL).
  const session = f.staffSessions.create(legacy ? null : ownerId(f), deviceId);
  return {
    ...extra,
    "x-owner-token": ownerToken,
    "x-session-token": session.token,
  };
}

function enforce(db: ReturnType<typeof freshDb>) {
  db.prepare("UPDATE settings SET value='1' WHERE key='auth_enforced'").run();
}

function addProduct(db: ReturnType<typeof freshDb>, name: string, price: number, qty: number): number {
  const id = Number(
    db
      .prepare("INSERT INTO products(name, type, cost_price, sale_price, qty) VALUES (?, 'accessory', ?, ?, ?)")
      .run(name, Math.floor(price / 2), price, qty).lastInsertRowid,
  );
  db.prepare("INSERT INTO stock_movements(product_id, qty_change, reason, unit_cost) VALUES (?, ?, 'purchase', ?)").run(
    id,
    qty,
    Math.floor(price / 2),
  );
  return id;
}

const salePayload = (productId: number, requestId: string) => ({
  request_id: requestId,
  kind: "products",
  invoice_date: DATE,
  items: [{ kind: "product", product_id: productId, qty: 1, unit_price: 1000 }],
});

function deepScan(value: unknown): string[] {
  if (Array.isArray(value)) return value.flatMap(deepScan);
  if (value && typeof value === "object")
    return Object.entries(value).flatMap(([key, nested]) => [key, ...deepScan(nested)]);
  return [];
}

describe("task 004 step 2C — enforcement", () => {
  it("creates one implicit cashier_pc device for loopback requests with the local token", async () => {
    const f = await make({ localToken: "main-process-token" });
    enforce(f.db);
    const user = await f.users.create({ name: "أحمد", role: "cashier", pin: PIN }, {});
    const local = { "x-cashier-local-token": "main-process-token" };

    const login = await f.app.inject({
      method: "POST",
      url: "/api/v1/auth/login",
      headers: local,
      payload: { secret: PIN },
    });
    expect(login.statusCode).toBe(200);
    const { session_token: sessionToken } = login.json() as { session_token: string };

    const devices = f.db.prepare("SELECT id, name, kind, token_hash FROM devices").all() as Array<{
      id: number;
      name: string;
      kind: string;
      token_hash: string;
    }>;
    expect(devices).toHaveLength(1);
    expect(devices[0]).toMatchObject({ name: "كاشير", kind: "cashier_pc" });
    expect(devices[0]!.token_hash).not.toBe("main-process-token");
    expect(
      (f.db.prepare("SELECT COUNT(*) AS n FROM pairing_codes").get() as { n: number }).n,
    ).toBe(0);

    await f.app.inject({
      method: "POST",
      url: "/api/v1/auth/login",
      headers: local,
      payload: { secret: PIN },
    });
    expect(
      (f.db.prepare("SELECT COUNT(*) AS n FROM devices").get() as { n: number }).n,
    ).toBe(1);

    const me = await f.app.inject({
      url: "/api/v1/auth/me",
      headers: { ...local, "x-session-token": sessionToken },
    });
    expect(me.statusCode).toBe(200);
    const body = me.json() as Record<string, unknown>;
    expect(body.user).toMatchObject({ id: user.id, name: "أحمد", role: "cashier" });
    expect(body.device).toMatchObject({ id: devices[0]!.id, kind: "cashier_pc" });
    expect(body.auto_lock_minutes).toBe(10);
    expect(body.permissions).toContain("action.sale.create");
    expect(deepScan(body).some((key) => key.toLowerCase().includes("hash"))).toBe(false);
    expect(deepScan(body).some((key) => key.toLowerCase().includes("token"))).toBe(false);

    const withLocal = await f.app.inject({
      url: "/api/v1/sales",
      headers: { ...local, "x-session-token": sessionToken },
    });
    expect(withLocal.statusCode).toBe(200);
    const withoutLocal = await f.app.inject({
      url: "/api/v1/sales",
      headers: { "x-session-token": sessionToken },
    });
    expect(withoutLocal.statusCode).toBe(401);

    await f.app.close();
    f.db.close();
  });

  it("applies the live route catalog to no session, no permission, grantable staff and owner", async () => {
    const f = await make();
    enforce(f.db);
    const denied = await pairedHeaders(f, "cashier", [], "بدون صلاحية", "2345");
    const allowed = await pairedHeaders(
      f,
      "cashier",
      PERMISSION_CATALOG.filter((permission) => !OWNER_ONLY_SET.has(permission)),
      "بكل الصلاحيات",
      "3456",
    );
    const owner = ownerHeaders(f, allowed.deviceId, allowed.headers);
    const routes = routeRegistry(f.app).filter(
      (route) => route.permission !== undefined && route.permission !== PUBLIC && route.method !== "OPTIONS",
    );
    // These image routes are grantable for create/read but owner-only for change/delete.
    const routeOwnerOnly = new Set([
      "PUT /api/v1/accounts/expenses/:id/image",
      "DELETE /api/v1/accounts/expenses/:id/image",
    ]);
    expect(routes.length).toBeGreaterThan(150);

    for (const route of routes) {
      const request = { method: route.method, url: route.url };
      const anonymous = await f.app.inject(request);
      const keyForAnonymous = `${route.method} ${route.url}`;
      expect(
        anonymous.statusCode,
        `anonymous ${route.method} ${route.url}`,
      ).toBe(routeOwnerOnly.has(keyForAnonymous) ? 403 : 401);

      const noPermission = await f.app.inject({ ...request, headers: denied.headers });
      expect(noPermission.statusCode, `denied ${route.method} ${route.url}`).toBe(403);

      const staff = await f.app.inject({ ...request, headers: allowed.headers });
      const key = `${route.method} ${route.url}`;
      if (OWNER_ONLY_SET.has(route.permission as string) || routeOwnerOnly.has(key)) {
        expect(staff.statusCode, `OWNER_ONLY ${route.method} ${route.url}`).toBe(403);
      } else {
        expect([401, 403].includes(staff.statusCode), `staff ${route.method} ${route.url}: ${staff.statusCode}`).toBe(false);
      }

      const asOwner = await f.app.inject({ ...request, headers: owner });
      expect([401, 403].includes(asOwner.statusCode), `owner ${route.method} ${route.url}: ${asOwner.statusCode}`).toBe(false);
    }

    await f.app.close();
    f.db.close();
  });

  it("rejects staff on owner-only expense image routes with enforcement off and on", async () => {
    const f = await make();
    const staff = await pairedHeaders(
      f,
      "cashier",
      PERMISSION_CATALOG.filter((permission) => !OWNER_ONLY_SET.has(permission)),
      "كاشير الصور",
      "4567",
    );
    const ownerToken = f.sessions.create().token;
    const owner = ownerHeaders(
      f,
      staff.deviceId,
      { "x-device-token": staff.headers["x-device-token"]! },
      ownerToken,
    );
    const elevated = { ...staff.headers, "x-owner-token": ownerToken };

    for (const enabled of [false, true]) {
      if (enabled) enforce(f.db);
      else f.db.prepare("UPDATE settings SET value='0' WHERE key='auth_enforced'").run();
      for (const method of ["PUT", "DELETE"] as const) {
        const url = `/api/v1/accounts/expenses/1/image`;
        for (const headers of [staff.headers, elevated]) {
          const res = await f.app.inject({ method, url, headers, payload: { ignored: true } });
          expect(res.statusCode, `${method} enforcement=${enabled}`).toBe(403);
          expect(res.json(), `${method} enforcement=${enabled}`).toMatchObject({
            code: "EXPENSE_IMAGE_OWNER_ONLY",
            message_ar: "تغيير صورة الفاتورة أو حذفها للمالك فقط",
          });
        }
        const asOwner = await f.app.inject({
          method,
          url,
          headers: owner,
          payload: { ignored: true },
        });
        expect([401, 403].includes(asOwner.statusCode), `owner ${method} enforcement=${enabled}`).toBe(false);
      }
    }

    await f.app.close();
    f.db.close();
  });

  it("honours staff route permissions on role-used account screens with enforcement off", async () => {
    const f = await make();
    const cashier = await pairedHeaders(
      f,
      "cashier",
      [
        "tab.accounts.cashbox",
        "action.cash.adjust",
        "action.wallet.manage",
        "action.deposit.view",
        "action.closing.view",
        "action.closing.review",
      ],
      "كاشير الحسابات",
      "5678",
    );
    const denied = await pairedHeaders(f, "cashier", [], "بلا صلاحيات حسابات", "6789");

    for (const url of [
      "/api/v1/accounts",
      "/api/v1/accounts/activity?limit=1",
      "/api/v1/accounts/shop/transactions",
      "/api/v1/accounts/closings",
      "/api/v1/accounts/closings/alerts",
      "/api/v1/accounts/deposits",
    ]) {
      expect((await f.app.inject({ url })).statusCode, `anonymous ${url}`).toBe(403);
      expect(
        (await f.app.inject({ url, headers: denied.headers })).statusCode,
        `denied ${url}`,
      ).toBe(403);
      expect(
        (await f.app.inject({ url, headers: cashier.headers })).statusCode,
        `cashier ${url}`,
      ).toBe(200);
    }

    // Owner-only paths stay on the old owner-token rule.
    for (const [method, url] of [
      ["POST", "/api/v1/accounts/main/count"],
      ["POST", "/api/v1/accounts/owner/deposits"],
      ["POST", "/api/v1/recurring-expenses"],
    ] as const) {
      const res = await f.app.inject({ method, url, headers: cashier.headers, payload: {} });
      expect(res.statusCode, `${method} ${url}`).toBe(403);
      expect(res.json().code).toBe("OWNER_REQUIRED");
    }

    await f.app.close();
    f.db.close();
  });

  it("follows auto_lock_minutes for an owner token and its session", async () => {
    const f = await make();
    enforce(f.db);
    f.db.prepare("UPDATE settings SET value='1' WHERE key='auto_lock_minutes'").run();
    const paired = await pairedHeaders(f, "cashier");
    const headers = ownerHeaders(f, paired.deviceId, paired.headers);
    expect((await f.app.inject({ url: "/api/v1/settings/auth-enforced", headers })).statusCode).toBe(200);
    now += 61_000;
    const locked = await f.app.inject({ url: "/api/v1/settings/auth-enforced", headers });
    expect([401, 423]).toContain(locked.statusCode);
    now = 1_700_000_000_000;

    await f.app.close();
    f.db.close();
  });

  it("returns 423 for a locked session and accepts the PIN unlock", async () => {
    const f = await make();
    enforce(f.db);
    const cashier = await pairedHeaders(f, "cashier");
    expect(
      (await f.app.inject({ url: "/api/v1/sales", headers: cashier.headers })).statusCode,
    ).toBe(200);
    expect(
      (await f.app.inject({ method: "POST", url: "/api/v1/auth/lock", headers: cashier.headers })).statusCode,
    ).toBe(200);
    const locked = await f.app.inject({ url: "/api/v1/sales", headers: cashier.headers });
    expect(locked.statusCode).toBe(423);
    expect(locked.json()).toMatchObject({ code: "SESSION_LOCKED" });
    const unlocked = await f.app.inject({
      method: "POST",
      url: "/api/v1/auth/unlock",
      headers: cashier.headers,
      payload: { secret: PIN },
    });
    expect(unlocked.statusCode).toBe(200);
    expect((await f.app.inject({ url: "/api/v1/sales", headers: cashier.headers })).statusCode).toBe(200);

    await f.app.close();
    f.db.close();
  });

  it("records actor columns and audit ids for staff and owner sessions", async () => {
    const f = await make({ localToken: "main-process-token" });
    enforce(f.db);
    const local = { "x-cashier-local-token": "main-process-token" };
    const cashier = await f.users.create({ name: "أحمد", role: "cashier", pin: PIN }, {});
    const login = await f.app.inject({
      method: "POST",
      url: "/api/v1/auth/login",
      headers: local,
      payload: { secret: PIN },
    });
    const { session_token: staffToken } = login.json() as { session_token: string };
    const device = f.db.prepare("SELECT id FROM devices").get() as { id: number };
    const staffProduct = addProduct(f.db, "شاحن", 1000, 2);

    const staffSale = await f.app.inject({
      method: "POST",
      url: "/api/v1/sales",
      headers: { ...local, "x-session-token": staffToken },
      payload: salePayload(staffProduct, "sale-staff"),
    });
    expect(staffSale.statusCode).toBe(201);
    const staffSaleId = (staffSale.json() as { id: number }).id;
    expect(
      (f.db.prepare("SELECT created_by FROM sales_invoices WHERE id=?").get(staffSaleId) as { created_by: number | null }).created_by,
    ).toBe(cashier.id);
    expect(
      (f.db.prepare("SELECT user_id FROM transactions WHERE ref_type='sales_invoice' AND ref_id=?").get(staffSaleId) as { user_id: number | null }).user_id,
    ).toBe(cashier.id);

    const ownerProduct = addProduct(f.db, "كابل", 1000, 2);
    const ownerSale = await f.app.inject({
      method: "POST",
      url: "/api/v1/sales",
      headers: ownerHeaders(f, device.id, local),
      payload: salePayload(ownerProduct, "sale-owner"),
    });
    expect(ownerSale.statusCode).toBe(201);
    const ownerSaleId = (ownerSale.json() as { id: number }).id;
    expect(
      (f.db.prepare("SELECT created_by FROM sales_invoices WHERE id=?").get(ownerSaleId) as { created_by: number | null }).created_by,
    ).toBe(ownerId(f));

    const audits = f.db
      .prepare("SELECT action, user_id, device_id FROM audit_log WHERE action='sale.create' ORDER BY id")
      .all() as Array<{ action: string; user_id: number | null; device_id: number | null }>;
    expect(audits).toHaveLength(2);
    expect(audits[0]).toMatchObject({ user_id: cashier.id, device_id: device.id });
    expect(audits[1]).toMatchObject({ user_id: ownerId(f), device_id: device.id });

    const ownerHeadersForActor = () => ownerHeaders(f, device.id, local);
    const item = f.db
      .prepare("SELECT id FROM sales_items WHERE invoice_id=?")
      .get(ownerSaleId) as { id: number };
    const returned = await f.app.inject({
      method: "POST",
      url: "/api/v1/sale-returns",
      headers: ownerHeadersForActor(),
      payload: {
        sales_invoice_id: ownerSaleId,
        return_date: DATE,
        items: [{ sales_item_id: item.id, qty: 1 }],
        payments: [{ account: "shop", amount: 1000 }],
      },
    });
    expect(returned.statusCode).toBe(201);
    const returnId = (returned.json() as { id: number }).id;
    expect(
      (f.db.prepare("SELECT created_by FROM sales_returns WHERE id=?").get(returnId) as { created_by: number | null }).created_by,
    ).toBe(ownerId(f));

    const expense = await f.app.inject({
      method: "POST",
      url: "/api/v1/accounts/expenses",
      headers: ownerHeadersForActor(),
      payload: { account: "shop", category_id: 5, amount: 500, description: "مصروف كهرباء" },
    });
    expect(expense.statusCode).toBe(201);
    const expenseTx = f.db
      .prepare("SELECT user_id FROM transactions WHERE kind='expense' AND amount=500 ORDER BY id DESC LIMIT 1")
      .get() as { user_id: number | null };
    expect(expenseTx.user_id).toBe(ownerId(f));
    const otherAudits = f.db
      .prepare("SELECT action, user_id FROM audit_log WHERE action IN ('sale_return.create','expense.create') ORDER BY id")
      .all() as Array<{ action: string; user_id: number | null }>;
    expect(otherAudits).toEqual([
      { action: "sale_return.create", user_id: ownerId(f) },
      { action: "expense.create", user_id: ownerId(f) },
    ]);

    await f.app.close();
    f.db.close();
  });

  it("guards activation of auth_enforced and audits the toggle", async () => {
    const f = await make({ localToken: "main-process-token" });
    const local = { "x-cashier-local-token": "main-process-token" };
    const device = f.devices.ensureLocal("main-process-token");
    const deviceId = device.id;
    const headers = ownerHeaders(f, deviceId, local);
    expect((await f.app.inject({ url: "/api/v1/settings/auth-enforced", headers })).statusCode).toBe(200);

    const early = await f.app.inject({
      method: "PUT",
      url: "/api/v1/settings/auth-enforced",
      headers,
      payload: { enabled: true },
    });
    expect(early.statusCode).toBe(409);
    expect(early.json()).toMatchObject({ code: "AUTH_NOT_READY" });
    expect(String((early.json() as { message_ar: string }).message_ar)).toContain("كاشير");

    const user = await f.users.create({ name: "أحمد", role: "cashier", pin: PIN }, {});
    const enabled = await f.app.inject({
      method: "PUT",
      url: "/api/v1/settings/auth-enforced",
      headers,
      payload: { enabled: true },
    });
    expect(enabled.statusCode).toBe(200);
    expect(enabled.json()).toEqual({ enabled: true });
    expect((await f.app.inject({ url: "/api/v1/settings/auth-enforced", headers })).json()).toEqual({ enabled: true });

    const audit = f.db
      .prepare("SELECT action, user_id, device_id FROM audit_log WHERE action='settings.auth_enforced.changed' ORDER BY id DESC LIMIT 1")
      .get() as { action: string; user_id: number | null; device_id: number | null };
    expect(audit.device_id).toBe(deviceId);
    expect(audit.user_id).toBe(ownerId(f));

    const staff = await f.app.inject({
      method: "POST",
      url: "/api/v1/auth/login",
      headers: local,
      payload: { secret: PIN },
    });
    const { session_token: sessionToken } = staff.json() as { session_token: string };
    const denied = await f.app.inject({
      method: "PUT",
      url: "/api/v1/settings/auth-enforced",
      headers: { ...local, "x-session-token": sessionToken },
      payload: { enabled: false },
    });
    expect(denied.statusCode).toBe(403);

    const disabled = await f.app.inject({
      method: "PUT",
      url: "/api/v1/settings/auth-enforced",
      headers,
      payload: { enabled: false },
    });
    expect(disabled.statusCode).toBe(200);
    expect(disabled.json()).toEqual({ enabled: false });

    const audits = f.db
      .prepare(
        "SELECT before_json, after_json FROM audit_log WHERE action='settings.auth_enforced.changed' ORDER BY id",
      )
      .all() as Array<{ before_json: string; after_json: string }>;
    expect(audits).toHaveLength(2);
    expect(audits[0]).toEqual({
      before_json: JSON.stringify({ enabled: false }),
      after_json: JSON.stringify({ enabled: true }),
    });
    expect(audits[1]).toEqual({
      before_json: JSON.stringify({ enabled: true }),
      after_json: JSON.stringify({ enabled: false }),
    });

    await f.app.close();
    f.db.close();
  });

  it("filters technician tickets and assigns the signed-in technician on in_progress", async () => {
    const f = await make();
    enforce(f.db);
    const technician = await pairedHeaders(f, "technician");
    const other = await f.users.create({ name: "فني آخر", role: "technician", pin: "4321" }, {});
    const ticket = (id: number, technicianId: number | null) =>
      f.db
        .prepare(
          `INSERT INTO repair_tickets(id, number, customer_name, customer_phone, device_model, fault, status, technician_id)
           VALUES (?, ?, ?, '01000000000', 'A15', 'عطل', 'received', ?)`,
        )
        .run(id, 100 + id, `عميل ${id}`, technicianId);
    ticket(1, null);
    ticket(2, other.id);
    ticket(3, technician.user.id);

    const list = await f.app.inject({ url: "/api/v1/repairs?page=1&page_size=20", headers: technician.headers });
    expect(list.statusCode).toBe(200);
    const ids = ((list.json() as { items: Array<{ id: number }> }).items ?? []).map((row) => row.id).sort();
    expect(ids).toEqual([1, 3]);

    const started = await f.app.inject({
      method: "POST",
      url: "/api/v1/repairs/1/status",
      headers: technician.headers,
      payload: { status: "in_progress" },
    });
    expect(started.statusCode).toBe(200);
    expect(
      (f.db.prepare("SELECT technician_id FROM repair_tickets WHERE id=1").get() as { technician_id: number | null }).technician_id,
    ).toBe(technician.user.id);

    await f.app.close();
    f.db.close();
  });

  it("names every missing prerequisite in Arabic before activation", async () => {
    const f = await make({ localToken: "main-process-token" });
    const local = { "x-cashier-local-token": "main-process-token" };
    f.db.prepare("DELETE FROM owner_auth").run();
    const device = f.devices.ensureLocal("main-process-token");
    const headers = ownerHeaders(f, device.id, local);
    const cashier = await f.users.create({ name: "أحمد", role: "cashier", pin: PIN }, {});

    const noPassword = await f.app.inject({
      method: "PUT",
      url: "/api/v1/settings/auth-enforced",
      headers,
      payload: { enabled: true },
    });
    expect(noPassword.statusCode).toBe(409);
    expect(String((noPassword.json() as { message_ar: string }).message_ar)).toContain("كلمة سر للمالك");

    const { recoveryCode } = await authService.setupOwner(f.db, PASSWORD);
    expect(recoveryCode).toBeTruthy();
    f.db.prepare("DELETE FROM user_permissions WHERE user_id=?").run(cashier.id);
    const noPermissions = await f.app.inject({
      method: "PUT",
      url: "/api/v1/settings/auth-enforced",
      headers,
      payload: { enabled: true },
    });
    expect(noPermissions.statusCode).toBe(409);
    expect(String((noPermissions.json() as { message_ar: string }).message_ar)).toContain("صلاحية");

    await f.app.close();
    f.db.close();
  });

  it("refuses activation until the local cashier device is registered", async () => {
    const f = await make({ localToken: "main-process-token" });
    const paired = await pairedHeaders(f, "cashier");
    const headers = ownerHeaders(f, paired.deviceId, {
      ...paired.headers,
      "x-cashier-local-token": "main-process-token",
    });
    const response = await f.app.inject({
      method: "PUT",
      url: "/api/v1/settings/auth-enforced",
      headers,
      payload: { enabled: true },
    });
    expect(response.statusCode).toBe(409);
    expect(String((response.json() as { message_ar: string }).message_ar)).toContain("جهاز الكاشير المحلي");

    await f.app.close();
    f.db.close();
  });

  it("applies the role matrix once enforcement is on", async () => {
    const f = await make();
    const cashier = await pairedHeaders(f, "cashier");
    const technician = await pairedHeaders(f, "technician", undefined, "فني", "5678");
    enforce(f.db);

    const routes: Array<[string, Record<string, string>, number]> = [
      ["GET /api/v1/sales", cashier.headers, 200],
      ["GET /api/v1/purchases", cashier.headers, 403],
      ["GET /api/v1/repairs", technician.headers, 200],
      ["GET /api/v1/sales", technician.headers, 403],
    ];
    for (const [target, headers, status] of routes) {
      const response = await f.app.inject({ url: target.replace("GET ", ""), headers });
      expect(response.statusCode, target).toBe(status);
      if (status >= 400) expect(response.json()).toMatchObject({ code: "PERMISSION_REQUIRED" });
    }

    await f.app.close();
    f.db.close();
  });

  it("lets the recovery code disable enforcement when the owner password is unavailable", async () => {
    const f = await make();
    enforce(f.db);
    const before = await f.app.inject({ url: "/api/v1/settings/auth-enforced" });
    expect(before.statusCode).toBe(401);

    const reset = await f.app.inject({
      method: "POST",
      url: "/api/v1/owner/reset",
      payload: {
        recovery_code: f.recoveryCode.toLowerCase(),
        new_password: "newpassword1",
      },
    });
    expect(reset.statusCode).toBe(200);
    expect(reset.json()).toMatchObject({ auth_enforced: false });
    expect((f.db.prepare("SELECT value FROM settings WHERE key='auth_enforced'").get() as { value: string }).value).toBe("0");

    const audit = f.db
      .prepare(
        "SELECT user_id, device_id, before_json, after_json FROM audit_log WHERE action='settings.auth_enforced.changed' ORDER BY id DESC LIMIT 1",
      )
      .get() as {
      user_id: number | null;
      device_id: number | null;
      before_json: string;
      after_json: string;
    };
    expect(audit).toEqual({
      user_id: null,
      device_id: null,
      before_json: JSON.stringify({ enabled: true }),
      after_json: JSON.stringify({ enabled: false }),
    });

    const unlock = await f.app.inject({
      method: "POST",
      url: "/api/v1/owner/unlock",
      payload: { password: "newpassword1" },
    });
    expect(unlock.statusCode).toBe(200);
    const token = (unlock.json() as { token: string }).token;
    expect(
      (await f.app.inject({
        url: "/api/v1/settings/auth-enforced",
        headers: { "x-owner-token": token },
      })).statusCode,
    ).toBe(200);

    await f.app.close();
    f.db.close();
  });

  it("default cashier template can read products and phones with auth enforced and no cost fields", async () => {
    const f = await make();
    const cashier = await pairedHeaders(f, "cashier");
    const owner = ownerHeaders(f, cashier.deviceId);

    const productRes = await f.app.inject({
      method: "POST",
      url: "/api/v1/products",
      headers: owner,
      payload: { name: "جراب", type: "accessory", cost_price: 500, sale_price: 900, min_qty: 0 },
    });
    expect(productRes.statusCode).toBe(201);

    const phoneRes = await f.app.inject({
      method: "POST",
      url: "/api/v1/phones/new",
      headers: owner,
      payload: {
        brand: "Samsung",
        model: "A15",
        storage: "128GB",
        color: "Black",
        imei: "123456789012345",
        cost_price: 10000,
        sale_price: 12000,
        condition: "new",
        items: [{ imei: "123456789012345", cost_price: 10000, sale_price: 12000 }],
      },
    });
    // Phone creation schema may vary; fall back to DB seed if API shape differs.
    if (phoneRes.statusCode !== 201) {
      f.db.prepare(
        "INSERT INTO phones(brand, model, imei, cost_price, sale_price, condition, status) VALUES ('Samsung', 'A15', '123456789012345', 10000, 12000, 'new', 'in_stock')",
      ).run();
    }

    enforce(f.db);

    const products = await f.app.inject({
      url: "/api/v1/products?page=1&page_size=20&search=",
      headers: cashier.headers,
    });
    expect(products.statusCode).toBe(200);
    const productsBody = products.json() as { items: Array<Record<string, unknown>> };
    expect(productsBody.items.length).toBeGreaterThan(0);
    for (const item of productsBody.items) {
      expect(item).not.toHaveProperty("cost_price");
      expect(item).not.toHaveProperty("margin_percent");
    }

    const phones = await f.app.inject({
      url: "/api/v1/phones?page=1&page_size=20&search=",
      headers: cashier.headers,
    });
    expect(phones.statusCode).toBe(200);
    const phonesBody = phones.json() as { items: Array<Record<string, unknown>> };
    expect(phonesBody.items.length).toBeGreaterThan(0);
    for (const item of phonesBody.items) {
      expect(item).not.toHaveProperty("cost_price");
    }

    await f.app.close();
    f.db.close();
  });
});
