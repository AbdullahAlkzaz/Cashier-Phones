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
import { getSalesReport, resolvePeriod } from "../src/services/reportsService.js";
import { freshDb } from "../src/testUtils.js";

const PASSWORD = "superpass1";
const PIN = "1234";
let now = Date.parse("2026-12-05T10:00:00Z");
const clock = () => now;

function addInvoice(
  db: Db,
  input: {
    number: number;
    date: string;
    total: number;
    status?: "draft" | "posted" | "void";
  },
): number {
  return Number(
    db
      .prepare(
        `INSERT INTO sales_invoices(number, kind, invoice_date, subtotal, discount, tax_rate_bp, tax, total, status)
         VALUES (?, 'products', ?, ?, 0, 0, 0, ?, ?)`,
      )
      .run(
        input.number,
        input.date,
        input.total,
        input.total,
        input.status ?? "posted",
      ).lastInsertRowid,
  );
}

function addReturn(
  db: Db,
  input: { number: number; invoiceId: number; date: string; total: number },
): void {
  db.prepare(
    `INSERT INTO sales_returns(number, sales_invoice_id, return_date, subtotal, tax, total_refund)
     VALUES (?, ?, ?, ?, 0, ?)`,
  ).run(input.number, input.invoiceId, input.date, input.total, input.total);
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

describe("sales report", () => {
  it("sums days to the summary, counts returns by return_date across months, and excludes non-posted", () => {
    const db = freshDb();
    const november = addInvoice(db, { number: 1, date: "2026-11-30", total: 10_000 });
    const december = addInvoice(db, { number: 2, date: "2026-12-01", total: 20_000 });
    addInvoice(db, { number: 3, date: "2026-12-01", total: 30_000, status: "void" });
    addInvoice(db, { number: 4, date: "2026-12-02", total: 40_000, status: "draft" });
    // A return of a November invoice, recorded in December: counted in December.
    addReturn(db, { number: 1, invoiceId: november, date: "2026-12-02", total: 5_000 });
    addReturn(db, { number: 2, invoiceId: december, date: "2026-12-01", total: 3_000 });

    const report = getSalesReport(db, resolvePeriod("2026-12-01", "2026-12-31"));

    expect(report.summary).toEqual({
      invoice_count: 1,
      sales_total: 20_000,
      returns_count: 2,
      returns_total: 8_000,
      net_total: 12_000,
    });
    expect(report.days).toEqual([
      {
        date: "2026-12-01",
        invoice_count: 1,
        sales_total: 20_000,
        returns_count: 1,
        returns_total: 3_000,
        net_total: 17_000,
      },
      {
        date: "2026-12-02",
        invoice_count: 0,
        sales_total: 0,
        returns_count: 1,
        returns_total: 5_000,
        net_total: -5_000,
      },
    ]);

    const daySum = report.days.reduce(
      (acc, day) => ({
        invoice_count: acc.invoice_count + day.invoice_count,
        sales_total: acc.sales_total + day.sales_total,
        returns_count: acc.returns_count + day.returns_count,
        returns_total: acc.returns_total + day.returns_total,
        net_total: acc.net_total + day.net_total,
      }),
      { invoice_count: 0, sales_total: 0, returns_count: 0, returns_total: 0, net_total: 0 },
    );
    expect(daySum).toEqual(report.summary);
    db.close();
  });

  it("matches the sales dashboard cards for the same month", () => {
    const db = freshDb();
    const invoice = addInvoice(db, { number: 1, date: "2026-12-03", total: 15_000 });
    addInvoice(db, { number: 2, date: "2026-12-03", total: 5_000, status: "void" });
    addReturn(db, { number: 1, invoiceId: invoice, date: "2026-12-04", total: 2_000 });

    const scope = scopeFor(db, { isOwner: true, now });
    const dashboard = getSalesDashboardSummary(db, scope, now);
    const report = getSalesReport(db, resolvePeriod("2026-12-01", "2026-12-31"));

    expect(report.summary.sales_total).toBe(dashboard.month_sales);
    expect(report.summary.returns_total).toBe(dashboard.month_returns);
    expect(report.summary.net_total).toBe(
      dashboard.month_sales - dashboard.month_returns,
    );
    db.close();
  });

  it("handles from = to as a single day", () => {
    const db = freshDb();
    const invoice = addInvoice(db, { number: 1, date: "2026-12-01", total: 20_000 });
    addInvoice(db, { number: 2, date: "2026-12-02", total: 9_000 });
    addReturn(db, { number: 1, invoiceId: invoice, date: "2026-12-01", total: 3_000 });

    const report = getSalesReport(db, resolvePeriod("2026-12-01", "2026-12-01"));

    expect(report.summary).toEqual({
      invoice_count: 1,
      sales_total: 20_000,
      returns_count: 1,
      returns_total: 3_000,
      net_total: 17_000,
    });
    expect(report.days.map((day) => day.date)).toEqual(["2026-12-01"]);
    db.close();
  });

  it("returns no cost or profit fields", async () => {
    const { db, app, sessions } = await make();
    addInvoice(db, { number: 1, date: "2026-12-01", total: 20_000 });
    const res = await app.inject({
      method: "GET",
      url: "/api/v1/reports/sales?date_from=2026-12-01&date_to=2026-12-31",
      headers: { "x-owner-token": sessions.create().token },
    });
    expect(res.statusCode).toBe(200);
    const body = res.json() as Record<string, unknown>;
    expect(Object.keys(body).sort()).toEqual(["days", "period", "summary"]);
    expect(Object.keys(body.summary as Record<string, unknown>).sort()).toEqual([
      "invoice_count",
      "net_total",
      "returns_count",
      "returns_total",
      "sales_total",
    ]);
    await app.close();
    db.close();
  });

  it("rejects a staff user without tab.reports.sales", async () => {
    const { db, app, users, devices, staffSessions, lanKey } = await make();
    db.prepare("UPDATE settings SET value='1' WHERE key='auth_enforced'").run();
    const user = await users.create({ name: "كاشير", role: "cashier", pin: PIN }, {});
    replaceUserPermissions(db, user.id, ["page.home", "page.reports"]);

    const code = devices.createPairingCode("cashier_pc", {});
    const paired = devices.pair({ code: code.code, name: "كاشير", lanKey }, true, {});
    const session = staffSessions.create(user.id, paired.device_id);

    const res = await app.inject({
      method: "GET",
      url: "/api/v1/reports/sales?date_from=2026-12-01&date_to=2026-12-31",
      headers: {
        "x-device-token": paired.token,
        "x-session-token": session.token,
      },
    });
    expect(res.statusCode).toBe(403);
    await app.close();
    db.close();
  });

  it("allows a staff user granted tab.reports.sales", async () => {
    const { db, app, users, devices, staffSessions, lanKey } = await make();
    db.prepare("UPDATE settings SET value='1' WHERE key='auth_enforced'").run();
    const user = await users.create({ name: "كاشير", role: "cashier", pin: PIN }, {});
    replaceUserPermissions(db, user.id, ["page.home", "page.reports", "tab.reports.sales"]);

    const code = devices.createPairingCode("cashier_pc", {});
    const paired = devices.pair({ code: code.code, name: "كاشير", lanKey }, true, {});
    const session = staffSessions.create(user.id, paired.device_id);

    const res = await app.inject({
      method: "GET",
      url: "/api/v1/reports/sales?date_from=2026-12-01&date_to=2026-12-31",
      headers: {
        "x-device-token": paired.token,
        "x-session-token": session.token,
      },
    });
    expect(res.statusCode).toBe(200);
    await app.close();
    db.close();
  });
});
