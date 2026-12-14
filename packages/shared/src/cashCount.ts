/** Egyptian cash denominations in piasters (1 EGP = 100 piasters). */
export const DENOMINATIONS_PIASTERS = [20000, 10000, 5000, 2000, 1000, 500, 100, 50, 25] as const;
export type DenominationPiasters = (typeof DENOMINATIONS_PIASTERS)[number];

/** One denomination line: packs of 100 pieces + loose pieces. */
export interface DenominationCount {
  packs: number;
  loose: number;
}

/** Stored shape (v2). Keys are denomination values in piasters, e.g. "20000", "50". */
export interface CashCountV2 {
  v: 2;
  counts: Partial<Record<string, DenominationCount>>;
}

/** Legacy stored shape (v1, no version): keys are pound notes ("200".."1") as counts, plus "loose" in piasters. */
export type CashCountLegacy = Record<string, number>;

export type CashCountStored = CashCountV2 | CashCountLegacy;

const DENOM_SET = new Set<number>(DENOMINATIONS_PIASTERS);

export function isDenominationPiasters(value: number): value is DenominationPiasters {
  return DENOM_SET.has(value);
}

export function denominationLabel(piasters: number): string {
  if (piasters === 50) return "0.50";
  if (piasters === 25) return "0.25";
  return String(piasters / 100);
}

/** Total piasters for one denomination line. */
export function denominationLineTotal(denominationPiasters: number, count: DenominationCount): number {
  return (count.packs * 100 + count.loose) * denominationPiasters;
}

/** Total piasters for a v2 count. Unknown keys are ignored (schema rejects them on input). */
export function cashCountTotalV2(count: CashCountV2): number {
  let total = 0;
  for (const [key, value] of Object.entries(count.counts)) {
    if (!value) continue;
    const denom = Number(key);
    if (!Number.isInteger(denom) || !DENOM_SET.has(denom)) continue;
    total += denominationLineTotal(denom, value);
  }
  return total;
}

/** Total piasters for legacy shape: "200".."1" are piece counts, "loose" is piasters. */
export function cashCountTotalLegacy(count: CashCountLegacy): number {
  let total = 0;
  for (const [key, value] of Object.entries(count)) {
    if (typeof value !== "number" || !Number.isFinite(value)) continue;
    if (key === "loose") {
      total += value;
    } else {
      const pounds = Number(key);
      if (Number.isInteger(pounds) && pounds > 0) total += value * pounds * 100;
    }
  }
  return total;
}

export function isCashCountV2(value: unknown): value is CashCountV2 {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const v = (value as { v?: unknown }).v;
  return v === 2 && typeof (value as { counts?: unknown }).counts === "object" && (value as { counts?: unknown }).counts !== null && !Array.isArray((value as { counts?: unknown }).counts);
}

export function parseCashCountStored(raw: unknown): CashCountStored | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  if (isCashCountV2(raw)) return raw as CashCountV2;
  // Legacy: no v, numeric values
  const obj = raw as Record<string, unknown>;
  if ("v" in obj) return null;
  const out: CashCountLegacy = {};
  for (const [k, val] of Object.entries(obj)) {
    if (typeof val === "number" && Number.isFinite(val)) out[k] = val;
  }
  return Object.keys(out).length > 0 ? out : null;
}

export function cashCountTotalStored(raw: unknown): number | null {
  const parsed = parseCashCountStored(raw);
  if (!parsed) return null;
  return isCashCountV2(parsed) ? cashCountTotalV2(parsed) : cashCountTotalLegacy(parsed);
}
