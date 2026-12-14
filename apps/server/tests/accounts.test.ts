import Fastify from "fastify";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { ZodError } from "zod";
import { activityQuerySchema } from "@cashier/shared";
import { migrate, openDb, type Db } from "../src/db/index.js";
import { AppError, Errors } from "../src/errors.js";
import { registerAccountsRoutes } from "../src/routes/accountsRoutes.js";
import { cairoDate, cairoDayRange } from "../src/services/cairoTime.js";
import * as svc from "../src/services/accountsService.js";

let db: Db;
beforeEach(() => {
  db = openDb(":memory:");
  migrate(db);
});
afterEach(() => db.close());

const idOf = (code: string) => (db.prepare("SELECT id FROM accounts WHERE code = ?").get(code) as { id: number }).id;
const balance = (code: string) =>
  (db.prepare("SELECT COALESCE(SUM(CASE direction WHEN 'in' THEN amount ELSE -amount END), 0) AS n FROM transactions WHERE account_id = ?").get(idOf(code)) as { n: number }).n;
function tx(code: string, direction: "in" | "out", amount: number, kind = "sale", at = "2026-11-21 10:00:00") {
  db.prepare("INSERT INTO transactions(account_id, direction, amount, kind, at) VALUES (?,?,?,?,?)").run(idOf(code), direction, amount, kind, at);
}
const codeOf = (fn: () => unknown): string => {
  try {
    fn();
  } catch (e) {
    return e instanceof AppError ? e.code : String(e);
  }
  return "NO_ERROR";
};
const categoryId = (name: string) => (db.prepare("SELECT id FROM expense_categories WHERE name = ?").get(name) as { id: number }).id;
const lastTxId = (code: string) => (db.prepare("SELECT COALESCE(MAX(id),0) AS n FROM transactions WHERE account_id=?").get(idOf(code)) as { n: number }).n;
const NOW = new Date("2026-11-21T18:00:00Z"); // 20:00 in Cairo
const staff = { isOwner: false, now: NOW };
const owner = { isOwner: true, now: NOW };

describe("Cairo calendar days", () => {
  it("a UTC evening can already be the next Cairo day", () => {
    expect(cairoDate(new Date("2026-11-21T21:59:00Z"))).toBe("2026-11-21");
    expect(cairoDate(new Date("2026-11-21T22:00:00Z"))).toBe("2026-11-22");
  });
  it("winter is UTC+2, summer is UTC+3", () => {
    expect(cairoDayRange("2026-11-21")).toEqual({ from: "2026-11-20 22:00:00", to: "2026-11-21 22:00:00" });
    expect(cairoDayRange("2026-07-01")).toEqual({ from: "2026-06-30 21:00:00", to: "2026-07-01 21:00:00" });
  });
  it("the DST day has no midnight but still has a correct start", () => {
    const r = cairoDayRange("2026-04-24"); // Egypt moves clocks forward at 00:00 on the last Friday of April
    expect(r.from).toBe("2026-04-23 22:00:00");
    expect(r.to).toBe("2026-04-24 21:00:00");
  });
});

describe("balances and ledger", () => {
  it("each cashbox balance is the sum of its own transactions", () => {
    tx("shop", "in", 100_000);
    tx("shop", "out", 30_000, "purchase");
    tx("repair", "in", 50_000, "repair_deposit");
    const accounts = svc.getAccounts(db);
    expect(accounts.find((a) => a.code === "shop")?.balance).toBe(70_000);
    expect(accounts.find((a) => a.code === "repair")?.balance).toBe(50_000);
  });
  it("ledger is paginated newest first with a true running balance on every page", () => {
    tx("shop", "in", 1000, "sale", "2026-11-21 08:00:00");
    tx("shop", "in", 2000, "sale", "2026-11-21 09:00:00");
    tx("shop", "out", 500, "purchase", "2026-11-21 10:00:00");
    const page1 = svc.getLedger(db, "shop", { page: 1, pageSize: 2 });
    expect(page1.total).toBe(3);
    expect(page1.items.map((r) => r.balance_after)).toEqual([2500, 3000]);
    const page2 = svc.getLedger(db, "shop", { page: 2, pageSize: 2 });
    expect(page2.items.map((r) => r.balance_after)).toEqual([1000]);
    const onlyOut = svc.getLedger(db, "shop", { page: 1, pageSize: 25, kind: "purchase" });
    expect(onlyOut.items).toHaveLength(1);
    expect(onlyOut.items[0]?.balance_after).toBe(2500); // still the account balance at that moment
  });
  it("filters by Cairo date", () => {
    tx("shop", "in", 100, "sale", "2026-11-20 21:59:59"); // 23:59 on the 20th in Cairo
    tx("shop", "in", 200, "sale", "2026-11-20 22:00:00"); // 00:00 on the 21st
    const day = svc.getLedger(db, "shop", { page: 1, pageSize: 25, from: "2026-11-21", to: "2026-11-21" });
    expect(day.items.map((r) => r.amount)).toEqual([200]);
  });
  it("unknown cashbox is an error, not an empty list", () => {
    expect(codeOf(() => svc.getLedger(db, "nope", { page: 1, pageSize: 25 }))).toBe("ACCOUNT_MISSING");
  });
});

describe("expenses and adjustments", () => {
  it("an expense is a cash OUT row on the chosen cashbox", () => {
    tx("shop", "in", 100_000);
    const r = svc.addExpense(db, { account: "shop", category_id: categoryId("كهرباء"), amount: 25_000 }, {});
    expect(r.balance).toBe(75_000);
    const row = db.prepare("SELECT direction, kind, description FROM transactions WHERE id = ?").get(r.id) as Record<string, string>;
    expect(row).toEqual({ direction: "out", kind: "expense", description: "كهرباء" });
  });
  it("salaries are posted with kind 'salary'", () => {
    const r = svc.addExpense(db, { account: "shop", category_id: categoryId("مرتبات"), amount: 500_000, description: "مرتب أحمد" }, {});
    expect((db.prepare("SELECT kind FROM transactions WHERE id = ?").get(r.id) as { kind: string }).kind).toBe("salary");
  });
  it("unknown category is rejected and nothing is written", () => {
    expect(codeOf(() => svc.addExpense(db, { account: "shop", category_id: 999, amount: 100 }, {}))).toBe("EXPENSE_CATEGORY_NOT_FOUND");
    expect((db.prepare("SELECT COUNT(*) AS n FROM transactions").get() as { n: number }).n).toBe(0);
  });
  it("a staff cashier may post only ordinary shop/repair expenses", () => {
    const cashier = { isOwner: false, isStaff: true };
    expect(codeOf(() => svc.addExpense(db, { account: "main", category_id: categoryId("كهرباء"), amount: 100 }, cashier))).toBe("OWNER_ONLY_OPERATION");
    expect(codeOf(() => svc.addExpense(db, { account: "shop", category_id: categoryId("مرتبات"), amount: 100 }, cashier))).toBe("EXPENSE_CATEGORY_OWNER_ONLY");
    for (const name of ["إيجار", "إنترنت", "مرتبات", "مسحوبات المالك"])
      expect(codeOf(() => svc.addExpense(db, { account: "shop", category_id: categoryId(name), amount: 100 }, cashier))).toBe("EXPENSE_CATEGORY_OWNER_ONLY");
    expect(codeOf(() => svc.addExpense(db, { account: "shop", category_id: categoryId("كهرباء"), amount: 100 }, cashier, { type: "recurring_expense", id: 1 }))).toBe("OWNER_ONLY_OPERATION");
    expect(svc.getExpenseCategories(db, cashier).map((c) => c.name).sort()).toEqual(["كهرباء", "متنوعة"]);
    expect((db.prepare("SELECT COUNT(*) AS n FROM transactions").get() as { n: number }).n).toBe(0);
    const ok = svc.addExpense(db, { account: "shop", category_id: categoryId("كهرباء"), amount: 100 }, cashier);
    expect(ok.balance).toBe(-100);
  });
  it("manual adjustment moves the balance in the requested direction and is audited", () => {
    svc.addAdjustment(db, { account: "shop", direction: "in", amount: 200_000, reason: "رصيد افتتاحي" }, { deviceName: "كاشير" });
    expect(balance("shop")).toBe(200_000);
    const log = db.prepare("SELECT action, device_name FROM audit_log").get() as Record<string, string>;
    expect(log).toEqual({ action: "account.adjustment", device_name: "كاشير" });
  });
});

describe("owner draws and low-balance warnings (step 5)", () => {
  const owner = { isOwner: true, deviceName: "المالك" };
  const drawId = () =>
    (db.prepare("SELECT id FROM expense_categories WHERE name = 'مسحوبات المالك'").get() as { id: number }).id;

  it("only the owner-draw category is excluded from profit", () => {
    const rows = db.prepare("SELECT name, affects_profit FROM expense_categories ORDER BY id").all() as Array<{
      name: string;
      affects_profit: number;
    }>;
    expect(rows.filter((r) => r.affects_profit === 0).map((r) => r.name)).toEqual(["مسحوبات المالك"]);
    expect(rows.filter((r) => r.name !== "مسحوبات المالك").every((r) => r.affects_profit === 1)).toBe(true);
  });

  it("staff never see owner draws and cannot create one", () => {
    expect(svc.getExpenseCategories(db, {}).some((c) => c.name === "مسحوبات المالك")).toBe(false);
    expect(svc.getExpenseCategories(db, owner).some((c) => c.name === "مسحوبات المالك")).toBe(true);
    expect(codeOf(() => svc.addExpense(db, { account: "shop", category_id: drawId(), amount: 100 }, {}))).toBe("OWNER_REQUIRED");
    expect((db.prepare("SELECT COUNT(*) AS n FROM transactions").get() as { n: number }).n).toBe(0);
    const made = svc.addExpense(db, { account: "shop", category_id: drawId(), amount: 100 }, owner);
    expect((db.prepare("SELECT kind FROM transactions WHERE id = ?").get(made.id) as { kind: string }).kind).toBe("expense");
  });

  it("an expense from the main safe warns SAFE_LOW but still posts", () => {
    const made = svc.addExpense(db, { account: "main", category_id: categoryId("كهرباء"), amount: 100 }, owner);
    expect(made.warning).toEqual({
      code: "SAFE_LOW",
      message_ar: "رصيد الخزنة الرئيسية أقل من المبلغ",
    });
    expect(balance("main")).toBe(-100);
  });

  it("a transfer out of the main safe warns SAFE_LOW but still posts", () => {
    const moved = svc.addTransfer(db, { from: "main", to: "shop", amount: 100 }, owner);
    expect(moved.warning?.code).toBe("SAFE_LOW");
    expect(balance("main")).toBe(-100);
    expect(balance("shop")).toBe(100);
  });
});

describe("daily closing", () => {
  // The first-ever closing sets the opening balance; later tests need a second day to exercise shortages.
  const nextDay = { isOwner: false, now: new Date("2026-11-22T18:00:00Z") };
  const openFirst = (code = "shop") =>
    svc.createClosing(db, { account: code, last_tx_id: lastTxId(code), actual_cash: balance(code) }, staff);

  it("exact count: no adjustment, nothing for the owner to review", () => {
    tx("shop", "in", 100_000);
    const c = svc.createClosing(db, { account: "shop", last_tx_id: lastTxId("shop"), actual_cash: 100_000 }, staff);
    expect(c.result).toBeNull();
    expect(c.difference).toBeNull();
    expect(c.actual_cash).toBe(100_000);
    expect(c.reviewed_at).not.toBeNull();
    expect(db.prepare("SELECT COUNT(*) AS n FROM transactions WHERE kind = 'adjustment'").get()).toEqual({ n: 0 });
    expect(svc.getClosingAlerts(db).count).toBe(0);
  });

  it("shortage needs a reason; with a reason it is posted as cash OUT and the owner is alerted", () => {
    tx("shop", "in", 100_000);
    openFirst();
    expect(codeOf(() => svc.createClosing(db, { account: "shop", last_tx_id: lastTxId("shop"), actual_cash: 95_000 }, nextDay))).toBe("CLOSING_REASON_REQUIRED");
    expect(db.prepare("SELECT COUNT(*) AS n FROM daily_closings").get()).toEqual({ n: 1 }); // rolled back

    const c = svc.createClosing(db, { account: "shop", last_tx_id: lastTxId("shop"), actual_cash: 95_000, reason: "رد فكة لزبون" }, nextDay);
    expect(c).toMatchObject({ result: null, expected_cash: null, actual_cash: 95_000, difference: null, closed_by_owner: false, reviewed_at: null });
    expect(balance("shop")).toBe(95_000); // system now equals the drawer
    const adj = db.prepare("SELECT direction, amount, kind, ref_type, ref_id FROM transactions WHERE kind = 'adjustment'").get();
    expect(adj).toEqual({ direction: "out", amount: 5_000, kind: "adjustment", ref_type: "cash_shortage", ref_id: c.id });

    const alerts = svc.getClosingAlerts(db);
    expect(alerts.count).toBe(1);
    expect(alerts.items[0]).toMatchObject({ id: c.id, result: "shortage", notes: "رد فكة لزبون" });
  });

  it("surplus is accepted without a reason, posted as cash IN, and still alerts the owner", () => {
    tx("shop", "in", 100_000);
    openFirst();
    const c = svc.createClosing(db, { account: "shop", last_tx_id: lastTxId("shop"), actual_cash: 100_700 }, nextDay);
    expect(c).toMatchObject({ result: null, difference: null, notes: null, actual_cash: 100_700 });
    expect(balance("shop")).toBe(100_700);
    expect(db.prepare("SELECT direction FROM transactions WHERE kind = 'adjustment'").get()).toEqual({ direction: "in" });
    expect(svc.getClosingAlerts(db).count).toBe(1);
  });

  it("owner reviewing clears the alert, and the review is audited once", () => {
    tx("shop", "in", 100_000);
    openFirst();
    const c = svc.createClosing(db, { account: "shop", last_tx_id: lastTxId("shop"), actual_cash: 99_000, reason: "x y z" }, nextDay);
    const reviewed = svc.reviewClosing(db, c.id, "تم التأكد", { deviceName: "المالك" });
    expect(reviewed.reviewed_at).not.toBeNull();
    expect(svc.getClosingAlerts(db).count).toBe(0);
    svc.reviewClosing(db, c.id, undefined, {}); // idempotent
    expect((db.prepare("SELECT COUNT(*) AS n FROM audit_log WHERE action = 'closing.review'").get() as { n: number }).n).toBe(1);
    expect(codeOf(() => svc.reviewClosing(db, 999, undefined, {}))).toBe("CLOSING_NOT_FOUND");
  });

  it("when the owner closes, a difference is recorded but is not an alert; shortage still needs a reason", () => {
    tx("shop", "in", 100_000);
    openFirst();
    const ownerNextDay = { isOwner: true, now: nextDay.now };
    expect(codeOf(() => svc.createClosing(db, { account: "shop", last_tx_id: lastTxId("shop"), actual_cash: 90_000 }, ownerNextDay))).toBe("CLOSING_REASON_REQUIRED");
    const c = svc.createClosing(db, { account: "shop", last_tx_id: lastTxId("shop"), actual_cash: 90_000, reason: "سحب المالك" }, ownerNextDay);
    expect(c.closed_by_owner).toBe(true);
    expect(svc.getClosingAlerts(db).count).toBe(0);
  });

  it("one closing per cashbox per Cairo day; the other cashbox and the next day are independent", () => {
    tx("shop", "in", 10_000);
    tx("repair", "in", 5_000, "repair_deposit");
    svc.createClosing(db, { account: "shop", last_tx_id: lastTxId("shop"), actual_cash: 10_000 }, staff);
    expect(codeOf(() => svc.createClosing(db, { account: "shop", last_tx_id: lastTxId("shop"), actual_cash: 10_000 }, staff))).toBe("CLOSING_ALREADY_DONE");
    expect(svc.createClosing(db, { account: "repair", last_tx_id: lastTxId("repair"), actual_cash: 5_000 }, staff).result).toBeNull();
    // 22:30 UTC is already 00:30 on the next Cairo day
    const nextDay = { isOwner: false, now: new Date("2026-11-21T22:30:00Z") };
    expect(svc.createClosing(db, { account: "shop", last_tx_id: lastTxId("shop"), actual_cash: 10_000 }, nextDay).closing_date).toBe("2026-11-22");
  });

  it("a carried difference does not repeat: tomorrow starts from the real drawer", () => {
    tx("shop", "in", 100_000);
    svc.createClosing(db, { account: "shop", last_tx_id: lastTxId("shop"), actual_cash: 98_000, reason: "فرق عد" }, staff);
    const nextDay = { isOwner: false, now: new Date("2026-11-22T18:00:00Z") };
    expect(svc.createClosing(db, { account: "shop", last_tx_id: lastTxId("shop"), actual_cash: 98_000 }, nextDay).result).toBeNull();
  });

  it("staff do not see the expected amount before counting; the owner does, with the day summary", () => {
    tx("shop", "in", 80_000, "sale", "2026-11-20 21:00:00"); // previous Cairo day
    tx("shop", "in", 30_000, "sale", "2026-11-21 08:00:00");
    tx("shop", "out", 10_000, "purchase", "2026-11-21 09:00:00");
    const forStaff = svc.getClosingStatus(db, staff).accounts.find((a) => a.code === "shop") as Record<string, unknown>;
    expect(forStaff.closed).toBe(false);
    expect(forStaff).not.toHaveProperty("expected_cash");
    expect(forStaff).not.toHaveProperty("day");
    const forOwner = svc.getClosingStatus(db, owner).accounts.find((a) => a.code === "shop") as Record<string, any>;
    expect(forOwner.expected_cash).toBe(100_000);
    expect(forOwner.day).toMatchObject({ opening_balance: 80_000, total_in: 30_000, total_out: 10_000 });
  });

  it("closing is audited with who/what/why", () => {
    tx("shop", "in", 1_000);
    openFirst();
    svc.createClosing(db, { account: "shop", last_tx_id: lastTxId("shop"), actual_cash: 500, reason: "سبب" }, { ...nextDay, deviceName: "كاشير" });
    const log = db.prepare("SELECT action, device_name, after_json FROM audit_log WHERE action = 'closing.difference'").get() as Record<string, string>;
    expect(log.action).toBe("closing.difference");
    expect(log.device_name).toBe("كاشير");
    expect(JSON.parse(log.after_json!)).toMatchObject({ expected_cash: 1_000, actual_cash: 500, difference: -500, reason: "سبب" });
  });
});

describe("live activity feed", () => {
  it("returns newest rows across accounts, capped by limit and cursors by id", () => {
    tx("shop", "in", 1_000, "sale", "2026-11-21 08:00:00");
    tx("repair", "in", 2_000, "repair_deposit", "2026-11-21 09:00:00");
    tx("shop", "out", 500, "purchase", "2026-11-21 10:00:00");
    const all = svc.getActivity(db, { limit: 50 });
    expect(all.items.map((r) => r.id)).toEqual([3, 2, 1]);
    expect(all.items[0]).toMatchObject({
      account_code: "shop",
      account_name: "خزنة المحل",
      direction: "out",
      amount: 500,
      kind: "purchase",
    });
    expect(svc.getActivity(db, { limit: 50, after_id: 1 }).items.map((r) => r.id)).toEqual([3, 2]);
    expect(svc.getActivity(db, { limit: 50, account: "repair" }).items.map((r) => r.id)).toEqual([2]);
    expect(codeOf(() => svc.getActivity(db, { limit: 50, account: "nope" }))).toBe("ACCOUNT_MISSING");
  });

  it("never returns more than 50 rows even when asked for more", () => {
    for (let i = 0; i < 55; i++) tx("shop", "in", i + 1);
    const query = activityQuerySchema.parse({ limit: "100" });
    expect(query.limit).toBe(50);
    expect(svc.getActivity(db, query).items).toHaveLength(50);
  });
});

describe("main-safe counts", () => {
  const day2 = { isOwner: true, now: new Date("2026-11-22T18:00:00Z") };
  const day3 = { isOwner: true, now: new Date("2026-11-23T18:00:00Z") };

  it("first count is an opening balance: no reason, no alert, and denominations are stored", () => {
    const denominations = { v: 2 as const, counts: { "20000": { packs: 0, loose: 20 }, "10000": { packs: 0, loose: 0 }, "5000": { packs: 0, loose: 1 }, "2000": { packs: 0, loose: 0 }, "1000": { packs: 0, loose: 0 }, "500": { packs: 0, loose: 0 }, "100": { packs: 0, loose: 0 }, "50": { packs: 0, loose: 0 }, "25": { packs: 0, loose: 0 } } };
    const c = svc.countMainSafe(
      db,
      { denominations },
      { isOwner: true, now: NOW, deviceName: "المالك" },
    );
    expect(c).toMatchObject({ is_opening: true, result: "surplus", difference: 405_000, actual_cash: 405_000 });
    const adj = db.prepare("SELECT kind, ref_type, direction, amount, business_unit FROM transactions").get();
    expect(adj).toEqual({
      kind: "adjustment",
      ref_type: "opening_balance",
      direction: "in",
      amount: 405_000,
      business_unit: "shop",
    });
    expect(svc.getClosingAlerts(db).count).toBe(0);
    const row = db.prepare("SELECT denominations FROM safe_counts WHERE id = ?").get(c.id) as { denominations: string };
    expect(JSON.parse(row.denominations)).toEqual(denominations);
  });

  it("later shortages need a reason and post cash_shortage / cash_surplus on main", () => {
    svc.countMainSafe(db, { actual_cash: 100_000 }, { isOwner: true, now: NOW });
    expect(codeOf(() => svc.countMainSafe(db, { actual_cash: 90_000 }, day2))).toBe("CLOSING_REASON_REQUIRED");
    expect(db.prepare("SELECT COUNT(*) AS n FROM safe_counts").get()).toEqual({ n: 1 }); // rolled back

    const shortage = svc.countMainSafe(db, { actual_cash: 90_000, reason: "سحب فكة" }, day2);
    expect(shortage).toMatchObject({ is_opening: false, result: "shortage", difference: -10_000 });
    const shortAdj = db.prepare("SELECT ref_type, direction, amount FROM transactions WHERE ref_id = ?").get(shortage.id);
    expect(shortAdj).toEqual({ ref_type: "cash_shortage", direction: "out", amount: 10_000 });
    expect(balance("main")).toBe(90_000);

    const surplus = svc.countMainSafe(db, { actual_cash: 92_000 }, day3);
    expect(surplus).toMatchObject({ result: "surplus", difference: 2_000 });
    const surplusAdj = db.prepare("SELECT ref_type, direction, amount FROM transactions WHERE ref_id = ?").get(surplus.id);
    expect(surplusAdj).toEqual({ ref_type: "cash_surplus", direction: "in", amount: 2_000 });
    expect(balance("main")).toBe(92_000);
    expect(codeOf(() => svc.countMainSafe(db, { actual_cash: 1 }, staff))).toBe("OWNER_REQUIRED");
  });

  it("staff responses contain no main-safe numbers at all", () => {
    tx("main", "in", 500_000);
    const staffStatus = svc.getClosingStatus(db, staff) as Record<string, unknown>;
    expect(staffStatus).not.toHaveProperty("main");
    expect(staffStatus).not.toHaveProperty("deposits");
    expect(JSON.stringify(staffStatus)).not.toContain("500000");
    const ownerStatus = svc.getClosingStatus(db, owner) as Record<string, any>;
    expect(ownerStatus.main).toMatchObject({
      code: "main",
      balance: 500_000,
      is_first: true,
      deposits_since_count: { count: 0, total: 0 },
    });
  });
});

describe("numbered deposit slips", () => {
  it("numbers slips without gaps and links each one to both transfer rows", () => {
    tx("shop", "in", 100_000);
    const made = [1, 2, 3].map(() =>
      svc.addDrawerDeposit(db, { from: "shop", amount: 1_000 }, { deviceName: "كاشير" }),
    );
    expect(made.map((d) => d.number)).toEqual([1, 2, 3]);
    expect(made.every((d) => !("balance" in d))).toBe(true);
    expect((db.prepare("SELECT last_value FROM counters WHERE name = 'deposit'").get() as { last_value: number }).last_value).toBe(3);
    const slips = db.prepare("SELECT number, out_tx_id, in_tx_id FROM cash_deposits ORDER BY number").all();
    expect(slips).toHaveLength(3);
    for (const slip of slips as Array<{ out_tx_id: number; in_tx_id: number }>) {
      expect(db.prepare("SELECT COUNT(*) AS n FROM transactions WHERE id IN (?, ?)").get(slip.out_tx_id, slip.in_tx_id)).toEqual({ n: 2 });
    }
    expect(balance("shop")).toBe(97_000);
    expect(balance("main")).toBe(3_000);
  });

  it("rejects a deposit above the drawer balance without writing a slip or moving money", () => {
    tx("shop", "in", 1_000);
    expect(codeOf(() => svc.addDrawerDeposit(db, { from: "shop", amount: 1_001 }, {}))).toBe("DEPOSIT_EXCEEDS_DRAWER");
    expect(db.prepare("SELECT COUNT(*) AS n FROM cash_deposits").get()).toEqual({ n: 0 });
    expect((db.prepare("SELECT last_value FROM counters WHERE name = 'deposit'").get() as { last_value: number }).last_value).toBe(0);
    expect(db.prepare("SELECT COUNT(*) AS n FROM transactions").get()).toEqual({ n: 1 });
  });

  it("a failure after the transfer still leaves neither slip nor transactions", () => {
    tx("shop", "in", 1_000);
    db.prepare("DELETE FROM counters WHERE name = 'deposit'").run();
    expect(() => svc.addDrawerDeposit(db, { from: "shop", amount: 500 }, {})).toThrow();
    expect(db.prepare("SELECT COUNT(*) AS n FROM cash_deposits").get()).toEqual({ n: 0 });
    expect(db.prepare("SELECT COUNT(*) AS n FROM transactions").get()).toEqual({ n: 1 }); // only the original cash-in
  });

  it("a failure between the transfer rows and the slip rolls back everything, including the counter", () => {
    tx("shop", "in", 1_000);
    db.exec(
      "CREATE TRIGGER fail_before_slip BEFORE INSERT ON cash_deposits BEGIN SELECT RAISE(ABORT, 'simulated slip failure'); END",
    );
    expect(() => svc.addDrawerDeposit(db, { from: "shop", amount: 500 }, {})).toThrow();
    expect(db.prepare("SELECT COUNT(*) AS n FROM cash_deposits").get()).toEqual({ n: 0 });
    expect(db.prepare("SELECT COUNT(*) AS n FROM transactions").get()).toEqual({ n: 1 }); // only the original cash-in
    expect((db.prepare("SELECT last_value FROM counters WHERE name = 'deposit'").get() as { last_value: number }).last_value).toBe(0);
    expect(balance("shop")).toBe(1_000);
    expect(balance("main")).toBe(0);
  });

  it("services is owner-only; the owner can deposit it and staff cannot", () => {
    tx("services", "in", 5_000);
    expect(codeOf(() => svc.addDrawerDeposit(db, { from: "services", amount: 100 }, staff))).toBe("OWNER_REQUIRED");
    const slip = svc.addDrawerDeposit(db, { from: "services", amount: 2_000 }, owner);
    expect(slip).toMatchObject({ from: "services", amount: 2_000, number: 1 });
    expect(balance("services")).toBe(3_000);
  });
});

describe("HTTP access rules and validation", () => {
  async function server() {
    const app = Fastify();
    app.setErrorHandler((err, _req, reply) => {
      if (err instanceof AppError) return reply.status(err.status).send({ code: err.code, message_ar: err.messageAr });
      if (err instanceof ZodError) return reply.status(400).send({ code: "VALIDATION", message_ar: err.issues[0]?.message });
      return reply.status(500).send({ code: "INTERNAL" });
    });
    const isOwner = (req: { headers: Record<string, unknown> }) => req.headers["x-owner-token"] === "owner";
    registerAccountsRoutes(app, {
      db,
      requireOwner: async (req) => {
        if (!isOwner(req)) throw Errors.ownerRequired();
      },
      requireDebts: async (req) => {
        if (!isOwner(req)) throw Errors.ownerRequired();
      },
      canViewSupplierBalances: (req) => isOwner(req),
      requireExpense: async (req) => {
        if (!isOwner(req)) throw Errors.ownerRequired();
      },
      isOwner,
      isOwnerSession: isOwner,
      isStaff: () => false,
      deviceName: () => "اختبار",
    });
    return app;
  }
  const ownerHeader = { "x-owner-token": "owner" };

  it("money screens need the owner; closing does not", async () => {
    const app = await server();
    for (const [method, url] of [
      ["GET", "/api/v1/accounts"],
      ["GET", "/api/v1/accounts/shop/transactions"],
      ["GET", "/api/v1/accounts/activity?limit=1"],
      ["GET", "/api/v1/accounts/closings"],
      ["GET", "/api/v1/accounts/closings/alerts"],
      ["GET", "/api/v1/accounts/deposits"],
      ["POST", "/api/v1/accounts/expenses"],
      ["POST", "/api/v1/accounts/adjustments"],
      ["POST", "/api/v1/accounts/main/count"],
      ["POST", "/api/v1/accounts/owner/deposits"],
      ["POST", "/api/v1/accounts/closings/1/review"],
    ] as const) {
      const r = await app.inject({ method, url, payload: {} });
      expect(r.statusCode, `${method} ${url}`).toBe(403);
    }
    expect((await app.inject({ method: "GET", url: "/api/v1/accounts/closing/today" })).statusCode).toBe(200);
    tx("shop", "in", 1_000);
    const closed = await app.inject({ method: "POST", url: "/api/v1/accounts/closings", payload: { account: "shop", last_tx_id: lastTxId("shop"), actual_cash: 1_000 } });
    expect(closed.statusCode).toBe(201);
    await app.close();
  });

  it("rejects floats, zero, negatives and unknown cashboxes with Arabic messages", async () => {
    const app = await server();
    const bad = (payload: Record<string, unknown>) =>
      app.inject({ method: "POST", url: "/api/v1/accounts/expenses", headers: ownerHeader, payload: { account: "shop", category_id: 1, amount: 100, ...payload } });
    for (const amount of [0, -5, 10.5, "100"]) expect((await bad({ amount })).statusCode).toBe(400);
    expect((await bad({ account: "bank" })).json().message_ar).toBe("الخزنة غير صحيحة");
    const neg = await app.inject({ method: "POST", url: "/api/v1/accounts/closings", payload: { account: "shop", last_tx_id: lastTxId("shop"), actual_cash: -1 } });
    expect(neg.statusCode).toBe(400);
    expect((await bad({})).statusCode).toBe(201);
    await app.close();
  });

  it("shortage without a reason is a 400 with a clear message", async () => {
    const app = await server();
    tx("shop", "in", 5_000);
    svc.createClosing(db, { account: "shop", last_tx_id: lastTxId("shop"), actual_cash: 5_000 }, staff);
    const r = await app.inject({ method: "POST", url: "/api/v1/accounts/closings", payload: { account: "shop", last_tx_id: lastTxId("shop"), actual_cash: 4_000, reason: "   " } });
    expect(r.statusCode).toBe(400);
    expect(r.json().code).toBe("CLOSING_REASON_REQUIRED");
    await app.close();
  });

  it("keeps services deposits owner-only through HTTP", async () => {
    const app = await server();
    tx("services", "in", 5_000);
    const staffTry = await app.inject({
      method: "POST",
      url: "/api/v1/accounts/deposits",
      payload: { from: "services", amount: 100 },
    });
    expect(staffTry.statusCode).toBe(400);

    const ownerTry = await app.inject({
      method: "POST",
      url: "/api/v1/accounts/owner/deposits",
      headers: ownerHeader,
      payload: { from: "services", amount: 100 },
    });
    expect(ownerTry.statusCode).toBe(201);
    expect(ownerTry.json()).toMatchObject({ from: "services", amount: 100, number: 1 });
    expect(ownerTry.json()).not.toHaveProperty("balance");
    await app.close();
  });

  it("serves the activity feed with after_id and account filters", async () => {
    const app = await server();
    tx("shop", "in", 1_000);
    tx("repair", "in", 2_000, "repair_deposit");
    const r = await app.inject({
      method: "GET",
      url: "/api/v1/accounts/activity?limit=100&after_id=1&account=repair",
      headers: ownerHeader,
    });
    expect(r.statusCode).toBe(200);
    expect(r.json().items).toHaveLength(1);
    expect(r.json().items[0]).toMatchObject({ id: 2, account_code: "repair", amount: 2_000 });
    await app.close();
  });
});
