import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { openDb, migrate, type Db } from "../src/db/index.js";
import { AppError } from "../src/errors.js";
import {
  addRepairDeposit,
  cancelRepair,
  createRepair,
  deliverRepair,
  setRepairStatus,
  updateRepair,
} from "../src/services/repairsService.js";
import { listRepairDebts } from "../src/repositories/repairsRepository.js";
import { getAccountsDebts } from "../src/services/accountsService.js";

let db: Db;
beforeEach(() => {
  db = openDb(":memory:");
  migrate(db);
});
afterEach(() => {
  db.close();
});

const codeOf = (fn: () => unknown): string => {
  try {
    fn();
  } catch (e) {
    return (e as AppError).code;
  }
  return "NO_ERROR";
};

const createTicket = (estimated_price?: number): number =>
  createRepair(db, {
    customer_name: "أحمد",
    customer_phone: "01012345678",
    device_model: "A15",
    fault: "شاشة مكسورة",
    ...(estimated_price === undefined ? {} : { estimated_price }),
  }).id as number;

const count = (sql: string, ...params: unknown[]): number =>
  (db.prepare(sql).get(...params) as { n: number }).n;

describe("repair deposit ceiling", () => {
  it("refuses a deposit above the agreed price and writes no payment or cash row", () => {
    const id = createTicket(20_000);
    expect(codeOf(() => addRepairDeposit(db, id, { amount: 25_000 }))).toBe(
      "REPAIR_DEPOSIT_EXCEEDS_PRICE",
    );
    expect(count("SELECT COUNT(*) AS n FROM repair_payments WHERE ticket_id = ?", id)).toBe(0);
    expect(count("SELECT COUNT(*) AS n FROM transactions")).toBe(0);
  });

  it("accepts a deposit equal to the price, then refuses any increase", () => {
    const id = createTicket(20_000);
    addRepairDeposit(db, id, { amount: 20_000 });
    expect(codeOf(() => addRepairDeposit(db, id, { amount: 1 }))).toBe(
      "REPAIR_DEPOSIT_EXCEEDS_PRICE",
    );
    expect(count("SELECT COUNT(*) AS n FROM repair_payments WHERE ticket_id = ?", id)).toBe(1);
  });

  it("has no ceiling when the ticket has no price", () => {
    const id = createTicket();
    addRepairDeposit(db, id, { amount: 1_000_000 });
    expect(count("SELECT COUNT(*) AS n FROM repair_payments WHERE ticket_id = ?", id)).toBe(1);
  });

  it("follows the final price once it is lower than the estimate", () => {
    const id = createTicket(20_000);
    addRepairDeposit(db, id, { amount: 5_000 });
    updateRepair(db, id, { final_price: 8_000 });
    expect(codeOf(() => addRepairDeposit(db, id, { amount: 3_001 }))).toBe(
      "REPAIR_DEPOSIT_EXCEEDS_PRICE",
    );
    addRepairDeposit(db, id, { amount: 3_000 });
    expect(count("SELECT COUNT(*) AS n FROM repair_payments WHERE ticket_id = ?", id)).toBe(2);
  });
});

describe("open repair tickets in the debts list", () => {
  it("lists an estimated ticket, keeps it after status changes, and uses the final price later", () => {
    const id = createTicket(20_000);
    addRepairDeposit(db, id, { amount: 5_000 });

    const first = listRepairDebts(db).find((row) => row.id === id);
    expect(first).toMatchObject({
      status: "received",
      price_basis: "estimate",
      final_price: 20_000,
      paid: 5_000,
      remaining: 15_000,
    });

    setRepairStatus(db, id, "in_progress");
    expect(listRepairDebts(db).find((row) => row.id === id)?.status).toBe("in_progress");
    setRepairStatus(db, id, "ready");
    expect(listRepairDebts(db).find((row) => row.id === id)?.status).toBe("ready");

    updateRepair(db, id, { final_price: 18_000 });
    expect(listRepairDebts(db).find((row) => row.id === id)).toMatchObject({
      price_basis: "final",
      final_price: 18_000,
      paid: 5_000,
      remaining: 13_000,
    });
  });

  it("hides tickets with no price, paid in full, delivered or cancelled", () => {
    const noPrice = createTicket();
    addRepairDeposit(db, noPrice, { amount: 50_000 });

    const paid = createTicket(10_000);
    addRepairDeposit(db, paid, { amount: 10_000 });

    const delivered = createTicket(10_000);
    addRepairDeposit(db, delivered, { amount: 2_000 });
    setRepairStatus(db, delivered, "in_progress");
    setRepairStatus(db, delivered, "ready");
    deliverRepair(db, delivered, { final_price: 10_000 });

    const cancelled = createTicket(10_000);
    addRepairDeposit(db, cancelled, { amount: 1_000 });
    cancelRepair(db, cancelled, { reason: "العميل غير راغب", refund_amount: 0, return_part_ids: [] });

    const open = createTicket(20_000);
    addRepairDeposit(db, open, { amount: 5_000 });

    expect(listRepairDebts(db).map((row) => row.id)).toEqual([open]);
  });

  it("feeds getAccountsDebts and totals.receivables", () => {
    const id = createTicket(20_000);
    addRepairDeposit(db, id, { amount: 5_000 });
    const result = getAccountsDebts(db, { page: 1, pageSize: 10 });
    expect(result.repairs.find((row) => row.id === id)).toMatchObject({
      status: "received",
      price_basis: "estimate",
      final_price: 20_000,
      paid: 5_000,
      remaining: 15_000,
    });
    expect(result.totals.receivables).toBe(15_000);
  });
});
