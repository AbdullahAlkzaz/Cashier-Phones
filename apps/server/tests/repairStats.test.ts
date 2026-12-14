import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { openDb, migrate, type Db } from "../src/db/index.js";
import {
  addRepairDeposit,
  cancelRepair,
  createRepair,
  deliverRepair,
  getRepairStats,
  getRepairs,
  setRepairStatus,
} from "../src/services/repairsService.js";
import { getAccountsDebts } from "../src/services/accountsService.js";

let db: Db;
beforeEach(() => {
  db = openDb(":memory:");
  migrate(db);
});
afterEach(() => {
  db.close();
});

const ticket = (estimated_price?: number, customer_name = "أحمد"): number =>
  createRepair(db, {
    customer_name,
    customer_phone: "01012345678",
    device_model: "A15",
    fault: "شاشة مكسورة",
    ...(estimated_price === undefined ? {} : { estimated_price }),
  }).id as number;

const stats = (status: string, search = "") => getRepairStats(db, { search, status });

describe("repair stats cards", () => {
  it("sums what customers still owe and the held deposits over open tickets", () => {
    const a = ticket(20_000);
    addRepairDeposit(db, a, { amount: 5_000 });
    const b = ticket(10_000);
    addRepairDeposit(db, b, { amount: 1_000 });
    expect(stats("open")).toEqual({ count: 2, due: 24_000, held: 6_000 });
  });

  it("counts a ticket with no price but adds nothing to the amount owed", () => {
    ticket();
    const priced = ticket(8_000);
    addRepairDeposit(db, priced, { amount: 3_000 });
    expect(stats("open")).toMatchObject({ count: 2, due: 5_000 });
  });

  it("follows the tab: only the tickets of that status are counted and summed", () => {
    const received = ticket(10_000);
    const ready = ticket(30_000);
    setRepairStatus(db, ready, "in_progress");
    setRepairStatus(db, ready, "ready");
    addRepairDeposit(db, ready, { amount: 10_000 });
    expect(stats("ready")).toEqual({ count: 1, due: 20_000, held: 10_000 });
    expect(stats("received")).toEqual({ count: 1, due: 10_000, held: 0 });
    expect(received).toBeGreaterThan(0);
  });

  it("follows the search text", () => {
    const salem = ticket(10_000, "سالم");
    ticket(50_000, "منى");
    expect(getRepairStats(db, { search: "سالم", status: "all" })).toEqual({
      count: 1,
      due: 10_000,
      held: 0,
    });
    expect(salem).toBeGreaterThan(0);
  });

  it("a delivered ticket paid in full owes nothing and holds nothing", () => {
    const id = ticket(10_000);
    addRepairDeposit(db, id, { amount: 2_000 });
    setRepairStatus(db, id, "in_progress");
    setRepairStatus(db, id, "ready");
    deliverRepair(db, id, { final_price: 10_000 });
    expect(stats("delivered")).toEqual({ count: 1, due: 0, held: 0 });
    // the list row agrees with the card: deposit 2,000 + final 8,000 are both paid
    const row = getRepairs(db, { search: "", status: "delivered", page: 1, page_size: 10 })
      .items[0] as Record<string, unknown>;
    expect(row.deposits_paid).toBe(2_000);
    expect(row.paid_net).toBe(10_000);
  });

  it("a cancelled ticket adds nothing to the amount owed or the held deposits", () => {
    const id = ticket(10_000);
    addRepairDeposit(db, id, { amount: 1_000 });
    cancelRepair(db, id, { reason: "العميل غير راغب", refund_amount: 0, return_part_ids: [] });
    expect(stats("cancelled")).toEqual({ count: 1, due: 0, held: 0 });
  });

  it("agrees with the debts tab for the same data", () => {
    const a = ticket(20_000);
    addRepairDeposit(db, a, { amount: 5_000 });
    const b = ticket(7_000);
    setRepairStatus(db, b, "in_progress");
    const debts = getAccountsDebts(db, { page: 1, pageSize: 10 });
    expect(stats("all").due).toBe(debts.totals.receivables);
  });

  it("shows nothing to a technician session that has no user", () => {
    ticket(10_000);
    expect(
      getRepairStats(db, { search: "", status: "all" }, { userId: null }),
    ).toEqual({ count: 0, due: 0, held: 0 });
  });
});
