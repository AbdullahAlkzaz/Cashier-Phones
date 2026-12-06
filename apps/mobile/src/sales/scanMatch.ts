import { normalizeDigits } from "./qtyInput";

/** A scanned or typed code with Arabic digits turned into 0-9 and the edges trimmed. */
export function normalizeCode(text: string): string {
  return normalizeDigits(text).trim();
}

/** Barcodes and IMEIs are long digit strings; anything shorter is treated as a name search. */
export function looksLikeCode(text: string): boolean {
  return /^\d{6,}$/.test(normalizeCode(text));
}

export function findExactBarcode<T extends { barcode?: string | null }>(items: T[], code: string): T | undefined {
  const wanted = normalizeCode(code);
  if (!wanted) return undefined;
  return items.find((item) => (item.barcode ?? "").trim() === wanted);
}

export function findExactImei<T extends { imei: string; imei2?: string | null }>(items: T[], code: string): T | undefined {
  const wanted = normalizeCode(code);
  if (!wanted) return undefined;
  return items.find((item) => item.imei.trim() === wanted || (item.imei2 ?? "").trim() === wanted);
}
