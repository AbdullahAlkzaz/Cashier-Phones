import { describe, it, expect } from "vitest";
import {
  egpToPiasters,
  formatEGP,
  formatMoney,
  formatCompactNumber,
  formatCompactAmount,
  formatCompactEGP,
  formatAxisAmount,
  computeInvoiceTotals,
  weightedAverageCost,
  profitAffectingCategory,
  recurringPeriods,
  isoWeekKey,
  cairoDateString,
} from "../src";

describe("money", () => {
  it("parses input without float drift", () => {
    expect(egpToPiasters("0.1")).toBe(10);
    expect(egpToPiasters("19.99")).toBe(1999);
    expect(egpToPiasters("١٢٫٥")).toBe(1250);
    expect(egpToPiasters("۱۲٫۵۰")).toBe(1250);
    expect(egpToPiasters("12,50")).toBe(1250);
    expect(egpToPiasters("abc")).toBeNull();
    expect(egpToPiasters("1.234")).toBeNull();
    expect(egpToPiasters("-5")).toBeNull();
  });
  it("formats", () => {
    expect(formatMoney(123456)).toBe("1,234.56");
    expect(formatMoney(5)).toBe("0.05");
    expect(formatEGP(1290000)).toBe("12,900.00 ج.م");
    expect(formatEGP(12050)).toBe("120.50 ج.م");
    expect(formatEGP(12000)).toBe("120.00 ج.م");
    expect(() => formatMoney(1.5)).toThrow();
  });
});

describe("compact formatting (display-only)", () => {
  it("formatCompactNumber: boundaries, sign, zero", () => {
    expect(formatCompactNumber(0)).toBe("0");
    expect(formatCompactNumber(-0)).toBe("0");
    expect(formatCompactNumber(9_999)).toBe("9,999");
    expect(formatCompactNumber(10_007)).toBe("10,007");
    expect(formatCompactNumber(999_999)).toBe("999,999");
    expect(formatCompactNumber(1_000_000)).toBe("1 مليون");
    expect(formatCompactNumber(1_500_000)).toBe("1.5 مليون");
    expect(formatCompactNumber(169_781_172)).toBe("169.8 مليون");
    expect(formatCompactNumber(999_999_999)).toBe("1 مليار");
    expect(formatCompactNumber(1_000_000_000)).toBe("1 مليار");
    expect(formatCompactNumber(-1_250_000)).toBe("-1.3 مليون");
  });

  it("formatCompactEGP/Amount: piasters, boundaries, sign, zero", () => {
    // below 1,000,000 EGP => full (like formatEGP/formatMoney)
    expect(formatCompactEGP(0)).toBe("0.00 ج.م");
    expect(formatCompactEGP(500)).toBe("5.00 ج.م");
    expect(formatCompactEGP(99_999_999)).toBe("999,999.99 ج.م"); // 999,999.99 EGP
    expect(formatCompactEGP(100_000_000)).toBe("1 مليون ج.م"); // 1,000,000 EGP
    expect(formatCompactEGP(169_781_172_20)).toBe("169.8 مليون ج.م");
    expect(formatCompactEGP(-125_000_000)).toBe("-1.3 مليون ج.م");

    // formatCompactAmount (no currency, drops .00 like formatAmountNumber)
    expect(formatCompactAmount(0)).toBe("0");
    expect(formatCompactAmount(99_999_999)).toBe("999,999.99");
    expect(formatCompactAmount(100_000_000)).toBe("1 مليون");
    expect(formatCompactAmount(-125_000_000)).toBe("-1.3 مليون");
  });

  it("respects arabic digit setting", () => {
    expect(formatCompactNumber(1_500_000, "arabic")).toBe("١.٥ مليون");
    expect(formatCompactEGP(169_781_172_20, "arabic")).toBe("١٦٩.٨ مليون ج.م");
    expect(formatCompactAmount(100_000_000, "arabic")).toBe("١ مليون");
  });
});

describe("weightedAverageCost", () => {
  it("sets the new purchase cost when the current balance is empty", () => {
    expect(weightedAverageCost(0, 0, 5, 1200)).toBe(1200);
    expect(weightedAverageCost(0, 1500, 3, 700)).toBe(700);
  });
  it("computes the weighted average in integer piasters", () => {
    expect(weightedAverageCost(2, 1500, 3, 700)).toBe(1020); // (2*1500 + 3*700) / 5
    expect(weightedAverageCost(5, 1000, 5, 1000)).toBe(1000);
    expect(weightedAverageCost(0, 0, 1, 7)).toBe(7);
  });
  it("rounds half up to the nearest piaster and rejects bad input", () => {
    expect(weightedAverageCost(1, 100, 1, 101)).toBe(101); // 201/2 = 100.5
    expect(weightedAverageCost(1, 100, 1, 100)).toBe(100);
    expect(() => weightedAverageCost(-1, 0, 1, 1)).toThrow();
    expect(() => weightedAverageCost(1.5, 0, 1, 1)).toThrow();
  });
});

describe("profitAffectingCategory", () => {
  it("excludes owner draws but includes every ordinary category", () => {
    expect(profitAffectingCategory({ affects_profit: 0 })).toBe(false);
    expect(profitAffectingCategory({ affects_profit: 1 })).toBe(true);
    expect(profitAffectingCategory({})).toBe(true);
    expect(profitAffectingCategory(null)).toBe(true);
  });
});

describe("computeInvoiceTotals", () => {
  const off = { enabled: false, rateBp: 1400 };
  const on = { enabled: true, rateBp: 1400 };
  it("tax disabled => tax 0 and rate snapshot 0", () => {
    const t = computeInvoiceTotals([450000, 840000], 0, off);
    expect(t).toMatchObject({ subtotal: 1290000, tax: 0, taxRateBp: 0, total: 1290000 });
  });
  it("tax enabled => 14% on (subtotal - discount)", () => {
    const t = computeInvoiceTotals([450000, 840000], 0, on);
    expect(t).toMatchObject({ tax: 180600, taxRateBp: 1400, total: 1470600 });
    const d = computeInvoiceTotals([100000], 10000, on);
    expect(d).toMatchObject({ taxableAmount: 90000, tax: 12600, total: 102600 });
  });
  it("rejects bad input", () => {
    expect(() => computeInvoiceTotals([100], 200, off)).toThrow();
    expect(() => computeInvoiceTotals([1.5], 0, off)).toThrow();
  });
});

describe("recurring periods", () => {
  const at = (iso: string) =>
    new Date(iso.includes("T") ? `${iso}Z` : `${iso}T12:00:00Z`);

  it("uses Cairo dates and ISO week keys across the year boundary", () => {
    expect(cairoDateString(at("2026-12-31T23:00:00"))).toBe("2027-01-01");
    expect(isoWeekKey("2026-12-28")).toBe("2026-W53");
    // 2027-01-01 is still in the last ISO week of 2026.
    expect(isoWeekKey("2027-01-01")).toBe("2026-W53");
    expect(isoWeekKey("2027-01-04")).toBe("2027-W01");
    const weekly = recurringPeriods(
      {
        period: "weekly",
        due_day: 1, // Monday
        remind_days_before: 3,
        start_date: "2026-12-28",
      },
      { now: at("2026-12-30") },
    );
    expect(weekly).toEqual([
      {
        period_key: "2026-W53",
        due_date: "2026-12-28",
        status: "overdue",
        days_until_due: -2,
      },
    ]);
  });

  it("handles monthly day 28 in short months and rolls into the next year", () => {
    const rule = {
      period: "monthly" as const,
      due_day: 28,
      remind_days_before: 3,
      start_date: "2026-01-01",
    };
    const feb = recurringPeriods(rule, { now: at("2026-02-28"), handled: ["2026-01"] });
    expect(feb).toEqual([
      { period_key: "2026-02", due_date: "2026-02-28", status: "due", days_until_due: 0 },
    ]);
    const newYear = recurringPeriods(
      { ...rule, start_date: "2026-12-01" },
      { now: at("2026-12-30") },
    );
    expect(newYear.map((p) => [p.period_key, p.status])).toEqual([
      ["2026-12", "overdue"],
    ]);
  });

  it("shows coming periods only inside the reminder window", () => {
    const rule = {
      period: "monthly" as const,
      due_day: 2,
      remind_days_before: 3,
      start_date: "2026-11-01",
    };
    expect(
      recurringPeriods(rule, {
        now: at("2026-12-30"),
        handled: ["2026-11", "2026-12"],
      }),
    ).toEqual([
      { period_key: "2027-01", due_date: "2027-01-02", status: "upcoming", days_until_due: 3 },
    ]);
    expect(
      recurringPeriods(rule, {
        now: at("2026-12-30"),
        handled: ["2026-11", "2026-12", "2027-01"],
      }),
    ).toHaveLength(0);
  });

  it("computes yearly due dates and hides paid or skipped periods", () => {
    const rule = {
      period: "yearly" as const,
      due_day: 1,
      due_month: 1,
      remind_days_before: 3,
      start_date: "2025-01-01",
    };
    const result = recurringPeriods(rule, {
      now: at("2026-12-30"),
      handled: ["2025"],
    });
    expect(result.map((p) => [p.period_key, p.due_date, p.status])).toEqual([
      ["2026", "2026-01-01", "overdue"],
      ["2027", "2027-01-01", "upcoming"],
    ]);
    const handled = recurringPeriods(rule, {
      now: at("2026-12-30"),
      handled: ["2025", "2026", { period_key: "2027" }],
    });
    expect(handled).toEqual([]);
  });

  it("keeps at most the last three unpaid periods", () => {
    const rule = {
      period: "monthly" as const,
      due_day: 5,
      remind_days_before: 3,
      start_date: "2026-01-01",
    };
    const result = recurringPeriods(rule, { now: at("2026-12-10") });
    expect(result.map((p) => p.period_key)).toEqual(["2026-10", "2026-11", "2026-12"]);
    expect(result.every((p) => p.status === "overdue")).toBe(true);
  });

  it("formats chart axis amounts in Arabic compact units (axis threshold, not card threshold)", () => {
    expect(formatAxisAmount(0)).toBe("0");
    expect(formatAxisAmount(99_900)).toBe("999");
    expect(formatAxisAmount(100_000)).toBe("1ك");
    expect(formatAxisAmount(150_000)).toBe("1.5ك");
    expect(formatAxisAmount(-150_000)).toBe("-1.5ك");
    expect(formatAxisAmount(100_000_000)).toBe("1م"); // 1,000,000 EGP
    expect(formatAxisAmount(250_000_000)).toBe("2.5م");
  });
});
