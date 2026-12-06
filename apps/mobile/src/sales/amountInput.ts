import { egpToPiasters } from "@cashier/shared";

const ARABIC_INDIC = "٠١٢٣٤٥٦٧٨٩";
const EXTENDED = "۰۱۲۳۴۵۶۷۸۹";

export interface AmountInput {
  /** Clean text to show in the field (Western digits, at most 2 decimals, "12." kept while typing). */
  text: string;
  /** Integer piasters, or null when the field is empty. */
  amount: number | null;
}

/** Typed money text -> clean text plus integer piasters. Accepts Arabic digits and ٫ or , as the separator. */
export function parseAmountInput(raw: string): AmountInput {
  let s = raw
    .replace(/[٠-٩]/g, (d) => String(ARABIC_INDIC.indexOf(d)))
    .replace(/[۰-۹]/g, (d) => String(EXTENDED.indexOf(d)))
    .replace(/[٫,،]/g, ".")
    .replace(/[^0-9.]/g, "");
  const dot = s.indexOf(".");
  if (dot >= 0) s = s.slice(0, dot + 1) + s.slice(dot + 1).replace(/\./g, "");
  const [whole = "", frac] = s.split(".");
  const cleanWhole = whole.slice(0, 9);
  if (frac === undefined) s = cleanWhole;
  else s = `${cleanWhole === "" ? "0" : cleanWhole}.${frac.slice(0, 2)}`;
  const numeric = s.endsWith(".") ? s.slice(0, -1) : s;
  return { text: s, amount: numeric === "" ? null : egpToPiasters(numeric) };
}

/** Integer piasters -> text for the field: 17150 -> "171.5", 5 -> "0.05". */
export function piastersToInput(piasters: number): string {
  if (!Number.isInteger(piasters) || piasters < 0) return "";
  const whole = Math.floor(piasters / 100);
  const frac = piasters % 100;
  if (frac === 0) return String(whole);
  return `${whole}.${String(frac).padStart(2, "0").replace(/0$/, "")}`;
}
