import { describe, expect, it } from "vitest";
import { resolvePaidNow } from "./PurchasesPage";

describe("resolvePaidNow (PurchasesPage — Part B, task 001)", () => {
  it("المدفوع الآن = 0", () => {
    expect(resolvePaidNow({ isIndividual: false, total: 800, paidNowStr: "0" })).toBe(0);
  });

  it("جزئي: 300 من إجمالي 800", () => {
    expect(resolvePaidNow({ isIndividual: false, total: 800, paidNowStr: "3" })).toBe(300);
  });

  it("كامل: default = إجمالي 800", () => {
    expect(resolvePaidNow({ isIndividual: false, total: 800, paidNowStr: "" })).toBe(800);
  });

  it("بدون مورد (بائع فرد) → الإجمالي", () => {
    expect(resolvePaidNow({ isIndividual: true, total: 800, paidNowStr: "" })).toBe(800);
  });
});
