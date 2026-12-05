import { describe, expect, it } from "vitest";
import type { Db } from "../src/db/index.js";
import { freshDb } from "../src/testUtils.js";
import { getStatement } from "../src/services/accountsService.js";
import { getCashReport, resolvePeriod, type CashReport } from "../src/services/reportsService.js";

function tx(
  db: Db,
  code: string,
  direction: "in" | "out",
  amount: number,
  kind: string,
  at: string,
): void {
  const acc = db.prepare("SELECT id FROM accounts WHERE code = ?").get(code) as
    | { id: number }
    | undefined;
  if (!acc) throw new Error(`no account ${code}`);
  db.prepare(
    "INSERT INTO transactions(account_id, direction, amount, kind, at) VALUES (?, ?, ?, ?, ?)",
  ).run(acc.id, direction, amount, kind, at);
}

function account(report: CashReport, code: string) {
  const found = report.accounts.find((a) => a.code === code);
  if (!found) throw new Error(`account ${code} missing from report`);
  return found;
}

// Cairo is UTC+2 in December: Cairo 2026-12-05 = [2026-12-04 22:00, 2026-12-05 22:00) UTC.
function seed(db: Db): void {
  tx(db, "shop", "in", 1000, "sale", "2026-12-04 10:00:00");
  tx(db, "shop", "in", 300, "sale", "2026-12-04 21:30:00"); // Cairo Dec 4 23:30: opening
  tx(db, "shop", "in", 5000, "sale", "2026-12-05 08:00:00");
  tx(db, "shop", "out", 1500, "expense", "2026-12-05 09:00:00");
  tx(db, "shop", "out", 2000, "transfer", "2026-12-05 20:00:00");
  tx(db, "main", "in", 2000, "transfer", "2026-12-05 20:00:00");
  tx(db, "shop", "in", 700, "sale", "2026-12-05 22:30:00"); // Cairo Dec 6: after the period
}

describe("getCashReport", () => {
  it("builds balances and movements for the Cairo-day period", () => {
    const db = freshDb();
    seed(db);
    const report = getCashReport(db, resolvePeriod("2026-12-05", "2026-12-05"));

    expect(account(report, "shop")).toMatchObject({
      opening_balance: 1300,
      total_in: 5000,
      total_out: 3500,
      closing_balance: 2800,
    });
    expect(account(report, "main")).toMatchObject({
      opening_balance: 0,
      total_in: 2000,
      total_out: 0,
      closing_balance: 2000,
    });
    expect(report.by_kind).toEqual([
      { kind: "expense", in_total: 0, in_count: 0, out_total: 1500, out_count: 1 },
      { kind: "sale", in_total: 5000, in_count: 1, out_total: 0, out_count: 0 },
      { kind: "transfer", in_total: 2000, in_count: 1, out_total: 2000, out_count: 1 },
    ]);
    expect(report.totals).toEqual({
      opening_balance: 1300,
      closing_balance: 4800,
      external_in: 5000,
      external_out: 1500,
      transfers_in: 2000,
      transfers_out: 2000,
    });
    db.close();
  });

  it("opening and closing match the accounts statement", () => {
    const db = freshDb();
    seed(db);
    const report = getCashReport(db, resolvePeriod("2026-12-05", "2026-12-05"));
    for (const code of ["shop", "main"]) {
      const statement = getStatement(db, code, { date: "2026-12-05" });
      expect(account(report, code).opening_balance).toBe(statement.opening_balance);
      expect(account(report, code).closing_balance).toBe(statement.closing_balance);
    }
    db.close();
  });

  it("returns zeros on an empty ledger and hides an inactive empty account", () => {
    const db = freshDb();
    db.prepare("UPDATE accounts SET is_active = 0 WHERE code = 'services'").run();
    const report = getCashReport(db, resolvePeriod("2026-12-01", "2026-12-05"));
    expect(report.accounts.some((a) => a.code === "services")).toBe(false);
    expect(report.by_kind).toEqual([]);
    expect(report.totals).toEqual({
      opening_balance: 0,
      closing_balance: 0,
      external_in: 0,
      external_out: 0,
      transfers_in: 0,
      transfers_out: 0,
    });
    db.close();
  });
});
