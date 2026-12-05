const cairoDateFmt = new Intl.DateTimeFormat("en-US", {
  timeZone: "Africa/Cairo",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
});

/**
 * Calendar date in Africa/Cairo, "YYYY-MM-DD".
 * Uses formatToParts so the output never depends on the locale's date pattern.
 */
export function cairoDate(at: Date = new Date()): string {
  const parts = cairoDateFmt.formatToParts(at);
  const get = (type: Intl.DateTimeFormatPartTypes): string =>
    parts.find((part) => part.type === type)?.value ?? "";
  return `${get("year")}-${get("month")}-${get("day")}`;
}
