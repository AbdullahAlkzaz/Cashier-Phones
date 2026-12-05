import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { migrate, migrationsDir, openDb } from "../src/db/index.js";
import { freshDb } from "../src/testUtils.js";
import * as service from "../src/services/recurringExpensesService.js";

const NOW = new Date("2026-12-30T12:00:00Z"); // Cairo: 2026-12-30
const OWNER = { isOwner: true, now: NOW, deviceName: "cashier" };
const STAFF = { isOwner: false, now: NOW };

function categoryId(db: ReturnType<typeof freshDb>, name: string): number {
  const row = db.prepare("SELECT id FROM expense_categories WHERE name = ?").get(name) as { id: number };
  return row.id;
}

function newItem(
  db: ReturnType<typeof freshDb>,
  overrides: Record<string, unknown> = {},
) {
  return service.createRecurring(
    db,
    {
      name: "إيجار المحل",
      category_id: categoryId(db, "إيجار"),
      amount: 100000,
      is_variable: false,
      period: "monthly",
      due_day: 28,
      due_month: null,
      default_account: "main",
      business_unit: "shop",
      remind_days_before: 3,
      start_date: "2026-12-01",
      ...overrides,
    } as Parameters<typeof service.createRecurring>[1],
    OWNER,
  );
}

function errorCode(error: unknown): string {
  return (error as { code?: string }).code ?? "";
}

describe("recurring expenses", () => {
  it("computes periods and never stores status", () => {
    const db = freshDb();
    const item = newItem(db);
    expect(item.periods).toEqual([
      {
        period_key: "2026-12",
        due_date: "2026-12-28",
        status: "overdue",
        days_until_due: -2,
      },
    ]);
    expect(
      db.prepare("SELECT * FROM sqlite_master WHERE name='recurring_periods'").get(),
    ).toBeUndefined();
  });

  it("pays one period inside one transaction with the item's category and unit", () => {
    const db = freshDb();
    const item = newItem(db);
    const result = service.payRecurring(
      db,
      item.id,
      { period_key: "2026-12", amount: 100000, account: "main" },
      OWNER,
    );
    expect(result.warning).toEqual({
      code: "SAFE_LOW",
      message_ar: "رصيد الخزنة الرئيسية أقل من المبلغ",
    });
    const tx = db.prepare("SELECT * FROM transactions WHERE id = ?").get(result.transaction_id) as {
      kind: string;
      direction: string;
      amount: number;
      expense_category_id: number;
      ref_type: string;
      ref_id: number;
      business_unit: string;
    };
    expect(tx).toMatchObject({
      kind: "expense",
      direction: "out",
      amount: 100000,
      expense_category_id: categoryId(db, "إيجار"),
      ref_type: "recurring_expense",
      ref_id: item.id,
      business_unit: "shop",
    });
    expect(
      (db.prepare("SELECT COUNT(*) n FROM transactions WHERE ref_type='recurring_expense'").get() as { n: number }).n,
    ).toBe(1);
    const payment = db
      .prepare("SELECT * FROM recurring_expense_payments WHERE recurring_id = ?")
      .get(item.id) as { period_key: string; transaction_id: number; skipped: number; amount: number };
    expect(payment).toMatchObject({
      period_key: "2026-12",
      transaction_id: result.transaction_id,
      skipped: 0,
      amount: 100000,
    });
    expect(service.listDueRecurring(db, OWNER).items).toHaveLength(0);
  });

  it("uses the salary kind for salaries and allows owner draws as a category", () => {
    const db = freshDb();
    const salary = newItem(db, {
      name: "مرتبات الشهر",
      category_id: categoryId(db, "مرتبات"),
      period: "monthly",
      due_day: 28,
    });
    const paid = service.payRecurring(
      db,
      salary.id,
      { period_key: "2026-12", amount: 50000, account: "shop" },
      OWNER,
    );
    expect(
      (db.prepare("SELECT kind FROM transactions WHERE id=?").get(paid.transaction_id) as { kind: string }).kind,
    ).toBe("salary");

    const draw = newItem(db, {
      name: "مسحوب مالك",
      category_id: categoryId(db, "مسحوبات المالك"),
    });
    expect(draw.id).toBeGreaterThan(0);
  });

  it("rejects double payment with an Arabic error (and UNIQUE in the database)", () => {
    const db = freshDb();
    const item = newItem(db);
    service.payRecurring(db, item.id, { period_key: "2026-12", amount: 1000, account: "main" }, OWNER);
    try {
      service.payRecurring(db, item.id, { period_key: "2026-12", amount: 1000, account: "main" }, OWNER);
      throw new Error("expected a duplicate error");
    } catch (error) {
      expect(errorCode(error)).toBe("RECURRING_ALREADY_HANDLED");
      expect((error as { messageAr: string }).messageAr).toBe("هذه الفترة دُفعت أو تخطيت من قبل");
    }
    expect(() =>
      db.prepare(
        "INSERT INTO recurring_expense_payments(recurring_id, period_key) VALUES (?,?)",
      ).run(item.id, "2026-12"),
    ).toThrow(/UNIQUE/);
  });

  it("skipping hides the period, writes no cash row and writes an audit entry", () => {
    const db = freshDb();
    const item = newItem(db);
    const skipped = service.skipRecurring(
      db,
      item.id,
      { period_key: "2026-12", reason: "الإيجار دفع من المالك" },
      OWNER,
    );
    expect(skipped.period_key).toBe("2026-12");
    expect(service.listDueRecurring(db, OWNER).items).toHaveLength(0);
    expect(
      (db.prepare("SELECT COUNT(*) n FROM transactions").get() as { n: number }).n,
    ).toBe(0);
    const audit = db
      .prepare("SELECT action, after_json FROM audit_log WHERE action='recurring_expense.skip'")
      .get() as { action: string; after_json: string };
    expect(JSON.parse(audit.after_json)).toMatchObject({
      period_key: "2026-12",
      reason: "الإيجار دفع من المالك",
    });
  });

  it("rolls back the expense cash row when the payment insert fails", () => {
    const db = freshDb();
    const item = newItem(db);
    db.exec(
      `CREATE TEMP TRIGGER fail_payment BEFORE INSERT ON recurring_expense_payments
       BEGIN SELECT RAISE(ABORT, 'simulated failure'); END`,
    );
    expect(() =>
      service.payRecurring(
        db,
        item.id,
        { period_key: "2026-12", amount: 1000, account: "main" },
        OWNER,
      ),
    ).toThrow();
    expect(
      (db.prepare("SELECT COUNT(*) n FROM transactions WHERE ref_type='recurring_expense'").get() as { n: number }).n,
    ).toBe(0);
    expect(
      (db.prepare("SELECT COUNT(*) n FROM recurring_expense_payments").get() as { n: number }).n,
    ).toBe(0);
  });

  it("edits and deactivates without rewriting handled periods", () => {
    const db = freshDb();
    const item = newItem(db);
    service.payRecurring(db, item.id, { period_key: "2026-12", amount: 1000, account: "main" }, OWNER);
    service.updateRecurring(db, item.id, { amount: 200000, name: "إيجار جديد" }, OWNER);
    const updated = service.getRecurring(db, item.id, OWNER);
    expect(updated.amount).toBe(200000);
    expect(updated.handled_periods).toEqual(["2026-12"]);
    service.deactivateRecurring(db, item.id, OWNER);
    expect(service.getRecurring(db, item.id, OWNER).is_active).toBe(false);
    expect(
      (db.prepare("SELECT COUNT(*) n FROM transactions WHERE ref_type='recurring_expense'").get() as { n: number }).n,
    ).toBe(1);
  });

  it("refuses staff on every service entry point", () => {
    const db = freshDb();
    const item = newItem(db);
    const denied = [
      () => service.listRecurring(db, STAFF),
      () => service.listDueRecurring(db, STAFF),
      () => service.getRecurring(db, item.id, STAFF),
      () => service.createRecurring(db, {
        name: "اختبار", category_id: categoryId(db, "إيجار"), amount: 100,
        is_variable: false, period: "monthly", due_day: 28, due_month: null,
        default_account: null, business_unit: "shop", remind_days_before: 3,
        start_date: "2026-12-01",
      }, STAFF),
      () => service.updateRecurring(db, item.id, { name: "تعديل" }, STAFF),
      () => service.deactivateRecurring(db, item.id, STAFF),
      () => service.payRecurring(db, item.id, { period_key: "2026-12", amount: 100, account: "main" }, STAFF),
      () => service.skipRecurring(db, item.id, { period_key: "2026-12", reason: "سبب" }, STAFF),
    ];
    for (const call of denied) {
      try {
        call();
        throw new Error("expected OWNER_REQUIRED");
      } catch (error) {
        expect(errorCode(error)).toBe("OWNER_REQUIRED");
      }
    }
  });
});

describe("recurring expense routes", () => {
  it("refuses staff on every route", async () => {
    const { buildApp } = await import("../src/app.js");
    const { OwnerSessions } = await import("../src/auth/ownerSession.js");
    const db = openDb(":memory:");
    migrate(db);
    const app = await buildApp({ db, sessions: new OwnerSessions(() => Date.now()) });
    try {
      const setup = await app.inject({
        method: "POST",
        url: "/api/v1/setup",
        payload: { password: "supersecret1" },
      });
      expect(setup.statusCode).toBe(201);
      const routes: Array<[string, string]> = [
        ["GET", "/api/v1/recurring-expenses"],
        ["GET", "/api/v1/recurring-expenses/due"],
        ["GET", "/api/v1/recurring-expenses/1"],
        ["POST", "/api/v1/recurring-expenses"],
        ["PATCH", "/api/v1/recurring-expenses/1"],
        ["POST", "/api/v1/recurring-expenses/1/deactivate"],
        ["POST", "/api/v1/recurring-expenses/1/pay"],
        ["POST", "/api/v1/recurring-expenses/1/skip"],
      ];
      for (const [method, url] of routes) {
        const res = await app.inject({ method, url, payload: {} });
        expect(res.statusCode, `${method} ${url}`).toBe(403);
      }
    } finally {
      await app.close();
      db.close();
    }
  });
});

describe("0022 migration", () => {
  it("applies to a fresh pre-0022 database and leaves both tables empty", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "cashier-0022-"));
    try {
      // Build the schema from migration files only: no real shop data is read.
      const db = openDb(path.join(dir, "cashier.db"));
      db.exec(
        "CREATE TABLE _migrations (name TEXT PRIMARY KEY, applied_at TEXT NOT NULL DEFAULT (datetime('now')))",
      );
      for (const file of fs
        .readdirSync(migrationsDir())
        .filter((name) => name.endsWith(".sql"))
        .sort()) {
        if (file >= "0022_recurring_expenses.sql") break;
        db.exec(fs.readFileSync(path.join(migrationsDir(), file), "utf8"));
        db.prepare("INSERT INTO _migrations(name) VALUES (?)").run(file);
      }
      expect(migrate(db)).toContain("0022_recurring_expenses.sql");
      const appliedNames = (
        db.prepare("SELECT name FROM _migrations").all() as { name: string }[]
      ).map((row) => row.name);
      expect(appliedNames).toContain("0022_recurring_expenses.sql");
      for (const table of ["recurring_expenses", "recurring_expense_payments"]) {
        expect(
          db.prepare("SELECT COUNT(*) n FROM sqlite_master WHERE type='table' AND name=?").get(table),
        ).toMatchObject({ n: 1 });
        expect((db.prepare(`SELECT COUNT(*) n FROM ${table}`).get() as { n: number }).n).toBe(0);
      }
      db.close();
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});
