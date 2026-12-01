import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { buildApp } from "../src/app.js";
import { OwnerSessions } from "../src/auth/ownerSession.js";
import { replaceUserPermissions } from "../src/repositories/authRepository.js";
import * as authService from "../src/services/authService.js";
import { DevicesService } from "../src/services/devicesService.js";
import { UserSessions } from "../src/services/userSessionsService.js";
import { UsersService } from "../src/services/usersService.js";
import { freshDb } from "../src/testUtils.js";

const PASSWORD = "superpass1";
const PIN = "1234";
const DATE = "2026-11-30";
const DIR = fs.mkdtempSync(path.join(os.tmpdir(), "cashier-customers-routes-"));

async function make() {
  const db = freshDb();
  db.prepare("UPDATE settings SET value='1' WHERE key='auth_enforced'").run();
  const clock = () => 1_700_000_000_000;
  const sessions = new OwnerSessions(clock);
  const app = await buildApp({
    db,
    sessions,
    authClock: clock,
    dataDir: DIR,
    imageDir: DIR,
  });
  const { lanKey } = await authService.setupOwner(db, PASSWORD);
  const users = new UsersService(db, () => 1_700_000_000_000);
  const devices = new DevicesService(db, () => 1_700_000_000_000);
  const staff = new UserSessions(db, () => 1_700_000_000_000);
  const user = await users.create({ name: "كاشير", role: "cashier", pin: PIN }, {});
  replaceUserPermissions(db, user.id, []);
  const code = devices.createPairingCode("repair_pc", {});
  const paired = devices.pair(
    { code: code.code, name: "الصيانة", lanKey },
    true,
    {},
  );
  const session = staff.create(user.id, paired.device_id);
  return {
    db,
    app,
    user,
    ownerToken: sessions.create().token,
    staffHeaders: {
      "x-device-token": paired.token,
      "x-session-token": session.token,
    },
  };
}

function grant(
  f: Awaited<ReturnType<typeof make>>,
  permissions: string[],
): Record<string, string> {
  replaceUserPermissions(f.db, f.user.id, permissions);
  return f.staffHeaders;
}

function seedProduct(db: ReturnType<typeof freshDb>): number {
  const id = Number(
    db
      .prepare(
        "INSERT INTO products(name, type, cost_price, sale_price, qty) VALUES (?, 'accessory', 500, 1000, 5)",
      )
      .run("منتج تحصيل").lastInsertRowid,
  );
  db.prepare(
    "INSERT INTO stock_lots(product_id, purchase_item_id, received_at, qty_in, qty_remaining, unit_cost) VALUES (?, NULL, ?, 5, 5, 500)",
  ).run(id, DATE);
  db.prepare(
    "INSERT INTO stock_movements(product_id, qty_change, reason, unit_cost) VALUES (?, 5, 'purchase', 500)",
  ).run(id);
  return id;
}

describe("customer routes", () => {
  it("requires page.customers and action.customer.manage separately", async () => {
    const f = await make();
    const denied = await f.app.inject({
      method: "GET",
      url: "/api/v1/customers",
      headers: f.staffHeaders,
    });
    expect(denied.statusCode).toBe(403);
    const readerHeaders = grant(f, ["page.customers"]);
    const reading = await f.app.inject({
      method: "GET",
      url: "/api/v1/customers",
      headers: readerHeaders,
    });
    expect(reading.statusCode).toBe(200);
    const writing = await f.app.inject({
      method: "POST",
      url: "/api/v1/customers",
      payload: { name: "عميل", credit_limit: 10000 },
      headers: readerHeaders,
    });
    expect(writing.statusCode).toBe(403);
    const allowed = await f.app.inject({
      method: "POST",
      url: "/api/v1/customers",
      payload: { name: "عميل", credit_limit: 10000 },
      headers: grant(f, ["page.customers", "action.customer.manage"]),
    });
    expect(allowed.statusCode).toBe(201);
    await f.app.close();
    f.db.close();
  });

  it("keeps credit sales behind action.sale.credit and previews collections without writes", async () => {
    const f = await make();
    const product = seedProduct(f.db);
    const customer = await f.app.inject({
      method: "POST",
      url: "/api/v1/customers",
      payload: { name: "عميل آجل", credit_limit: 50000 },
      headers: { "x-owner-token": f.ownerToken },
    });
    expect(customer.statusCode).toBe(201);
    const customerId = (customer.json() as { id: number }).id;
    const sale = {
      kind: "products",
      customer_id: customerId,
      invoice_date: DATE,
      items: [{ kind: "product", product_id: product, qty: 1, unit_price: 1000 }],
      payments: [],
    };
    const denied = await f.app.inject({
      method: "POST",
      url: "/api/v1/sales",
      payload: sale,
      headers: grant(f, ["page.sales", "action.sale.create"]),
    });
    expect(denied.statusCode).toBe(403);
    const allowed = await f.app.inject({
      method: "POST",
      url: "/api/v1/sales",
      payload: sale,
      headers: grant(f, [
        "page.sales",
        "action.sale.create",
        "action.sale.credit",
      ]),
    });
    expect(allowed.statusCode).toBe(201);
    const preview = await f.app.inject({
      method: "POST",
      url: `/api/v1/customers/${customerId}/collections`,
      payload: { amount: 400, dry_run: true },
      headers: { "x-owner-token": f.ownerToken },
    });
    expect(preview.statusCode).toBe(200);
    expect(preview.json()).toMatchObject({ dry_run: true });

    const list = await f.app.inject({
      method: "GET",
      url: "/api/v1/customers?page=1&page_size=1",
      headers: { "x-owner-token": f.ownerToken },
    });
    expect(list.statusCode).toBe(200);
    expect(list.json()).toMatchObject({ page: 1, page_size: 1, total: 1 });
    expect((list.json() as { items: unknown[] }).items).toHaveLength(1);

    const debts = await f.app.inject({
      method: "GET",
      url: "/api/v1/customers/debts?page=1&page_size=1",
      headers: { "x-owner-token": f.ownerToken },
    });
    expect(debts.statusCode).toBe(200);
    expect(debts.json()).toMatchObject({ page: 1, page_size: 1, total: 1 });
    expect((debts.json() as { items: unknown[] }).items).toHaveLength(1);
    expect(
      (
        f.db
          .prepare(
            "SELECT COUNT(*) AS n FROM transactions WHERE ref_type = 'customer_payment'",
          )
          .get() as { n: number }
      ).n,
    ).toBe(0);
    await f.app.close();
    f.db.close();
  });
});
