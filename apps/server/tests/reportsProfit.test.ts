import { describe, expect, it } from "vitest";
import type { Db } from "../src/db/index.js";
import { buildApp } from "../src/app.js";
import { OwnerSessions } from "../src/auth/ownerSession.js";
import * as authService from "../src/services/authService.js";
import { DevicesService } from "../src/services/devicesService.js";
import { UserSessions } from "../src/services/userSessionsService.js";
import { UsersService } from "../src/services/usersService.js";
import { replaceUserPermissions } from "../src/repositories/authRepository.js";
import {
  getSalesDashboardSummary,
  scopeFor,
} from "../src/services/salesDashboardService.js";
import { getProfitReport, resolvePeriod } from "../src/services/reportsService.js";
import { freshDb } from "../src/testUtils.js";

const PASSWORD = "superpass1";
const PIN = "1234";
let now = Date.parse("2026-12-05T10:00:00Z");
const clock = () => now;

function addProduct(db: Db, name: string): number {
  return Number(
    db
      .prepare(
        "INSERT INTO products(name, type, sale_price, cost_price, qty) VALUES (?, 'accessory', 1000, 500, 100)",
      )
      .run(name).lastInsertRowid,
  );
}

function addInvoice(
  db: Db,
  input: { number: number; date: string; total: number; status?: "draft" | "posted" | "void" },
): number {
  return Number(
    db
      .prepare(
        `INSERT INTO sales_invoices(number, kind, invoice_date, subtotal, discount, tax_rate_bp, tax, total, status)
         VALUES (?, 'products', ?, ?, 0, 0, 0, ?, ?)`,
      )
      .run(input.number, input.date, input.total, input.total, input.status ?? "posted")
      .lastInsertRowid,
  );
}

function addSaleItem(
  db: Db,
  input: {
    invoiceId: number;
    productId: number;
    qty: number;
    unitPrice: number;
    unitCost: number;
    costTotal?: number | null;
  },
): number {
  return Number(
    db
      .prepare(
        `INSERT INTO sales_items(invoice_id, product_id, qty, unit_price, unit_cost, discount, line_total, cost_total)
         VALUES (?, ?, ?, ?, ?, 0, ?, ?)`,
      )
      .run(
        input.invoiceId,
        input.productId,
        input.qty,
        input.unitPrice,
        input.unitCost,
        input.qty * input.unitPrice,
        input.costTotal === undefined ? input.qty * input.unitCost : input.costTotal,
      ).lastInsertRowid,
  );
}

function addReturn(
  db: Db,
  input: { number: number; invoiceId: number; date: string; total: number },
): number {
  return Number(
    db
      .prepare(
        `INSERT INTO sales_returns(number, sales_invoice_id, return_date, subtotal, tax, total_refund)
         VALUES (?, ?, ?, ?, 0, ?)`,
      )
      .run(input.number, input.invoiceId, input.date, input.total, input.total)
      .lastInsertRowid,
  );
}

function addReturnItem(
  db: Db,
  input: {
    returnId: number;
    salesItemId: number;
    productId: number;
    qty: number;
    unitRefund: number;
    unitCost: number;
    restock?: 0 | 1;
  },
): void {
  db.prepare(
    `INSERT INTO sales_return_items(return_id, sales_item_id, product_id, qty, unit_refund, unit_cost, line_total, restock)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    input.returnId,
    input.salesItemId,
    input.productId,
    input.qty,
    input.unitRefund,
    input.unitCost,
    input.qty * input.unitRefund,
    input.restock ?? 1,
  );
}

/**
 * December fixture: two posted sales, a void and a draft, plus returns in two months.
 * Every return has its own sale line so no line is returned beyond its sold qty, and
 * each return item's unit_cost equals that line's exact cost_total / qty.
 */
function decemberFixture(db: Db) {
  const product = addProduct(db, "شاحن");
  // November invoice: 5,000 line (damaged return in December) + 500 line (November return).
  const novemberInvoice = addInvoice(db, { number: 1, date: "2026-11-28", total: 5_500 });
  const novemberDamagedItem = addSaleItem(db, {
    invoiceId: novemberInvoice,
    productId: product,
    qty: 1,
    unitPrice: 5_000,
    unitCost: 2_000,
    costTotal: 2_000,
  });
  const novemberHealthyItem = addSaleItem(db, {
    invoiceId: novemberInvoice,
    productId: product,
    qty: 1,
    unitPrice: 500,
    unitCost: 200,
    costTotal: 200,
  });
  addInvoice(db, { number: 2, date: "2026-12-02", total: 50_000, status: "void" });
  addInvoice(db, { number: 3, date: "2026-12-03", total: 70_000, status: "draft" });

  const first = addInvoice(db, { number: 4, date: "2026-12-01", total: 20_000 });
  const firstItemA = addSaleItem(db, {
    invoiceId: first,
    productId: product,
    qty: 2,
    unitPrice: 6_000,
    unitCost: 2_000,
    costTotal: 4_000,
  });
  addSaleItem(db, {
    invoiceId: first,
    productId: product,
    qty: 2,
    unitPrice: 4_000,
    unitCost: 1_000,
    costTotal: 2_000,
  });

  const second = addInvoice(db, { number: 5, date: "2026-12-02", total: 10_000 });
  addSaleItem(db, {
    invoiceId: second,
    productId: product,
    qty: 1,
    unitPrice: 10_000,
    unitCost: 9_000,
    costTotal: 9_000,
  });

  // Return recorded in December of a December sale (healthy: cost credited back).
  const decemberReturn = addReturn(db, {
    number: 1,
    invoiceId: first,
    date: "2026-12-01",
    total: 3_000,
  });
  addReturnItem(db, {
    returnId: decemberReturn,
    salesItemId: firstItemA,
    productId: product,
    qty: 1,
    unitRefund: 3_000,
    unitCost: 2_000,
  });

  // Return recorded in December of a November sale, damaged: counted in December by
  // return_date and keeps its cost (damaged_cost), never credited back.
  const crossMonthReturn = addReturn(db, {
    number: 2,
    invoiceId: novemberInvoice,
    date: "2026-12-03",
    total: 1_000,
  });
  addReturnItem(db, {
    returnId: crossMonthReturn,
    salesItemId: novemberDamagedItem,
    productId: product,
    qty: 1,
    unitRefund: 1_000,
    unitCost: 2_000,
    restock: 0,
  });

  // November return: outside the December period.
  const novemberReturn = addReturn(db, {
    number: 3,
    invoiceId: novemberInvoice,
    date: "2026-11-29",
    total: 500,
  });
  addReturnItem(db, {
    returnId: novemberReturn,
    salesItemId: novemberHealthyItem,
    productId: product,
    qty: 1,
    unitRefund: 500,
    unitCost: 200,
  });

  return { product };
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

async function staffWith(
  f: Awaited<ReturnType<typeof make>>,
  permissions: string[],
) {
  const user = await f.users.create({ name: "كاشير", role: "cashier", pin: PIN }, {});
  replaceUserPermissions(f.db, user.id, permissions);
  const code = f.devices.createPairingCode("cashier_pc", {});
  const paired = f.devices.pair({ code: code.code, name: "كاشير", lanKey: f.lanKey }, true, {});
  const session = f.staffSessions.create(user.id, paired.device_id);
  return {
    headers: { "x-device-token": paired.token, "x-session-token": session.token },
  };
}

const URL =
  "/api/v1/reports/profit?date_from=2026-12-01&date_to=2026-12-31";

describe("profit report", () => {
  it("sums days to the summary, counts returns by return_date, and excludes non-posted", () => {
    const db = freshDb();
    decemberFixture(db);

    const report = getProfitReport(db, resolvePeriod("2026-12-01", "2026-12-31"));

    expect(report.summary).toEqual({
      // Sales: 20,000 (12-01) + 10,000 (12-02) = 30,000; returns: 3,000 + 1,000 = 4,000.
      net_sales: 26_000,
      // Sales cost: 4,000 + 2,000 + 9,000 = 15,000; healthy return credit: 2,000.
      net_cost: 13_000,
      // Damaged December return (restock = 0) keeps its 2,000 cost, shown separately.
      damaged_cost: 2_000,
      profit: 13_000,
    });
    expect(report.days).toEqual([
      // 12-01: sale 20,000 − return 3,000 = 17,000; cost 6,000 − 2,000 = 4,000.
      { date: "2026-12-01", net_sales: 17_000, net_cost: 4_000, damaged_cost: 0, profit: 13_000 },
      // 12-02: sale 10,000; cost 9,000.
      { date: "2026-12-02", net_sales: 10_000, net_cost: 9_000, damaged_cost: 0, profit: 1_000 },
      // 12-03: damaged return 1,000; no healthy cost credit; damaged cost 2,000 stays.
      { date: "2026-12-03", net_sales: -1_000, net_cost: 0, damaged_cost: 2_000, profit: -1_000 },
    ]);

    const daySum = report.days.reduce(
      (acc, day) => ({
        net_sales: acc.net_sales + day.net_sales,
        net_cost: acc.net_cost + day.net_cost,
        damaged_cost: acc.damaged_cost + day.damaged_cost,
        profit: acc.profit + day.profit,
      }),
      { net_sales: 0, net_cost: 0, damaged_cost: 0, profit: 0 },
    );
    expect(daySum).toEqual(report.summary);
    db.close();
  });

  it("matches the sales dashboard month profit for the same month", () => {
    const db = freshDb();
    decemberFixture(db);

    const dashboard = getSalesDashboardSummary(
      db,
      scopeFor(db, { isOwner: true, now }),
      now,
    );
    const report = getProfitReport(db, resolvePeriod("2026-12-01", "2026-12-31"));

    expect(report.summary.profit).toBe(dashboard.month_profit);
    expect(report.summary.net_sales).toBe(dashboard.month_sales - dashboard.month_returns);
    db.close();
  });

  it("counts a return in the month it was recorded, not the invoice month", () => {
    const db = freshDb();
    decemberFixture(db);

    const november = getProfitReport(db, resolvePeriod("2026-11-01", "2026-11-30"));
    expect(november.summary).toEqual({
      // November sales: 5,000 + 500 = 5,500; November return: 500.
      net_sales: 5_000,
      // Cost: 2,000 + 200 = 2,200; healthy return credit: 200.
      net_cost: 2_000,
      damaged_cost: 0,
      profit: 3_000,
    });
    expect(november.days.map((day) => day.date)).toEqual(["2026-11-28", "2026-11-29"]);
    db.close();
  });

  it("keeps a negative profit on a return-only day", () => {
    const db = freshDb();
    decemberFixture(db);

    const report = getProfitReport(db, resolvePeriod("2026-12-03", "2026-12-03"));
    // Damaged return refunds 1,000 (net sales −1,000); its 2,000 cost is not credited back.
    expect(report.summary).toEqual({
      net_sales: -1_000,
      net_cost: 0,
      damaged_cost: 2_000,
      profit: -1_000,
    });
    expect(report.days).toEqual([
      { date: "2026-12-03", net_sales: -1_000, net_cost: 0, damaged_cost: 2_000, profit: -1_000 },
    ]);
    db.close();
  });

  it("returns cost and profit keys for the redaction guard", async () => {
    const { db, app, sessions } = await make();
    decemberFixture(db);

    const res = await app.inject({
      method: "GET",
      url: URL,
      headers: { "x-owner-token": sessions.create().token },
    });
    expect(res.statusCode).toBe(200);
    const body = res.json() as Record<string, unknown>;
    expect(Object.keys(body).sort()).toEqual(["days", "period", "summary"]);
    expect(Object.keys(body.summary as Record<string, unknown>).sort()).toEqual([
      "damaged_cost",
      "net_cost",
      "net_sales",
      "profit",
    ]);
    const days = body.days as Array<Record<string, unknown>>;
    expect(Object.keys(days[0]!).sort()).toEqual([
      "damaged_cost",
      "date",
      "net_cost",
      "net_sales",
      "profit",
    ]);
    await app.close();
    db.close();
  });

  it("rejects a staff user who lacks tab.reports.profit", async () => {
    const f = await make();
    f.db.prepare("UPDATE settings SET value='1' WHERE key='auth_enforced'").run();
    const staff = await staffWith(f, ["page.reports", "view.cost"]);

    const res = await f.app.inject({ method: "GET", url: URL, headers: staff.headers });
    expect(res.statusCode).toBe(403);
    await f.app.close();
    f.db.close();
  });

  it("rejects a staff user who lacks view.cost", async () => {
    const f = await make();
    f.db.prepare("UPDATE settings SET value='1' WHERE key='auth_enforced'").run();
    const staff = await staffWith(f, ["page.reports", "tab.reports.profit"]);

    const res = await f.app.inject({ method: "GET", url: URL, headers: staff.headers });
    expect(res.statusCode).toBe(403);
    await f.app.close();
    f.db.close();
  });

  it("allows a staff user who holds both permissions", async () => {
    const f = await make();
    f.db.prepare("UPDATE settings SET value='1' WHERE key='auth_enforced'").run();
    const staff = await staffWith(f, [
      "page.reports",
      "tab.reports.profit",
      "view.cost",
    ]);

    const res = await f.app.inject({ method: "GET", url: URL, headers: staff.headers });
    expect(res.statusCode).toBe(200);
    await f.app.close();
    f.db.close();
  });
});
