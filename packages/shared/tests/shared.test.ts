import { describe, it, expect } from "vitest";
import {
  egpToPiasters,
  formatEGP,
  formatMoney,
  computeInvoiceTotals,
  weightedAverageCost,
  profitAffectingCategory,
} from "../src";

describe("money", () => {
  it("parses input without float drift", () => {
    expect(egpToPiasters("0.1")).toBe(10);
    expect(egpToPiasters("19.99")).toBe(1999);
    expect(egpToPiasters("١٢٫٥")).toBe(1250);
    expect(egpToPiasters("12,50")).toBe(1250);
    expect(egpToPiasters("abc")).toBeNull();
    expect(egpToPiasters("1.234")).toBeNull();
    expect(egpToPiasters("-5")).toBeNull();
  });
  it("formats", () => {
    expect(formatMoney(123456)).toBe("1,234.56");
    expect(formatMoney(5)).toBe("0.05");
    expect(formatEGP(1290000)).toBe("١٢٩٠٠ ج");
    expect(formatEGP(12050)).toBe("١٢٠،٥ ج");
    expect(formatEGP(12000)).toBe("١٢٠ ج");
    expect(() => formatMoney(1.5)).toThrow();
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
