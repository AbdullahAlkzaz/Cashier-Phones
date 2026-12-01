/**
 * ONE Arabic/Latin search normalizer, used by JS and by SQL.
 * SQL uses only built-in replace()/lower()/trim(), never a registered function,
 * so writes (triggers/backfill) do not depend on a particular DB connection.
 */

const ALEF_VARIANTS = ["أ", "إ", "آ", "ٱ"] as const;
const DIACRITICS = Array.from({ length: 0x0652 - 0x064b + 1 }, (_, i) =>
  String.fromCharCode(0x064b + i),
);
const EXTRA_MARKS = ["\u0670", "\u0640"] as const; // superscript alef, tatweel
const ARABIC_DIGITS = "٠١٢٣٤٥٦٧٨٩";
const PERSIAN_DIGITS = "۰۱۲۳۴۵۶۷۸۹";
const WHITESPACE = ["\t", "\n", "\r"] as const;

type Replacement = readonly [from: string, to: string];

/** Ordered exactly as the SQL expression builder below. */
export const SEARCH_NORMALIZE_REPLACEMENTS: readonly Replacement[] = [
  ...ALEF_VARIANTS.map((ch) => [ch, "ا"] as const),
  ["ى", "ي"],
  ["ئ", "ي"],
  ["ؤ", "و"],
  ["ة", "ه"],
  ...DIACRITICS.map((ch) => [ch, ""] as const),
  ...EXTRA_MARKS.map((ch) => [ch, ""] as const),
  ...Array.from(ARABIC_DIGITS, (ch, i) => [ch, String(i)] as const),
  ...Array.from(PERSIAN_DIGITS, (ch, i) => [ch, String(i)] as const),
  ...WHITESPACE.map((ch) => [ch, " "] as const),
];

export function normalizeSearchText(input: string): string {
  let value = input.replace(/[A-Z]/g, (ch) => ch.toLowerCase());
  for (const [from, to] of SEARCH_NORMALIZE_REPLACEMENTS)
    value = value.split(from).join(to);
  return value.replace(/ {2,}/g, " ").trim();
}

function sqlLiteral(value: string): string {
  return `'${value.replace(/'/g, "''")}'`;
}

/**
 * SQL twin of normalizeSearchText(). `expr` is any SQL text expression.
 * Five collapse passes handle runs up to 32 spaces, then trim().
 */
export function sqlNormalize(expr: string): string {
  let sql = `lower(${expr})`;
  for (const [from, to] of SEARCH_NORMALIZE_REPLACEMENTS)
    sql = `replace(${sql}, ${sqlLiteral(from)}, ${sqlLiteral(to)})`;
  for (let pass = 0; pass < 5; pass += 1)
    sql = `replace(${sql}, '  ', ' ')`;
  return `trim(${sql})`;
}
