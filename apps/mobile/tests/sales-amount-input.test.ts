import { describe, expect, it } from "vitest";
import { parseAmountInput, piastersToInput } from "../src/sales/amountInput";

describe("parseAmountInput", () => {
  it("parses whole and decimal amounts into piasters", () => {
    expect(parseAmountInput("12")).toEqual({ text: "12", amount: 1200 });
    expect(parseAmountInput("12.5")).toEqual({ text: "12.5", amount: 1250 });
  });

  it("keeps the dot while the cashier is still typing", () => {
    expect(parseAmountInput("12.")).toEqual({ text: "12.", amount: 1200 });
    expect(parseAmountInput(".5")).toEqual({ text: "0.5", amount: 50 });
  });

  it("limits to two decimals and one separator", () => {
    expect(parseAmountInput("12.555")).toEqual({ text: "12.55", amount: 1255 });
    expect(parseAmountInput("1.2.3")).toEqual({ text: "1.23", amount: 123 });
  });

  it("accepts Arabic digits and separators", () => {
    expect(parseAmountInput("١٢٫٥")).toEqual({ text: "12.5", amount: 1250 });
    expect(parseAmountInput("١٬٢٠٠")).toEqual({ text: "1200", amount: 120000 });
  });

  it("returns null for empty or non numeric input", () => {
    expect(parseAmountInput("")).toEqual({ text: "", amount: null });
    expect(parseAmountInput("abc")).toEqual({ text: "", amount: null });
  });

  it("caps the whole part so the amount stays a safe integer", () => {
    expect(parseAmountInput("1234567890123").amount).toBe(12345678900);
  });
});

describe("piastersToInput", () => {
  it("formats piasters for the field without trailing zeros", () => {
    expect(piastersToInput(0)).toBe("0");
    expect(piastersToInput(100)).toBe("1");
    expect(piastersToInput(17150)).toBe("171.5");
    expect(piastersToInput(17105)).toBe("171.05");
    expect(piastersToInput(5)).toBe("0.05");
    expect(piastersToInput(10)).toBe("0.1");
  });

  it("rejects non integer or negative values", () => {
    expect(piastersToInput(1.5)).toBe("");
    expect(piastersToInput(-100)).toBe("");
  });
});
