import { describe, expect, it } from "vitest";
import {
  canSeeRepairMoney,
  defaultRepairTab,
  detailPaid,
  formatDateTime,
  lockGridRows,
  lockInfo,
  mergePage,
  receivedAgoLabel,
  remainingOnCustomer,
  repairQuery,
  repairTabs,
  type RepairRow,
} from "../src/repairs/logic";

const canOnly =
  (...allowed: string[]) =>
  (permission: string) =>
    allowed.includes(permission);

describe("repair permissions", () => {
  it("opens the work tab for technicians and the ready tab for the counter", () => {
    expect(defaultRepairTab(canOnly("action.repair.work"))).toBe("work");
    expect(defaultRepairTab(canOnly("action.repair.work", "action.repair.deliver"))).toBe("ready");
    expect(repairTabs(canOnly()).map((tab) => tab.key)).not.toContain("work");
  });

  it("hides money from a user with no money action", () => {
    expect(canSeeRepairMoney(false, canOnly("page.repairs", "action.repair.work"))).toBe(false);
    expect(canSeeRepairMoney(false, canOnly("action.repair.collectPayment"))).toBe(true);
    expect(canSeeRepairMoney(true, canOnly())).toBe(true);
  });
});

describe("repair list requests", () => {
  it("encodes the search, caps its length, and pages only the list", () => {
    expect(repairQuery({ status: "ready", search: " أ&ب " })).toBe(
      `status=ready&search=${encodeURIComponent("أ&ب")}`,
    );
    expect(repairQuery({ status: "all", search: "x".repeat(60), page: 2 })).toBe(
      `status=all&search=${"x".repeat(40)}&page=2&page_size=20`,
    );
  });

  it("does not repeat a ticket when appending a page", () => {
    const row = (id: number) => ({ id }) as RepairRow;
    expect(mergePage([row(3), row(2)], [row(2), row(1)]).map((r) => r.id)).toEqual([3, 2, 1]);
  });
});

describe("repair money", () => {
  it("uses the final price over the estimate and net paid", () => {
    const row = { final_price: 50000, estimated_price: 40000, deposits_paid: 10000, paid_net: 8000 };
    expect(remainingOnCustomer(row)).toBe(42000);
    expect(remainingOnCustomer({ ...row, final_price: null, estimated_price: null })).toBeNull();
    expect(detailPaid({ deposits_paid: 10000, final_paid: 5000, refunded: 2000 })).toBe(13000);
  });
});

describe("repair dates", () => {
  it("counts days on the Cairo calendar", () => {
    // 22:30 UTC is already the next day in Cairo.
    const now = Date.parse("2026-12-05T10:00:00Z");
    expect(receivedAgoLabel("2026-12-04 22:30:00", now)).toBe("استُلم اليوم");
    expect(receivedAgoLabel("2026-12-03T10:00:00Z", now)).toBe("من يومين");
    expect(formatDateTime("2026-12-04 22:30:00")).toBe("2026-12-05 00:30");
  });
});

describe("repair lock", () => {
  it("reads pin, pattern and no lock", () => {
    expect(lockInfo("none", null)).toEqual({ kind: "none" });
    expect(lockInfo(undefined, "1234")).toEqual({ kind: "text", code: "1234" });
    expect(lockInfo("pattern", "1-5-9-8")).toEqual({
      kind: "pattern",
      code: "1-5-9-8",
      points: [1, 5, 9, 8],
    });
  });

  it("keeps dot 1 top-right in both layout directions", () => {
    expect(lockGridRows(true)[0]).toEqual([1, 2, 3]);
    expect(lockGridRows(false)[0]).toEqual([3, 2, 1]);
  });
});
