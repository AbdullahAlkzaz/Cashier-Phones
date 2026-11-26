import Fastify from "fastify";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { ZodError } from "zod";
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
  it("manual adjustment moves the balance in the requested direction and is audited", () => {
    svc.addAdjustment(db, { account: "shop", direction: "in", amount: 200_000, reason: "رصيد افتتاحي" }, { deviceName: "كاشير" });
    expect(balance("shop")).toBe(200_000);
    const log = db.prepare("SELECT action, device_name FROM audit_log").get() as Record<string, string>;
    expect(log).toEqual({ action: "account.adjustment", device_name: "كاشير" });
  });
});

describe("daily closing", () => {
  // The first-ever closing sets the opening balance; later tests need a second day to exercise shortages.
  const nextDay = { isOwner: false, now: new Date("2026-11-22T18:00:00Z") };
  const openFirst = (code = "shop") =>
    svc.createClosing(db, { account: code, actual_cash: balance(code) }, staff);

  it("exact count: no adjustment, nothing for the owner to review", () => {
    tx("shop", "in", 100_000);
    const c = svc.createClosing(db, { account: "shop", actual_cash: 100_000 }, staff);
    expect(c.result).toBe("balanced");
    expect(c.difference).toBe(0);
    expect(c.reviewed_at).not.toBeNull();
    expect(db.prepare("SELECT COUNT(*) AS n FROM transactions WHERE kind = 'adjustment'").get()).toEqual({ n: 0 });
    expect(svc.getClosingAlerts(db).count).toBe(0);
  });

  it("shortage needs a reason; with a reason it is posted as cash OUT and the owner is alerted", () => {
    tx("shop", "in", 100_000);
    openFirst();
    expect(codeOf(() => svc.createClosing(db, { account: "shop", actual_cash: 95_000 }, nextDay))).toBe("CLOSING_REASON_REQUIRED");
    expect(db.prepare("SELECT COUNT(*) AS n FROM daily_closings").get()).toEqual({ n: 1 }); // rolled back

    const c = svc.createClosing(db, { account: "shop", actual_cash: 95_000, reason: "رد فكة لزبون" }, nextDay);
    expect(c).toMatchObject({ result: "shortage", expected_cash: 100_000, actual_cash: 95_000, difference: -5_000, closed_by_owner: false, reviewed_at: null });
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
    const c = svc.createClosing(db, { account: "shop", actual_cash: 100_700 }, nextDay);
    expect(c).toMatchObject({ result: "surplus", difference: 700, notes: null });
    expect(balance("shop")).toBe(100_700);
    expect(db.prepare("SELECT direction FROM transactions WHERE kind = 'adjustment'").get()).toEqual({ direction: "in" });
    expect(svc.getClosingAlerts(db).count).toBe(1);
  });

  it("owner reviewing clears the alert, and the review is audited once", () => {
    tx("shop", "in", 100_000);
    openFirst();
    const c = svc.createClosing(db, { account: "shop", actual_cash: 99_000, reason: "x y z" }, nextDay);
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
    expect(codeOf(() => svc.createClosing(db, { account: "shop", actual_cash: 90_000 }, ownerNextDay))).toBe("CLOSING_REASON_REQUIRED");
    const c = svc.createClosing(db, { account: "shop", actual_cash: 90_000, reason: "سحب المالك" }, ownerNextDay);
    expect(c.closed_by_owner).toBe(true);
    expect(svc.getClosingAlerts(db).count).toBe(0);
  });

  it("one closing per cashbox per Cairo day; the other cashbox and the next day are independent", () => {
    tx("shop", "in", 10_000);
    tx("repair", "in", 5_000, "repair_deposit");
    svc.createClosing(db, { account: "shop", actual_cash: 10_000 }, staff);
    expect(codeOf(() => svc.createClosing(db, { account: "shop", actual_cash: 10_000 }, staff))).toBe("CLOSING_ALREADY_DONE");
    expect(svc.createClosing(db, { account: "repair", actual_cash: 5_000 }, staff).result).toBe("balanced");
    // 22:30 UTC is already 00:30 on the next Cairo day
    const nextDay = { isOwner: false, now: new Date("2026-11-21T22:30:00Z") };
    expect(svc.createClosing(db, { account: "shop", actual_cash: 10_000 }, nextDay).closing_date).toBe("2026-11-22");
  });

  it("a carried difference does not repeat: tomorrow starts from the real drawer", () => {
    tx("shop", "in", 100_000);
    svc.createClosing(db, { account: "shop", actual_cash: 98_000, reason: "فرق عد" }, staff);
    const nextDay = { isOwner: false, now: new Date("2026-11-22T18:00:00Z") };
    expect(svc.createClosing(db, { account: "shop", actual_cash: 98_000 }, nextDay).result).toBe("balanced");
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
    svc.createClosing(db, { account: "shop", actual_cash: 500, reason: "سبب" }, { ...nextDay, deviceName: "كاشير" });
    const log = db.prepare("SELECT action, device_name, after_json FROM audit_log WHERE action = 'closing.difference'").get() as Record<string, string>;
    expect(log.action).toBe("closing.difference");
    expect(log.device_name).toBe("كاشير");
    expect(JSON.parse(log.after_json!)).toMatchObject({ expected_cash: 1_000, actual_cash: 500, difference: -500, reason: "سبب" });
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
      isOwner,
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
      ["GET", "/api/v1/accounts/closings"],
      ["GET", "/api/v1/accounts/closings/alerts"],
      ["POST", "/api/v1/accounts/expenses"],
      ["POST", "/api/v1/accounts/adjustments"],
      ["POST", "/api/v1/accounts/closings/1/review"],
    ] as const) {
      const r = await app.inject({ method, url, payload: {} });
      expect(r.statusCode, `${method} ${url}`).toBe(403);
    }
    expect((await app.inject({ method: "GET", url: "/api/v1/accounts/closing/today" })).statusCode).toBe(200);
    tx("shop", "in", 1_000);
    const closed = await app.inject({ method: "POST", url: "/api/v1/accounts/closings", payload: { account: "shop", actual_cash: 1_000 } });
    expect(closed.statusCode).toBe(201);
    await app.close();
  });

  it("rejects floats, zero, negatives and unknown cashboxes with Arabic messages", async () => {
    const app = await server();
    const bad = (payload: Record<string, unknown>) =>
      app.inject({ method: "POST", url: "/api/v1/accounts/expenses", headers: ownerHeader, payload: { account: "shop", category_id: 1, amount: 100, ...payload } });
    for (const amount of [0, -5, 10.5, "100"]) expect((await bad({ amount })).statusCode).toBe(400);
    expect((await bad({ account: "bank" })).json().message_ar).toBe("الخزنة غير صحيحة");
    const neg = await app.inject({ method: "POST", url: "/api/v1/accounts/closings", payload: { account: "shop", actual_cash: -1 } });
    expect(neg.statusCode).toBe(400);
    expect((await bad({})).statusCode).toBe(201);
    await app.close();
  });

  it("shortage without a reason is a 400 with a clear message", async () => {
    const app = await server();
    tx("shop", "in", 5_000);
    svc.createClosing(db, { account: "shop", actual_cash: 5_000 }, staff);
    const r = await app.inject({ method: "POST", url: "/api/v1/accounts/closings", payload: { account: "shop", actual_cash: 4_000, reason: "   " } });
    expect(r.statusCode).toBe(400);
    expect(r.json().code).toBe("CLOSING_REASON_REQUIRED");
    await app.close();
  });
});
