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
  const digits = normalizeSearchDigits(value);
  if (!/^\d+$/.test(digits)) return undefined;
  const number = Number(digits);
  return Number.isSafeInteger(number) ? number : undefined;
}

/** Escape LIKE wildcards so old exact-substring behaviour is preserved for text. */
export function likePattern(value: string): string {
  return `%${value.replace(/[\\%_]/g, "\\$&")}%`;
}

export const LIKE_ESCAPE = " ESCAPE '\\'";
