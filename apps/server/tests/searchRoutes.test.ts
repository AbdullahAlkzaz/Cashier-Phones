import { afterEach, describe, expect, it } from "vitest";
import { buildApp } from "../src/app.js";
import { OwnerSessions } from "../src/auth/ownerSession.js";
import { replaceUserPermissions } from "../src/repositories/authRepository.js";
import { DEFAULT_TEMPLATES } from "@cashier/shared";
import * as authService from "../src/services/authService.js";
import { DevicesService } from "../src/services/devicesService.js";
import { UserSessions } from "../src/services/userSessionsService.js";
import { UsersService } from "../src/services/usersService.js";
import { freshDb } from "../src/testUtils.js";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const DIR = fs.mkdtempSync(path.join(os.tmpdir(), "cashier-search-routes-"));
const PASSWORD = "superpass1";
const PIN = "1234";

async function make(role: "cashier" | "technician") {
  const db = freshDb();
  db.prepare("UPDATE settings SET value='1' WHERE key='auth_enforced'").run();
  const clock = () => 1_700_000_000_000;
  const sessions = new OwnerSessions(clock);
  const app = await buildApp({ db, sessions, authClock: clock, dataDir: DIR, imageDir: DIR });
  const { lanKey } = await authService.setupOwner(db, PASSWORD);
  const users = new UsersService(db, clock);
  const devices = new DevicesService(db, clock);
  const staff = new UserSessions(db, clock);
  const user = await users.create({ name: role, role, pin: PIN }, {});
  if (role === "cashier") {
    replaceUserPermissions(db, user.id, [...DEFAULT_TEMPLATES.cashier, "page.customers"]);
  }
  const code = devices.createPairingCode("repair_pc", {});
  const paired = devices.pair({ code: code.code, name: "الصيانة", lanKey }, true, {});
  const session = staff.create(user.id, paired.device_id);

  db.prepare("INSERT INTO products(name, type, cost_price, sale_price, qty, is_active) VALUES ('منتج بحث', 'accessory', 100, 200, 5, 1)").run();
  db.prepare("INSERT INTO products(name, type, cost_price, sale_price, qty, is_active) VALUES ('أداة', 'accessory', 100, 200, 5, 1)").run();
  db.prepare("INSERT INTO customers(name, phone, is_active) VALUES ('عميل هاتف', '0101234567', 1)").run();
  db.prepare("INSERT INTO phones(brand, model, imei, condition, cost_price, sale_price, status) VALUES ('بحث', 'هاتف', '123456789012345', 'new', 100, 200, 'in_stock')").run();
  for (let i = 0; i < 6; i += 1) {
    db.prepare("INSERT INTO phones(brand, model, imei, condition, cost_price, sale_price, status) VALUES ('شاحن', 'هاتف', ?, 'new', 100, 200, 'sold')").run(`11111111111111${i}`);
  }
  db.prepare("INSERT INTO phones(brand, model, imei, condition, cost_price, sale_price, status) VALUES ('شاحن', 'هاتف', '222222222222222', 'new', 100, 200, 'in_stock')").run();
  db.prepare("INSERT INTO customers(name, phone, is_active) VALUES ('عميل بحث', '0100000000', 1)").run();
  db.prepare("INSERT INTO suppliers(name, phone, is_active) VALUES ('مورد بحث', '0110000000', 1)").run();
  db.prepare("INSERT INTO sales_invoices(number, kind, invoice_date, subtotal, total, status) VALUES (999, 'products', '2026-11-30', 100, 100, 'posted')").run();
  db.prepare("INSERT INTO repair_tickets(number, customer_name, customer_phone, device_model, fault, status) VALUES (777, 'عميل', '010', 'جهاز', 'عطل', 'received')").run();

  return {
    db,
    app,
    headers: {
      "x-device-token": paired.token,
      "x-session-token": session.token,
    },
  };
}

describe("search route permissions", () => {
  it("technician cannot see customers, suppliers or sales even with explicit types", async () => {
    const f = await make("technician");
    for (const types of ["customer", "supplier", "sale"]) {
      const res = await f.app.inject({
        method: "GET",
        url: `/api/v1/search?q=بحث&types=${types}&limit=5`,
        headers: f.headers,
      });
      expect(res.statusCode).toBe(200);
      const body = res.json() as { groups: Record<string, unknown[]> };
      expect(body.groups[types === "sale" ? "sale" : types === "customer" ? "customer" : "supplier"]).toEqual([]);
    }
    const repair = await f.app.inject({
      method: "GET",
      url: "/api/v1/search?q=777&types=repair&limit=5",
      headers: f.headers,
    });
    expect(repair.statusCode).toBe(200);
    expect((repair.json() as { groups: { repair: unknown[] } }).groups.repair.length).toBeGreaterThan(0);
    await f.app.close();
    f.db.close();
  });

  it("cashier cannot see suppliers even with explicit types", async () => {
    const f = await make("cashier");
    const supplier = await f.app.inject({
      method: "GET",
      url: "/api/v1/search?q=بحث&types=supplier&limit=5",
      headers: f.headers,
    });
    expect(supplier.statusCode).toBe(200);
    expect((supplier.json() as { groups: { supplier: unknown[] } }).groups.supplier).toEqual([]);
    const customer = await f.app.inject({
      method: "GET",
      url: "/api/v1/search?q=بحث&types=customer&limit=5",
      headers: f.headers,
    });
    expect(customer.statusCode).toBe(200);
    expect((customer.json() as { groups: { customer: unknown[] } }).groups.customer.length).toBeGreaterThan(0);
    await f.app.close();
    f.db.close();
  });
});

describe("search sellable filter", () => {
  it("returns only in-stock phones when sellable=1", async () => {
    const f = await make("cashier");
    const all = await f.app.inject({
      method: "GET",
      url: "/api/v1/search?q=شاحن&types=phone&limit=20",
      headers: f.headers,
    });
    expect(all.statusCode).toBe(200);
    expect((all.json() as { items: unknown[] }).items.length).toBe(7);

    const sellable = await f.app.inject({
      method: "GET",
      url: "/api/v1/search?q=شاحن&types=phone&limit=20&sellable=1",
      headers: f.headers,
    });
    expect(sellable.statusCode).toBe(200);
    const items = (sellable.json() as { items: Array<{ data: { status: string } }> }).items;
    expect(items).toHaveLength(1);
    expect(items[0]!.data.status).toBe("in_stock");
    await f.app.close();
    f.db.close();
  });
});

describe("search normalization end-to-end", () => {
  it("returns the same product for hamza variants", async () => {
    const f = await make("cashier");
    const variants = ["أداة", "اداه", "أداه"];
    const ids = await Promise.all(
      variants.map(async (q) => {
        const res = await f.app.inject({
          method: "GET",
          url: `/api/v1/search?q=${encodeURIComponent(q)}&types=product&limit=5`,
          headers: f.headers,
        });
        expect(res.statusCode).toBe(200);
        return (res.json() as { items: Array<{ id: number }> }).items.map((x) => x.id);
      }),
    );
    expect(ids[0]).toEqual(ids[1]);
    expect(ids[1]).toEqual(ids[2]);
    expect(ids[0]!.length).toBeGreaterThan(0);
    await f.app.close();
    f.db.close();
  });

  it("treats Arabic-Indic digits like Western digits in phone search", async () => {
    const f = await make("cashier");
    const western = await f.app.inject({
      method: "GET",
      url: `/api/v1/search?q=${encodeURIComponent("010")}&types=customer&limit=5`,
      headers: f.headers,
    });
    const arabicIndic = await f.app.inject({
      method: "GET",
      url: `/api/v1/search?q=${encodeURIComponent("٠١٠")}&types=customer&limit=5`,
      headers: f.headers,
    });
    expect(western.statusCode).toBe(200);
    expect(arabicIndic.statusCode).toBe(200);
    const westernIds = (western.json() as { items: Array<{ id: number }> }).items.map((x) => x.id);
    const arabicIds = (arabicIndic.json() as { items: Array<{ id: number }> }).items.map((x) => x.id);
    expect(arabicIds).toEqual(westernIds);
    expect(westernIds.length).toBeGreaterThan(0);
    await f.app.close();
    f.db.close();
  });
});

describe("search sellable filter", () => {
  it("returns only in-stock phones when sellable=1", async () => {
    const f = await make("cashier");
    const all = await f.app.inject({
      method: "GET",
      url: "/api/v1/search?q=شاحن&types=phone&limit=20",
      headers: f.headers,
    });
    expect(all.statusCode).toBe(200);
    expect((all.json() as { items: unknown[] }).items.length).toBe(7);

    const sellable = await f.app.inject({
      method: "GET",
      url: "/api/v1/search?q=شاحن&types=phone&limit=20&sellable=1",
      headers: f.headers,
    });
    expect(sellable.statusCode).toBe(200);
    const items = (sellable.json() as { items: Array<{ data: { status: string } }> }).items;
    expect(items).toHaveLength(1);
    expect(items[0]!.data.status).toBe("in_stock");
    await f.app.close();
    f.db.close();
  });
});
