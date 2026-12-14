import { describe, expect, it } from "vitest";
import { OPENING_BALANCE_FORMAT_MESSAGE, openingBalanceError } from "./walletForm";

describe("openingBalanceError", () => {
  it("accepts an empty box (opening balance 0)", () => {
    expect(openingBalanceError("", null)).toBeNull();
    expect(openingBalanceError("   ", null)).toBeNull();
  });

  it("accepts a parsed amount", () => {
    expect(openingBalanceError("35000", 3_500_000)).toBeNull();
    expect(openingBalanceError("1500.50", 150_050)).toBeNull();
  });

  it("rejects text that did not parse instead of silently saving 0 (regression: '35,000')", () => {
    expect(openingBalanceError("35,000", null)).toBe(OPENING_BALANCE_FORMAT_MESSAGE);
    expect(openingBalanceError("12abc", null)).toBe(OPENING_BALANCE_FORMAT_MESSAGE);
  });
});
