import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { openDb, migrate, type Db } from "../src/db/index.js";
import { AppError } from "../src/errors.js";
import { addRepairDeposit, cancelRepair, createRepair } from "../src/services/repairsService.js";

let db: Db;
beforeEach(() => {
  db = openDb(":memory:"); migrate(db);
  db.prepare("INSERT INTO accounts(code, name, type, identifier, is_active, is_service) VALUES ('wallet1', 'فودافون كاش', 'wallet', '01000000000', 1, 0)").run();
});
afterEach(() => { db.close(); });

const codeOf = (fn: () => unknown): string => { try { fn(); } catch (e) { return (e as AppError).code; } return "NO_ERROR"; };
const ticket = () => createRepair(db, { customer_name: "أحمد", customer_phone: "01012345678", device_model: "A15", fault: "شاشة" } as Parameters<typeof createRepair>[1]).id as number;
const balance = (code: string) =>
  (db.prepare("SELECT COALESCE(SUM(CASE t.direction WHEN 'in' THEN t.amount ELSE -t.amount END), 0) AS b FROM transactions t JOIN accounts a ON a.id = t.account_id WHERE a.code = ?").get(code) as { b: number }).b;
const refunds = () =>
  db.prepare("SELECT a.code AS account, t.amount, t.business_unit AS unit FROM transactions t JOIN accounts a ON a.id = t.account_id WHERE t.kind = 'repair_refund' ORDER BY t.id").all() as Array<{ account: string; amount: number; unit: string | null }>;
const split = [{ account: "wallet1", amount: 30000 }, { account: "repair", amount: 20000 }];

describe("cancel refund goes back through the channels the deposit came from", () => {
  it("full refund: each channel gets exactly its own money back, booked on the repair unit", () => {
    const id = ticket();
    addRepairDeposit(db, id, { amount: 50000, payments: split });
    expect([balance("wallet1"), balance("repair")]).toEqual([30000, 20000]);
    cancelRepair(db, id, { reason: "العميل رفض", refund_amount: 50000, return_part_ids: [] });
    expect([balance("wallet1"), balance("repair")]).toEqual([0, 0]);
    expect(refunds()).toEqual([
      { account: "wallet1", amount: 30000, unit: "repair" },
      { account: "repair", amount: 20000, unit: "repair" },
    ]);
  });

  it("partial refund takes from the channels in the order they were first used", () => {
    const id = ticket();
    addRepairDeposit(db, id, { amount: 50000, payments: split });
    cancelRepair(db, id, { reason: "x", refund_amount: 40000, return_part_ids: [] });
    expect(refunds()).toEqual([
      { account: "wallet1", amount: 30000, unit: "repair" },
      { account: "repair", amount: 10000, unit: "repair" },
    ]);
    expect([balance("wallet1"), balance("repair")]).toEqual([0, 10000]);
  });

  it("a plain cash deposit refunds from the repair cashbox, as before", () => {
    const id = ticket();
    addRepairDeposit(db, id, { amount: 20000 });
    cancelRepair(db, id, { reason: "x", refund_amount: 20000, return_part_ids: [] });
    expect(refunds()).toEqual([{ account: "repair", amount: 20000, unit: "repair" }]);
    expect(balance("repair")).toBe(0);
  });

  it("the owner can override the channels, but the split must add up and the refund cannot exceed the deposit", () => {
    const id = ticket();
    addRepairDeposit(db, id, { amount: 50000, payments: split });
    expect(codeOf(() => cancelRepair(db, id, { reason: "x", refund_amount: 30000, return_part_ids: [], refund_payments: [{ account: "repair", amount: 20000 }] }))).toBe("PAYMENT_MISMATCH");
    expect(codeOf(() => cancelRepair(db, id, { reason: "x", refund_amount: 60000, return_part_ids: [] }))).toBe("REPAIR_REFUND_TOO_HIGH");
    cancelRepair(db, id, { reason: "x", refund_amount: 30000, return_part_ids: [], refund_payments: [{ account: "repair", amount: 30000 }] });
    expect(refunds()).toEqual([{ account: "repair", amount: 30000, unit: "repair" }]);
  });

  it("refund history rows are linked to their transactions (one per channel)", () => {
    const id = ticket();
    addRepairDeposit(db, id, { amount: 50000, payments: split });
    cancelRepair(db, id, { reason: "x", refund_amount: 50000, return_part_ids: [] });
    const rows = db.prepare("SELECT type, amount, transaction_id FROM repair_payments WHERE ticket_id = ? AND type = 'refund' ORDER BY id").all(id) as Array<{ type: string; amount: number; transaction_id: number | null }>;
    expect(rows.map((r) => r.amount)).toEqual([30000, 20000]);
    expect(rows.every((r) => r.transaction_id !== null)).toBe(true);
  });
});
