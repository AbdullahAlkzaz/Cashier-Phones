/** Turns Arabic-Indic (٠-٩) and Persian (۰-۹) digits into 0-9, so a phone keyboard in Arabic still works. */
export function normalizeDigits(text: string): string {
  return text.replace(/[\u0660-\u0669\u06F0-\u06F9]/g, (ch) => {
    const code = ch.charCodeAt(0);
    return String(code >= 0x06f0 ? code - 0x06f0 : code - 0x0660);
  });
}

/** The quantity typed into a cart line: a whole number of at least 1, or null while it is empty or 0. */
export function parseQtyInput(text: string): number | null {
  const digits = normalizeDigits(text).replace(/\D/g, "").slice(0, 6);
  if (!digits) return null;
  const n = Number(digits);
  return n >= 1 ? n : null;
}
