import { describe, expect, it } from "vitest";
import { OWNER_ONLY_SET, PERMISSION_CATALOG } from "@cashier/shared";
import { buildApp } from "../src/app.js";
import { OwnerSessions } from "../src/auth/ownerSession.js";
import { routeRegistry } from "../src/auth/routePermissions.js";
import * as authService from "../src/services/authService.js";
import { DevicesService } from "../src/services/devicesService.js";
import { UserSessions } from "../src/services/userSessionsService.js";
import { UsersService } from "../src/services/usersService.js";
import { replaceUserPermissions } from "../src/repositories/authRepository.js";
import { freshDb } from "../src/testUtils.js";

const PASSWORD = "superpass1";
const PIN = "1234";
const DATE = "2026-11-28";
type Headers = Record<string, string>;

/** Mirrors the server's central filter: these keys must never reach a staff response. */
const SENSITIVE =
  /(^|_)(cost|costs|profit|profits|margin|margins)(_|$)|\b(stock_value|stock_values|inventory_value|purchase_price|cost_of_goods|cost_of_sales)\b/;
const normalize = (key: string) =>
  key.replace(/([a-z0-9])([A-Z])/g, "$1_$2").toLowerCase();

function deepKeys(value: unknown): string[] {
  if (Array.isArray(value)) return value.flatMap(deepKeys);
  if (value && typeof value === "object")
    return Object.entries(value).flatMap(([key, nested]) => [key, ...deepKeys(nested)]);
  return [];
}

async function make() {
  const db = freshDb();
  const sessions = new OwnerSessions();
  const app = await buildApp({ db, sessions });
  const { lanKey } = await authService.setupOwner(db, PASSWORD);
  const users = new UsersService(db);
  const devices = new DevicesService(db);
  const staffSessions = new UserSessions(db);
  return { db, app, sessions, users, devices, staffSessions, lanKey };
}

async function staffFixture(
  f: Awaited<ReturnType<typeof make>>,
  permissions: string[],
  name: string,
  pin: string,
) {
  const user = await f.users.create({ name, role: "cashier", pin }, {});
  replaceUserPermissions(f.db, user.id, permissions);
  const code = f.devices.createPairingCode("repair_pc", {});
  const paired = f.devices.pair(
    { code: code.code, name: "الصيانة", lanKey: f.lanKey },
    true,
    {},
  );
  const session = f.staffSessions.create(user.id, paired.device_id);
  return {
    user,
    deviceId: paired.device_id,
    deviceToken: paired.token,
    headers: {
      "x-device-token": paired.token,
      "x-session-token": session.token,
    } satisfies Headers,
  };
}

function ownerHeaders(
  f: Awaited<ReturnType<typeof make>>,
  deviceId: number,
  deviceToken: string,
): Headers {
  return {
    "x-device-token": deviceToken,
    "x-owner-token": f.sessions.create().token,
    "x-session-token": f.staffSessions.create(null, deviceId).token,
  };
}

function addProduct(db: ReturnType<typeof freshDb>): number {
  const id = Number(
    db
      .prepare(
        "INSERT INTO products(name, type, cost_price, sale_price, qty) VALUES (?, 'accessory', ?, ?, ?)",
      )
      .run("شاحن", 700, 1000, 5).lastInsertRowid,
  );
  db.prepare(
    "INSERT INTO stock_movements(product_id, qty_change, reason, unit_cost) VALUES (?, ?, 'purchase', ?)",
  ).run(id, 5, 700);
  return id;
}

const enforce = (db: ReturnType<typeof freshDb>) =>
  db.prepare("UPDATE settings SET value='1' WHERE key='auth_enforced'").run();

describe("task 004 step 3 — central cost and profit redaction", () => {
  it("walks every live GET route and finds no cost/profit key for staff without view.cost", async () => {
    const f = await make();
    const staff = await staffFixture(
      f,
      PERMISSION_CATALOG.filter(
        (permission) => !OWNER_ONLY_SET.has(permission) && permission !== "view.cost",
      ),
      "كاشير بلا تكلفة",
      PIN,
    );
    addProduct(f.db);
    enforce(f.db);

    const routes = routeRegistry(f.app).filter((route) => route.method === "GET");
    expect(routes.length).toBeGreaterThan(40);
    for (const route of routes) {
      const url = route.url.replace(/:([^/]+)/g, "1");
      const response = await f.app.inject({ url, headers: staff.headers });
      if (!response.headers["content-type"]?.toString().includes("application/json"))
        continue;
      const leaks = deepKeys(response.json()).filter((key) =>
        SENSITIVE.test(normalize(key)),
      );
      expect(leaks, `GET ${route.url}`).toEqual([]);
    }

    await f.app.close();
    f.db.close();
  });

  it("keeps cost fields for an owner session and for a staff session elevated with the owner token", async () => {
    const f = await make();
    const staff = await staffFixture(f, ["tab.inventory.products"], "كاشير", PIN);
    addProduct(f.db);
    enforce(f.db);

    const asStaff = await f.app.inject({ url: "/api/v1/products", headers: staff.headers });
    expect(asStaff.statusCode).toBe(200);
    expect(deepKeys(asStaff.json()).some((key) => key === "cost_price")).toBe(false);

    const asOwner = await f.app.inject({
      url: "/api/v1/products",
      headers: ownerHeaders(f, staff.deviceId, staff.deviceToken),
    });
    expect(asOwner.statusCode, JSON.stringify(asOwner.json())).toBe(200);
    expect(deepKeys(asOwner.json())).toContain("cost_price");

    const elevated = await f.app.inject({
      url: "/api/v1/products",
      headers: { ...staff.headers, "x-owner-token": f.sessions.create().token },
    });
    expect(elevated.statusCode).toBe(200);
    expect(deepKeys(elevated.json())).toContain("cost_price");

    const withPermission = await staffFixture(
      f,
      ["tab.inventory.products", "view.cost"],
      "مصرح له بالتكلفة",
      "2345",
    );
    const allowed = await f.app.inject({
      url: "/api/v1/products",
      headers: withPermission.headers,
    });
    expect(allowed.statusCode).toBe(200);
    expect(deepKeys(allowed.json())).toContain("cost_price");

    await f.app.close();
    f.db.close();
  });

  it("changes nothing at all while auth_enforced = 0", async () => {
    const f = await make();
    const staff = await staffFixture(f, ["tab.inventory.products"], "كاشير", PIN);
    addProduct(f.db);

    const response = await f.app.inject({ url: "/api/v1/products", headers: staff.headers });
    expect(response.statusCode).toBe(200);
    expect(deepKeys(response.json())).toContain("cost_price");

    await f.app.close();
    f.db.close();
  });

  it("redacts nested sale item cost snapshots but keeps prices and totals", async () => {
    const f = await make();
    const staff = await staffFixture(
      f,
      ["page.sales", "action.sale.create"],
      "كاشير مبيعات",
      PIN,
    );
    const productId = addProduct(f.db);
    enforce(f.db);

    const sale = await f.app.inject({
      method: "POST",
      url: "/api/v1/sales",
      headers: staff.headers,
      payload: {
        request_id: "redaction-sale",
        kind: "products",
        invoice_date: DATE,
        items: [{ kind: "product", product_id: productId, qty: 1, unit_price: 1000 }],
      },
    });
    expect(sale.statusCode, JSON.stringify(sale.json())).toBe(201);
    const keys = deepKeys(sale.json());
    expect(keys.some((key) => SENSITIVE.test(normalize(key)))).toBe(false);
    expect(keys).toContain("unit_price");

    await f.app.close();
    f.db.close();
  });
});
