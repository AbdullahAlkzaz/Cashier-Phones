import { describe, expect, it } from "vitest";
import { balanceNote, creditLimitNote } from "../src/sales/customerInfo";

describe("creditLimitNote", () => {
  it("covers no limit, blocked and a fixed limit", () => {
    expect(creditLimitNote(null)).toEqual({ text: "بدون حد للدين", blocked: false });
    expect(creditLimitNote(undefined)).toEqual({ text: "بدون حد للدين", blocked: false });
    expect(creditLimitNote(0)).toEqual({ text: "ممنوع الآجل", blocked: true });
    expect(creditLimitNote(500000)).toEqual({ text: "حد الدين 5,000.00 ج.م", blocked: false });
  });
});

describe("balanceNote", () => {
  it("shows what the customer owes or is owed", () => {
    expect(balanceNote(15000)).toEqual({ text: "عليه 150.00 ج.م", tone: "debt" });
    expect(balanceNote(-2500)).toEqual({ text: "له 25.00 ج.م", tone: "credit" });
    expect(balanceNote(0)).toEqual({ text: "لا يوجد رصيد", tone: "none" });
  });

  it("returns null when there is no balance", () => {
    expect(balanceNote(undefined)).toBeNull();
  });
});
