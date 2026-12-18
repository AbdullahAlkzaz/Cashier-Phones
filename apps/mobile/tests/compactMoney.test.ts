import { describe, expect, it } from "vitest";
import { formatCompactEGP, formatEGP } from "@cashier/shared";
import {
  formatMoneyDisplay,
  fullMoneyLabel,
  shouldCompactPiasters,
} from "../src/lib/compactMoney";

describe("compact money display (summary only)", () => {
  it("below 1,000,000 EGP keeps exact formatEGP output", () => {
    const piasters = 99_999_999; // 999,999.99 EGP
    expect(shouldCompactPiasters(piasters)).toBe(false);
    expect(formatMoneyDisplay(piasters, true)).toBe(formatEGP(piasters));
  });

  it("exactly 1,000,000 EGP compacts", () => {
    const piasters = 100_000_000;
    expect(shouldCompactPiasters(piasters)).toBe(true);
    expect(formatMoneyDisplay(piasters, true)).toBe(formatCompactEGP(piasters));
  });

  it("above 1,000,000 EGP compacts", () => {
    const piasters = 250_000_000; // 2,500,000 EGP
    expect(shouldCompactPiasters(piasters)).toBe(true);
    expect(formatMoneyDisplay(piasters, true)).toBe("2.5 مليون ج.م");
  });

  it("negative values use the same threshold", () => {
    const piasters = -150_000_000;
    expect(shouldCompactPiasters(piasters)).toBe(true);
    expect(formatMoneyDisplay(piasters, true)).toBe(formatCompactEGP(piasters));
  });

  it("non-integer piasters do not throw and fall back safely", () => {
    expect(shouldCompactPiasters(100_000_000.5)).toBe(false);
    expect(formatMoneyDisplay(100_000_000.5 as unknown as number, true)).toBe("—");
    expect(fullMoneyLabel(100_000_000.5 as unknown as number)).toBe("—");
  });

  it("toggled/full mode shows the full number (accessibility/long-press reveal)", () => {
    const piasters = 169_800_000; // 1,698,000 EGP
    expect(formatMoneyDisplay(piasters, true)).toBe(formatCompactEGP(piasters));
    expect(formatMoneyDisplay(piasters, false)).toBe(formatEGP(piasters));
    expect(fullMoneyLabel(piasters)).toBe(formatEGP(piasters));
  });
});
