import { describe, expect, it } from "vitest";
import { normalizeDigits, parseQtyInput } from "../src/sales/qtyInput";

describe("parseQtyInput", () => {
  it("reads plain digits", () => {
    expect(parseQtyInput("5")).toBe(5);
    expect(parseQtyInput("12")).toBe(12);
  });

  it("returns null while empty or zero", () => {
    expect(parseQtyInput("")).toBeNull();
    expect(parseQtyInput("0")).toBeNull();
    expect(parseQtyInput("abc")).toBeNull();
  });

  it("ignores non-digit characters", () => {
    expect(parseQtyInput("3.5")).toBe(35);
    expect(parseQtyInput(" 7 ")).toBe(7);
  });

  it("accepts Arabic-Indic and Persian digits", () => {
    expect(parseQtyInput("٣")).toBe(3);
    expect(parseQtyInput("١٢")).toBe(12);
    expect(parseQtyInput("۴۵")).toBe(45);
  });

  it("caps the length so a long paste cannot overflow", () => {
    expect(parseQtyInput("1234567890")).toBe(123456);
  });
});

describe("normalizeDigits", () => {
  it("leaves Latin digits and letters alone", () => {
    expect(normalizeDigits("a1b2")).toBe("a1b2");
  });
});
