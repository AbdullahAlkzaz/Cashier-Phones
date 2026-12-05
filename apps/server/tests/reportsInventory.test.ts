import { describe, expect, it } from "vitest";
import type { Db } from "../src/db/index.js";
import { buildApp } from "../src/app.js";
import { OwnerSessions } from "../src/auth/ownerSession.js";
import * as authService from "../src/services/authService.js";
import { DevicesService } from "../src/services/devicesService.js";
import { UserSessions } from "../src/services/userSessionsService.js";
import { UsersService } from "../src/services/usersService.js";
import { replaceUserPermissions } from "../src/repositories/authRepository.js";
import { getInventoryReport } from "../src/services/reportsService.js";
import { freshDb } from "../src/testUtils.js";

const PASSWORD = "superpass1";
const PIN = "1234";
let now = Date.parse("2026-12-05T10:00:00Z");
const clock = () => now;

function addProduct(
  db: Db,
  input: { name: string; cost_price: number; min_qty?: number; is_active?: number },
): number {
  return Number(
    db
      .prepare(
        "INSERT INTO products(name, type, sale_price, cost_price, min_qty, is_active) VALUES (?, 'accessory', 1000, ?, ?, ?)",
      )
      .run(input.name, input.cost_price, input.min_qty ?? 0, input.is_active ?? 1)
      .lastInsertRowid,
  );
}

function addMovement(db: Db, productId: number, qtyChange: number): void {
  db.prepare(
    "INSERT INTO stock_movements(product_id, qty_change, reason) VALUES (?, ?, 'adjustment')",
  ).run(productId, qtyChange);
}

function addLot(
  db: Db,
  input: { productId: number; qtyRemaining: number; unitCost: number; receivedAt?: string },
): void {
  db.prepare(
    `INSERT INTO stock_lots(product_id, received_at, qty_in, qty_remaining, unit_cost)
     VALUES (?, ?, ?, ?, ?)`,
  ).run(
    input.productId,
    input.receivedAt ?? "2026-12-01T10:00:00Z",
    input.qtyRemaining,
    input.qtyRemaining,
    input.unitCost,
  );
}

function addPhone(db: Db, input: { costPrice: number; status: string }): void {
  db.prepare(
    `INSERT INTO phones(brand, model, imei, condition, cost_price, status)
     VALUES ('Brand', 'Model', ?, 'new', ?, ?)`,
  ).run(`imei-${Math.random()}`, input.costPrice, input.status);
}

async function make() {
  const db = freshDb();
  const sessions = new OwnerSessions(clock);
  const app = await buildApp({ db, sessions, authClock: clock });
  const { lanKey } = await authService.setupOwner(db, PASSWORD);
  const users = new UsersService(db, clock);
  const devices = new DevicesService(db, clock);
  const staffSessions = new UserSessions(db, clock);
  return { db, app, sessions, users, devices, staffSessions, lanKey };
}

describe("inventory report", () => {
  it("two lots = 6000 and unlotted stock uses products.cost_price (same as consumeFifo)", () => {
    const db = freshDb();
    // Two lots: 2*1000 + 4*1000 = 6000, balance matches lots (no unlotted).
    const lotProduct = addProduct(db, { name: "غطاء", cost_price: 500 });
    addMovement(db, lotProduct, 6);
    addLot(db, { productId: lotProduct, qtyRemaining: 2, unitCost: 1000, receivedAt: "2026-12-01T10:00:00Z" });
    addLot(db, { productId: lotProduct, qtyRemaining: 4, unitCost: 1000, receivedAt: "2026-12-02T10:00:00Z" });

    // Stock without lot: balance 3, no lots => 3 * cost_price(700) = 2100.
    const unlotted = addProduct(db, { name: "سماعة", cost_price: 700 });
    addMovement(db, unlotted, 3);

    // Inactive product with balance still enters value.
    const inactive = addProduct(db, { name: "قديم", cost_price: 200, is_active: 0 });
    addMovement(db, inactive, 5);

    // Phone in stock counts in phones cost/count; sold phone does not.
    addPhone(db, { costPrice: 9000, status: "in_stock" });
    addPhone(db, { costPrice: 8000, status: "sold" });

    const report = getInventoryReport(db, 1, 20);

    expect(report.summary.products_lot_cost).toBe(6000);
    expect(report.summary.products_unlotted_cost).toBe(2100 + 1000); // unlotted(3*700) + inactive(5*200)
    expect(report.summary.phones_cost).toBe(9000);
    expect(report.summary.total_cost).toBe(6000 + 2100 + 1000 + 9000);
    expect(report.summary.available_phones).toBe(1);
    expect(report.summary.active_products).toBe(2); // lotProduct + unlotted (inactive not counted)
    db.close();
  });

  it("returns last completed stocktake summary", () => {
    const db = freshDb();
    const p = addProduct(db, { name: "صنف", cost_price: 100 });
    addMovement(db, p, 1);

    // older completed
    db.prepare(
      "INSERT INTO stock_counts(id, count_date, status, created_at, completed_at, shortage_cost, surplus_cost) VALUES (1, '2026-11-01', 'completed', '2026-11-01T10:00:00Z', '2026-11-01T10:00:00Z', 10, 20)",
    ).run();
    // latest completed
    db.prepare(
      "INSERT INTO stock_counts(id, count_date, status, created_at, completed_at, shortage_cost, surplus_cost) VALUES (2, '2026-12-01', 'completed', '2026-12-01T10:00:00Z', '2026-12-01T11:00:00Z', 300, 100)",
    ).run();
    // open (must be ignored)
    db.prepare(
      "INSERT INTO stock_counts(id, count_date, status, created_at, shortage_cost, surplus_cost) VALUES (3, '2026-12-02', 'open', '2026-12-02T10:00:00Z', 999, 999)",
    ).run();

    // two missing phones in latest count, one in older
    const phoneId = Number(
      db.prepare(
        "INSERT INTO phones(brand, model, imei, condition, cost_price, status) VALUES ('B','M','imei-x','new',1000,'in_stock')",
      ).run().lastInsertRowid,
    );
    const phoneId2 = Number(
      db.prepare(
        "INSERT INTO phones(brand, model, imei, condition, cost_price, status) VALUES ('B','M','imei-y','new',1000,'in_stock')",
      ).run().lastInsertRowid,
    );
    db.prepare(
      "INSERT INTO stock_count_items(count_id, phone_id, system_qty, counted_qty, resolution) VALUES (2, ?, 1, 0, 'missing_marked')",
    ).run(phoneId);
    db.prepare(
      "INSERT INTO stock_count_items(count_id, phone_id, system_qty, counted_qty, resolution) VALUES (2, ?, 1, 0, 'missing_marked')",
    ).run(phoneId2);
    db.prepare(
      "INSERT INTO stock_count_items(count_id, phone_id, system_qty, counted_qty, resolution) VALUES (1, ?, 1, 0, 'missing_marked')",
    ).run(phoneId);

    const report = getInventoryReport(db, 1, 20);
    expect(report.last_stocktake).toEqual({
      count_id: 2,
      completed_at: "2026-12-01T11:00:00Z",
      shortage_cost: 300,
      surplus_cost: 100,
      missing_phones_count: 2,
    });
    db.close();
  });

  it("paginates alerts and marks out/low status", () => {
    const db = freshDb();
    const out = addProduct(db, { name: "نافد", cost_price: 100, min_qty: 2 });
    // no movement => qty 0 <= min_qty => out
    const low = addProduct(db, { name: "منخفض", cost_price: 100, min_qty: 5 });
    addMovement(db, low, 2); // 2 <= 5 => low
    const ok = addProduct(db, { name: "متوفر", cost_price: 100, min_qty: 1 });
    addMovement(db, ok, 10);

    void out;
    const report = getInventoryReport(db, 1, 20);
    expect(report.summary.low_stock_products).toBe(1);
    expect(report.summary.out_of_stock_products).toBe(1);
    expect(report.alerts.total).toBe(2);
    expect(report.alerts.items.map((r) => [r.name, r.status])).toEqual([
      ["نافد", "out"],
      ["منخفض", "low"],
    ]);
    db.close();
  });

  it("GET /api/v1/reports/inventory requires tab.reports.inventory (403)", async () => {
    const { app, db, users, devices, staffSessions, lanKey } = await make();
    db.prepare("UPDATE settings SET value='1' WHERE key='auth_enforced'").run();
    const user = await users.create({ name: "كاشير", role: "cashier", pin: PIN }, {});
    replaceUserPermissions(db, user.id, ["page.home", "page.reports", "tab.reports.sales"]);

    const code = devices.createPairingCode("cashier_pc", {});
    const paired = devices.pair({ code: code.code, name: "كاشير", lanKey }, true, {});
    const session = staffSessions.create(user.id, paired.device_id);

    const res = await app.inject({
      method: "GET",
      url: "/api/v1/reports/inventory",
      headers: {
        "x-device-token": paired.token,
        "x-session-token": session.token,
      },
    });

    expect(res.statusCode).toBe(403);
    expect(res.json().code).toBe("PERMISSION_REQUIRED");
    await app.close();
    db.close();
  });

  it("GET /api/v1/reports/inventory redacts cost fields without view.cost and returns them with view.cost", async () => {
    const { app, db, users, devices, staffSessions, lanKey } = await make();
    db.prepare("UPDATE settings SET value='1' WHERE key='auth_enforced'").run();

    // two lots = 6000
    const p = addProduct(db, { name: "غطاء", cost_price: 500 });
    addMovement(db, p, 6);
    addLot(db, { productId: p, qtyRemaining: 2, unitCost: 1000 });
    addLot(db, { productId: p, qtyRemaining: 4, unitCost: 1000 });

    const code = devices.createPairingCode("cashier_pc", {});
    const paired = devices.pair({ code: code.code, name: "كاشير", lanKey }, true, {});

    // Without view.cost: permitted to open the tab, but cost fields are redacted by the central hook.
    const noCostUser = await users.create({ name: "كاشير", role: "cashier", pin: PIN }, {});
    replaceUserPermissions(db, noCostUser.id, ["page.home", "page.reports", "tab.reports.inventory"]);
    const noCostSession = staffSessions.create(noCostUser.id, paired.device_id);
    const noCostRes = await app.inject({
      method: "GET",
      url: "/api/v1/reports/inventory",
      headers: { "x-device-token": paired.token, "x-session-token": noCostSession.token },
    });
    expect(noCostRes.statusCode).toBe(200);
    const noCostBody = noCostRes.json();
    expect(noCostBody.summary.active_products).toBe(1);
    expect(Object.keys(noCostBody.summary).filter((k: string) => k.includes("cost"))).toEqual([]);
    expect(noCostBody.last_stocktake).toBeNull();

    // With view.cost: cost fields are present (and every cost-derived key contains "cost").
    const costUser = await users.create({ name: "مدير", role: "cashier", pin: "5678" }, {});
    replaceUserPermissions(db, costUser.id, ["page.home", "page.reports", "tab.reports.inventory", "view.cost"]);
    const costSession = staffSessions.create(costUser.id, paired.device_id);
    const res = await app.inject({
      method: "GET",
      url: "/api/v1/reports/inventory",
      headers: { "x-device-token": paired.token, "x-session-token": costSession.token },
    });
    expect(res.statusCode).toBe(200);
    const body = res.json();
    expect(body.summary.products_lot_cost).toBe(6000);
    expect(body.summary.products_unlotted_cost).toBe(0);
    expect(body.summary.total_cost).toBe(6000);
    expect(Object.keys(body.summary).filter((k: string) => k.includes("cost")).sort()).toEqual([
      "phones_cost",
      "products_lot_cost",
      "products_unlotted_cost",
      "total_cost",
    ]);
    await app.close();
    db.close();
  });
});
