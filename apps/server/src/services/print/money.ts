/** Piasters (integer) -> "1,250" or "1,250.50". Display only; never used for math. */
export function formatPiasters(value: number): string {
  const negative = value < 0;
  const abs = Math.abs(Math.trunc(value));
  const pounds = Math.floor(abs / 100);
  const piasters = abs % 100;
  const int = String(pounds).replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  const text = piasters === 0 ? int : `${int}.${String(piasters).padStart(2, "0")}`;
  return negative ? `-${text}` : text;
}

export const CURRENCY = "ج.م";

/** Stored UTC ISO ("...T...Z" or "YYYY-MM-DD HH:MM:SS") -> "2026/11/21 14:05" in Africa/Cairo. Date-only values are kept as-is. */
export function formatCairoDateTime(value: string): string {
  const v = value.trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(v)) return v.replace(/-/g, "/");
  const iso = /[zZ]|[+-]\d{2}:?\d{2}$/.test(v)
    ? v.replace(" ", "T")
    : `${v.replace(" ", "T")}Z`;
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return v;
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: "Africa/Cairo",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).formatToParts(d);
  const get = (t: string) => parts.find((p) => p.type === t)?.value ?? "";
  return `${get("year")}/${get("month")}/${get("day")} ${get("hour")}:${get("minute")}`;
}
