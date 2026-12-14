import { normalizeCode } from "../sales/scanMatch";

/**
 * A scan in the products list opens a product only when exactly one result has that exact
 * barcode. Anything else (none, several, empty code) leaves the scanned text in the search box.
 */
export function findSingleBarcodeMatch<T extends { barcode?: string | null }>(
  items: T[],
  code: string,
): T | null {
  const wanted = normalizeCode(code);
  if (!wanted) return null;
  const matches = items.filter((item) => (item.barcode ?? "").trim() === wanted);
  return matches.length === 1 ? matches[0]! : null;
}
