/** Money is ALWAYS integer piasters (1 EGP = 100). Never use floats for money. */

/** Parse user input ("12", "12.5", "12,50", "١٢٫٥") into integer piasters. Returns null if invalid. */
export function egpToPiasters(input: string | number): number | null {
  let s = String(input).trim();
  if (!s) return null;
  // Arabic-Indic digits and separators -> western
  s = s
    .replace(/[٠-٩]/g, (d) => String("٠١٢٣٤٥٦٧٨٩".indexOf(d)))
    .replace(/[٫,]/g, ".")
    .replace(/٬/g, "");
  if (!/^\d+(\.\d{1,2})?$/.test(s)) return null;
  const [whole, frac = ""] = s.split(".");
  return Number(whole) * 100 + Number(frac.padEnd(2, "0"));
}

/** 123456 -> "1,234.56" */
export function formatMoney(piasters: number): string {
  if (!Number.isInteger(piasters))
    throw new Error("money must be integer piasters");
  const sign = piasters < 0 ? "-" : "";
  const abs = Math.abs(piasters);
  const whole = Math.floor(abs / 100)
    .toString()
    .replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  return `${sign}${whole}.${String(abs % 100).padStart(2, "0")}`;
}

/**
 * Weighted average cost in piasters, using EXACT integer arithmetic (no floats).
 * `currentQty` units of `currentCost` plus `addQty` new units at `addCost`.
 * The average is rounded half-up to the nearest piaster (fractions of a piaster are dropped).
 */
export function weightedAverageCost(
  currentQty: number,
  currentCost: number,
  addQty: number,
  addCost: number,
): number {
  for (const [name, value] of [
    ["currentQty", currentQty],
    ["currentCost", currentCost],
    ["addQty", addQty],
    ["addCost", addCost],
  ] as const) {
    if (!Number.isSafeInteger(value) || value < 0)
      throw new Error(`${name} must be a non-negative safe integer`);
  }
  if (addQty === 0) return currentCost;
  const newQty = currentQty + addQty;
  if (newQty === 0) return 0;
  if (currentQty === 0) return addCost;
  const numerator = currentQty * currentCost + addQty * addCost;
  const quotient = Math.floor(numerator / newQty);
  const remainder = numerator % newQty; // numerator, newQty >= 0 => remainder >= 0
  return remainder * 2 >= newQty ? quotient + 1 : quotient;
}

/** Format integer piasters for the Arabic UI: 12050 -> "١٢٠،٥ ج". */
export function formatEGP(piasters: number): string {
  if (!Number.isInteger(piasters))
    throw new Error("money must be integer piasters");
  const digits = "٠١٢٣٤٥٦٧٨٩";
  const sign = piasters < 0 ? "-" : "";
  const abs = Math.abs(piasters);
  const whole = String(Math.floor(abs / 100)).replace(
    /\d/g,
    (d) => digits[Number(d)]!,
  );
  const fraction = abs % 100;
  const fractionText =
    fraction === 0
      ? ""
      : String(fraction)
          .padStart(2, "0")
          .replace(/0+$/, "")
          .replace(/\d/g, (d) => digits[Number(d)]!);
  return `${sign}${whole}${fractionText ? `،${fractionText}` : ""} ج`;
}
