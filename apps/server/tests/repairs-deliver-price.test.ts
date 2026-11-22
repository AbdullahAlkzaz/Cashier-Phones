import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { openDb, migrate, type Db } from "../src/db/index.js";
import { AppError } from "../src/errors.js";
import { addRepairDeposit, createRepair, decideRepairPrice, deliverRepair, getRepairById, requestRepairPrice, setRepairStatus } from "../src/services/repairsService.js";

let db: Db;
beforeEach(() => { db = openDb(":memory:"); migrate(db); });
afterEach(() => { db.close(); });

const codeOf = (fn: () => unknown): string => { try { fn(); } catch (e) { return (e as AppError).code; } return "NO_ERROR"; };
const readyTicket = (estimated?: number) => {
  const id = createRepair(db, { customer_name: "أحمد", customer_phone: "01012345678", device_model: "A15", fault: "شاشة مكسورة", ...(estimated ? { estimated_price: estimated } : {}) } as Parameters<typeof createRepair>[1]).id as number;
  setRepairStatus(db, id, "in_progress");
  setRepairStatus(db, id, "ready");
  return id;
};
const status = (id: number) => (db.prepare("SELECT status FROM repair_tickets WHERE id = ?").get(id) as { status: string }).status;
const payments = (id: number) => (db.prepare("SELECT COUNT(*) AS n FROM repair_payments WHERE ticket_id = ?").get(id) as { n: number }).n;

describe("deliver cannot raise the price without approval", () => {
  it("refuses a higher final price and leaves the ticket untouched", () => {
    const id = readyTicket(150000);
    expect(codeOf(() => deliverRepair(db, id, { final_price: 200000 }))).toBe("REPAIR_PRICE_NEEDS_APPROVAL");
    expect(status(id)).toBe("ready");
    expect(payments(id)).toBe(0);
    expect(getRepairById(db, id).final_price).toBeNull();
  });

  it("allows the agreed price, a discount, and a first pricing when nothing was agreed", () => {
    const a = readyTicket(150000);
    deliverRepair(db, a, { final_price: 150000 });
    expect(status(a)).toBe("delivered");
    const b = readyTicket(150000);
    deliverRepair(db, b, { final_price: 120000 });
    expect(getRepairById(db, b).final_price).toBe(120000);
    const c = readyTicket();
    deliverRepair(db, c, { final_price: 90000 });
    expect(status(c)).toBe("delivered");
  });

  it("a price raised through an approved request is the new agreed price", () => {
    const id = readyTicket(150000);
    addRepairDeposit(db, id, { amount: 50000 });
    const requested = requestRepairPrice(db, id, { new_price: 200000, reason: "قطعة إضافية" });
    const requestId = (requested.price_requests as Array<{ id: number }>).at(-1)!.id;
    decideRepairPrice(db, id, requestId, { decision: "approve", channel: "phone" });
    expect(codeOf(() => deliverRepair(db, id, { final_price: 250000 }))).toBe("REPAIR_PRICE_NEEDS_APPROVAL");
    deliverRepair(db, id, { final_price: 200000 });
    expect(status(id)).toBe("delivered");
    expect(getRepairById(db, id)).toMatchObject({ final_price: 200000, final_paid: 150000 });
  });
});
