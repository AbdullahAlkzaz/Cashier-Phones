import { describe, expect, it } from "vitest";
import type { Db } from "../src/db/index.js";
import { buildApp } from "../src/app.js";
import { freshDb } from "../src/testUtils.js";
import { OwnerSessions } from "../src/auth/ownerSession.js";
import * as authService from "../src/services/authService.js";
import { DevicesService } from "../src/services/devicesService.js";
import { UserSessions } from "../src/services/userSessionsService.js";
import { UsersService } from "../src/services/usersService.js";
import { replaceUserPermissions } from "../src/repositories/authRepository.js";
import { getAccountsDebts } from "../src/services/accountsService.js";
import { getDebtsReport } from "../src/services/reportsService.js";

function addSupplier(db: Db, name: string): number {
  return Number(db.prepare("INSERT INTO suppliers(name) VALUES (?)").run(name).lastInsertRowid);
}

function addInvoice(
  db: Db,
  input: { number: number; date: string; total: number; supplierId: number; status?: "draft" | "posted" | "void" },
): number {
  return Number(
    db
      .prepare(
        `INSERT INTO purchase_invoices(number, kind, supplier_id, invoice_date, subtotal, discount, tax_rate_bp, tax, total, status, seller_name)
         VALUES (?, 'products', ?, ?, ?, 0, 0, 0, ?, ?, NULL)`,
      )
      .run(input.number, input.supplierId, input.date, input.total, input.total, input.status ?? "posted")
      .lastInsertRowid,
  );
}

const input = { page: 1, pageSize: 20 };

describe("getDebtsReport", () => {
  it("matches getAccountsDebts for the same data", () => {
    const db = freshDb();
    const s1 = addSupplier(db, "مورد أ");
    const s2 = addSupplier(db, "مورد ب");
    addInvoice(db, { number: 1, date: "2026-11-10", total: 500000, supplierId: s1 });
    addInvoice(db, { number: 2, date: "2026-11-12", total: 120000, supplierId: s2 });
    addInvoice(db, { number: 3, date: "2026-11-13", total: 99000, supplierId: s2, status: "void" });

    const base = getAccountsDebts(db, { ...input, includeSuppliers: true });
    const report = getDebtsReport(db, { ...input, includeSuppliers: true });

    expect(report.suppliers).toEqual(base.suppliers);
    expect(report.customers).toEqual(base.customers);
    expect(report.repairs).toEqual(base.repairs);
    expect(report.suppliers_visible).toBe(true);
    expect(report.totals.receivables).toBe(base.totals.receivables);
    expect(report.totals.payables).toBe(base.totals.payables);
    expect(report.totals.payables).toBe(620000);
    expect(report.totals.net).toBe(base.totals.receivables - 620000);
    expect(report.totals.customers + report.totals.repairs).toBe(report.totals.receivables);
  });

  it("hides supplier balances and net when the session may not see them", () => {
    const db = freshDb();
    const s1 = addSupplier(db, "مورد أ");
    addInvoice(db, { number: 1, date: "2026-11-10", total: 500000, supplierId: s1 });

    const report = getDebtsReport(db, { ...input, includeSuppliers: false });

    expect(report.suppliers).toEqual([]);
    expect(report.suppliers_visible).toBe(false);
    expect(report.totals.payables).toBeNull();
    expect(report.totals.net).toBeNull();
  });

  it("returns zeros on an empty database", () => {
    const db = freshDb();
    const report = getDebtsReport(db, { ...input, includeSuppliers: true });

    expect(report.customers.items).toEqual([]);
    expect(report.suppliers).toEqual([]);
    expect(report.repairs).toEqual([]);
    expect(report.totals).toEqual({ receivables: 0, customers: 0, repairs: 0, payables: 0, net: 0 });
  });
});

describe("GET /api/v1/reports/debts", () => {
  it("returns the snapshot to the owner", async () => {
    const db = freshDb();
    const app = await buildApp({ db });
    await app.inject({ method: "POST", url: "/api/v1/setup", payload: { password: "supersecret1" } });
    const { token } = (
      await app.inject({ method: "POST", url: "/api/v1/owner/unlock", payload: { password: "supersecret1" } })
    ).json() as { token: string };

    const ok = await app.inject({
      method: "GET",
      url: "/api/v1/reports/debts?page=1&page_size=20",
      headers: { "x-owner-token": token },
    });
    expect(ok.statusCode).toBe(200);
    const body = ok.json() as Record<string, unknown>;
    expect(Object.keys(body).sort()).toEqual(["customers", "repairs", "suppliers", "suppliers_visible", "totals"]);
    expect(body.suppliers_visible).toBe(true);
  });
});

const PASSWORD = "superpass1";
const PIN = "1234";
const clock = () => Date.parse("2026-12-05T10:00:00Z");
const DEBTS_URL = "/api/v1/reports/debts?page=1&page_size=20";

async function staffGetDebts(permissions: string[]) {
  const db = freshDb();
  const sessions = new OwnerSessions(clock);
  const app = await buildApp({ db, sessions, authClock: clock });
  const { lanKey } = await authService.setupOwner(db, PASSWORD);
  const users = new UsersService(db, clock);
  const devices = new DevicesService(db, clock);
  const staffSessions = new UserSessions(db, clock);
  db.prepare("UPDATE settings SET value='1' WHERE key='auth_enforced'").run();
  const user = await users.create({ name: "كاشير", role: "cashier", pin: PIN }, {});
  replaceUserPermissions(db, user.id, permissions);
  const code = devices.createPairingCode("cashier_pc", {});
  const paired = devices.pair({ code: code.code, name: "كاشير", lanKey }, true, {});
  const session = staffSessions.create(user.id, paired.device_id);
  const res = await app.inject({
    method: "GET",
    url: DEBTS_URL,
    headers: { "x-device-token": paired.token, "x-session-token": session.token },
  });
  const anon = await app.inject({ method: "GET", url: DEBTS_URL });
  await app.close();
  db.close();
  return { status: res.statusCode, body: res.json() as Record<string, unknown>, anonStatus: anon.statusCode };
}

describe("GET /api/v1/reports/debts permissions", () => {
  it("rejects a staff user without tab.reports.debts, and anonymous calls once auth is enforced", async () => {
    const r = await staffGetDebts(["page.reports"]);
    expect(r.status).toBe(403);
    expect(r.anonStatus).toBeGreaterThanOrEqual(400);
  });

  it("hides supplier balances and net without tab.suppliers.account", async () => {
    const r = await staffGetDebts(["tab.reports.debts"]);
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({
      suppliers: [],
      suppliers_visible: false,
      totals: { payables: null, net: null },
    });
  });

  it("shows supplier balances with tab.suppliers.account", async () => {
    const r = await staffGetDebts(["tab.reports.debts", "tab.suppliers.account"]);
    expect(r.status).toBe(200);
    expect(r.body.suppliers_visible).toBe(true);
  });
});
