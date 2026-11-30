const ARABIC_DIGITS = /[٠-٩]/g;
const EXTENDED_ARABIC_DIGITS = /[۰-۹]/g;

/** UI may show Arabic-Indic digits; stored invoice numbers are always Western. */
export function normalizeSearchDigits(value: string): string {
  return value
    .replace(ARABIC_DIGITS, (digit) => String(digit.charCodeAt(0) - 0x0660))
    .replace(EXTENDED_ARABIC_DIGITS, (digit) => String(digit.charCodeAt(0) - 0x06f0))
    .trim();
}

/**
 * A search made only of digits is an exact document-number lookup. Anything else
 * remains a text search, so names, phone numbers and IMEIs keep working.
 */
export function numericSearch(value: string): number | undefined {
  const digits = numericSearchText(value);
  if (digits === undefined) return undefined;
  const number = Number(digits);
  return Number.isSafeInteger(number) ? number : undefined;
}

/** Digits-only searches keep the normalized text so leading zeros are never silently dropped. */
export function numericSearchText(value: string): string | undefined {
  const digits = normalizeSearchDigits(value);
  return /^\d+$/.test(digits) ? digits : undefined;
}

/** Exact number first, then any number containing the digits (2 -> #2, #12, #20…). */
export function numberSearchWhere(column: string): string {
  return `(CAST(${column} AS TEXT) = ? OR CAST(${column} AS TEXT) LIKE ?${LIKE_ESCAPE})`;
}

export function numberSearchOrder(column: string): string {
  return `CASE WHEN CAST(${column} AS TEXT) = ? THEN 0 ELSE 1 END, `;
}

/** Escape LIKE wildcards so old exact-substring behaviour is preserved for text. */
export function likePattern(value: string): string {
  return `%${value.replace(/[\\%_]/g, "\\$&")}%`;
}

export const LIKE_ESCAPE = " ESCAPE '\\'";
