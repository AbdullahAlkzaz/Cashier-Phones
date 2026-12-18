/** Money is ALWAYS integer piasters (1 EGP = 100). Never use floats for money. */

/** Parse user input ("12", "12.5", "12,50", "١٢٫٥") into integer piasters. Returns null if invalid. */
export function egpToPiasters(input: string | number): number | null {
  let s = String(input).trim();
  if (!s) return null;
  // Arabic-Indic digits and separators -> western
  s = s
    .replace(/[٠-٩]/g, (d) => String("٠١٢٣٤٥٦٧٨٩".indexOf(d)))
    .replace(/[۰-۹]/g, (d) => String("۰۱۲۳۴۵۶۷۸۹".indexOf(d)))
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

/** Format integer piasters for the Arabic UI with Western digits: 12050 -> "120.50 ج.م". */
export function formatEGP(piasters: number): string {
  if (!Number.isInteger(piasters))
    throw new Error("money must be integer piasters");
  // One central formatter: Western 0-9, thousands separator, "ج.م" after the amount.
  return `${formatMoney(piasters)} ج.م`;
}

export type DigitStyle = "arabic" | "western";
const AR_DIGITS = "٠١٢٣٤٥٦٧٨٩";
const localizeDigits = (text: string, digits: DigitStyle): string =>
  digits === "western" ? text : text.replace(/\d/g, (d) => AR_DIGITS[Number(d)]!);

function trimDecimal(v: number): string {
  const s = v.toFixed(1);
  return s.endsWith(".0") ? s.slice(0, -2) : s;
}

function compactFromAbs(abs: number): string {
  if (abs < 1_000_000) return new Intl.NumberFormat("en-US").format(abs);
  const units: Array<[number, string]> = [
    [1_000_000_000, "مليار"],
    [1_000_000, "مليون"],
  ];
  for (let i = 0; i < units.length; i++) {
    const [divisor, unit] = units[i]!;
    if (abs >= divisor) {
      const scaled = Math.round((abs / divisor) * 10) / 10;
      if (i > 0 && scaled >= 1000) {
        const [nextDiv, nextUnit] = units[i - 1]!;
        const promoted = Math.round((abs / nextDiv) * 10) / 10;
        return `${trimDecimal(promoted)} ${nextUnit}`;
      }
      return `${trimDecimal(scaled)} ${unit}`;
    }
  }
  return new Intl.NumberFormat("en-US").format(abs);
}

/** Compact display for counts (display-only). <1,000,000 shows full formatted number. */
export function formatCompactNumber(value: number, digits: DigitStyle = "western"): string {
  const sign = value < 0 ? "-" : "";
  const abs = Math.abs(value);
  return localizeDigits(`${sign}${compactFromAbs(abs)}`, digits);
}

function compactAmountCore(piasters: number, digits: DigitStyle, dropWholeCents: boolean): string {
  const sign = piasters < 0 ? "-" : "";
  const absPiasters = Math.abs(piasters);
  const absEGP = absPiasters / 100;
  if (absEGP < 1_000_000) {
    const whole = Math.floor(absPiasters / 100)
      .toString()
      .replace(/\B(?=(\d{3})+(?!\d))/g, ",");
    const frac = String(absPiasters % 100).padStart(2, "0");
    const num = dropWholeCents ? `${whole}.${frac}`.replace(/\.00$/, "") : `${whole}.${frac}`;
    return localizeDigits(`${sign}${num}`, digits);
  }
  return localizeDigits(`${sign}${compactFromAbs(absEGP)}`, digits);
}

export function formatCompactAmount(piasters: number, digits: DigitStyle = "western"): string {
  if (!Number.isInteger(piasters)) throw new Error("money must be integer piasters");
  return compactAmountCore(piasters, digits, true);
}

/** Compact display for piaster amounts (display-only). <1,000,000 EGP shows full amount. */
export function formatCompactEGP(piasters: number, digits: DigitStyle = "western"): string {
  if (!Number.isInteger(piasters)) throw new Error("money must be integer piasters");
  return `${compactAmountCore(piasters, digits, false)} ج.م`;
}

/**
 * Compact axis label for chart Y-axis (piasters -> pounds).
 * حد المحور أقل من حد الكروت عمدًا بسبب ضيق المساحة.
 */
export function formatAxisAmount(piasters: number): string {
  const pounds = Math.round(Math.abs(piasters) / 100);
  const sign = piasters < 0 && pounds > 0 ? "-" : "";
  const trim = (n: number) => String(Math.round(n * 10) / 10);
  if (pounds >= 1_000_000) return `${sign}${trim(pounds / 1_000_000)}م`;
  if (pounds >= 1_000) return `${sign}${trim(pounds / 1_000)}ك`;
  return `${sign}${pounds}`;
}

