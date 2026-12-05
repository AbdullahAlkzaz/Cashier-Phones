import { describe, expect, it } from "vitest";
import type { Db } from "../src/db/index.js";
import { buildApp } from "../src/app.js";
import { OwnerSessions } from "../src/auth/ownerSession.js";
import * as authService from "../src/services/authService.js";
import { DevicesService } from "../src/services/devicesService.js";
import { UserSessions } from "../src/services/userSessionsService.js";
import { UsersService } from "../src/services/usersService.js";
import { replaceUserPermissions } from "../src/repositories/authRepository.js";
import { purchaseOverview } from "../src/repositories/purchasesRepository.js";
import { getPurchasesReport, resolvePeriod } from "../src/services/reportsService.js";
import { freshDb } from "../src/testUtils.js";

const PASSWORD = "superpass1";
const PIN = "1234";
const now = Date.parse("2026-12-05T10:00:00Z");
const clock = () => now;

function addSupplier(db: Db, name: string): number {
  return Number(db.prepare("INSERT INTO suppliers(name) VALUES (?)").run(name).lastInsertRowid);
}

function addInvoice(
  db: Db,
  input: {
    number: number;
    date: string;
    total: number;
    supplierId?: number | null;
    seller?: string | null;
    status?: "draft" | "posted" | "void";
  },
): number {
  return Number(
    db
      .prepare(
        `INSERT INTO purchase_invoices(number, kind, supplier_id, invoice_date, subtotal, discount, tax_rate_bp, tax, total, status, seller_name)
         VALUES (?, 'products', ?, ?, ?, 0, 0, 0, ?, ?, ?)`,
      )
      .run(
        input.number,
        input.supplierId ?? null,
        input.date,
        input.total,
        input.total,
        input.status ?? "posted",
        input.seller ?? null,
      ).lastInsertRowid,
  );
}

function addReturn(
  db: Db,
  input: {
    number: number;
    invoiceId: number;
    supplierId?: number | null;
    date: string;
    total: number;
  },
): void {
  db.prepare(
    `INSERT INTO purchase_returns(number, purchase_invoice_id, supplier_id, return_date, subtotal, tax, total_refund)
     VALUES (?, ?, ?, ?, ?, 0, ?)`,
  ).run(
    input.number,
    input.invoiceId,
    input.supplierId ?? null,
    input.date,
    input.total,
    input.total,
  );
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

const URL = "/api/v1/reports/purchases?date_from=2026-12-01&date_to=2026-12-31";

async function staffGet(permissions: string[]) {
  const { db, app, users, devices, staffSessions, lanKey } = await make();
  db.prepare("UPDATE settings SET value='1' WHERE key='auth_enforced'").run();
  const user = await users.create({ name: "كاشير", role: "cashier", pin: PIN }, {});
  replaceUserPermissions(db, user.id, permissions);
  const code = devices.createPairingCode("cashier_pc", {});
  const paired = devices.pair({ code: code.code, name: "كاشير", lanKey }, true, {});
  const session = staffSessions.create(user.id, paired.device_id);
  const res = await app.inject({
    method: "GET",
    url: URL,
    headers: { "x-device-token": paired.token, "x-session-token": session.token },
  });
  await app.close();
  db.close();
  return res.statusCode;
}

describe("purchases report", () => {
  it("sums days and suppliers to the summary; returns by return_date; excludes non-posted", () => {
    const db = freshDb();
    const s1 = addSupplier(db, "مورد أ");
    const s2 = addSupplier(db, "مورد ب");
    const november = addInvoice(db, { number: 1, date: "2026-11-30", total: 10_000, supplierId: s1 });
    const dec1 = addInvoice(db, { number: 2, date: "2026-12-01", total: 20_000, supplierId: s1 });
    addInvoice(db, { number: 3, date: "2026-12-01", total: 5_000, supplierId: s2 });
    addInvoice(db, { number: 4, date: "2026-12-02", total: 7_000, seller: "بائع فرد" });
    addInvoice(db, { number: 5, date: "2026-12-01", total: 30_000, supplierId: s2, status: "void" });
    addInvoice(db, { number: 6, date: "2026-12-02", total: 40_000, supplierId: s2, status: "draft" });
    // A return of a November invoice recorded in December counts in December.
    addReturn(db, { number: 1, invoiceId: november, supplierId: s1, date: "2026-12-02", total: 4_000 });
    addReturn(db, { number: 2, invoiceId: dec1, supplierId: s1, date: "2026-12-01", total: 3_000 });

    const report = getPurchasesReport(db, resolvePeriod("2026-12-01", "2026-12-31"));

    expect(report.summary).toEqual({
      invoice_count: 3,
      purchases_total: 32_000,
      returns_count: 2,
      returns_total: 7_000,
      net_total: 25_000,
    });
    expect(report.days.map((d) => d.date)).toEqual(["2026-12-01", "2026-12-02"]);

    const sum = (rows: Array<{ invoice_count: number; purchases_total: number; returns_count: number; returns_total: number; net_total: number }>) =>
      rows.reduce(
        (acc, r) => ({
          invoice_count: acc.invoice_count + r.invoice_count,
          purchases_total: acc.purchases_total + r.purchases_total,
          returns_count: acc.returns_count + r.returns_count,
          returns_total: acc.returns_total + r.returns_total,
          net_total: acc.net_total + r.net_total,
        }),
        { invoice_count: 0, purchases_total: 0, returns_count: 0, returns_total: 0, net_total: 0 },
      );
    expect(sum(report.days)).toEqual(report.summary);
    expect(sum(report.suppliers)).toEqual(report.summary);

    // Individuals bucket (supplier_id NULL) is last and named by the UI, not the server.
    const last = report.suppliers[report.suppliers.length - 1]!;
    expect(last.supplier_id).toBeNull();
    expect(last.purchases_total).toBe(7_000);
    const a = report.suppliers.find((r) => r.supplier_id === s1)!;
    expect(a).toMatchObject({ purchases_total: 20_000, returns_total: 7_000, net_total: 13_000 });
    db.close();
  });

  it("matches the purchases page cards for the same month (including a return on a voided invoice)", () => {
    const db = freshDb();
    const s1 = addSupplier(db, "مورد أ");
    const inv = addInvoice(db, { number: 1, date: "2026-12-03", total: 15_000, supplierId: s1 });
    const voided = addInvoice(db, { number: 2, date: "2026-12-03", total: 6_000, supplierId: s1, status: "void" });
    addReturn(db, { number: 1, invoiceId: inv, supplierId: s1, date: "2026-12-04", total: 2_000 });
    addReturn(db, { number: 2, invoiceId: voided, supplierId: s1, date: "2026-12-04", total: 1_000 });

    const cards = purchaseOverview(db, "2026-12-01", "2026-12-31", "2026-12-05");
    const report = getPurchasesReport(db, resolvePeriod("2026-12-01", "2026-12-31"));

    expect(report.summary.purchases_total).toBe(cards.month_purchases);
    expect(report.summary.invoice_count).toBe(cards.month_invoice_count);
    expect(report.summary.returns_total).toBe(cards.month_returns);
    db.close();
  });

  it("handles from = to as a single day", () => {
    const db = freshDb();
    const inv = addInvoice(db, { number: 1, date: "2026-12-01", total: 20_000 });
    addInvoice(db, { number: 2, date: "2026-12-02", total: 9_000 });
    addReturn(db, { number: 1, invoiceId: inv, date: "2026-12-01", total: 3_000 });

    const report = getPurchasesReport(db, resolvePeriod("2026-12-01", "2026-12-01"));

    expect(report.summary).toEqual({
      invoice_count: 1,
      purchases_total: 20_000,
      returns_count: 1,
      returns_total: 3_000,
      net_total: 17_000,
    });
    expect(report.days.map((d) => d.date)).toEqual(["2026-12-01"]);
    db.close();
  });

  it("returns an empty report for a period with no rows", () => {
    const db = freshDb();
    const report = getPurchasesReport(db, resolvePeriod("2026-12-01", "2026-12-31"));
    expect(report.summary.net_total).toBe(0);
    expect(report.days).toEqual([]);
    expect(report.suppliers).toEqual([]);
    db.close();
  });

  it("owner gets 200 with the documented keys", async () => {
    const { db, app, sessions } = await make();
    addInvoice(db, { number: 1, date: "2026-12-01", total: 20_000 });
    const res = await app.inject({
      method: "GET",
      url: URL,
      headers: { "x-owner-token": sessions.create().token },
    });
    expect(res.statusCode).toBe(200);
    const body = res.json() as Record<string, unknown>;
    expect(Object.keys(body).sort()).toEqual(["days", "period", "summary", "suppliers"]);
    await app.close();
    db.close();
  });

  it("rejects a staff user with view.cost but without tab.reports.purchases", async () => {
    expect(await staffGet(["page.home", "page.reports", "view.cost"])).toBe(403);
  });

  it("rejects a staff user with tab.reports.purchases but without view.cost", async () => {
    expect(await staffGet(["page.home", "page.reports", "tab.reports.purchases"])).toBe(403);
  });

  it("allows a staff user with both permissions", async () => {
    expect(
      await staffGet(["page.home", "page.reports", "tab.reports.purchases", "view.cost"]),
    ).toBe(200);
  });
});
