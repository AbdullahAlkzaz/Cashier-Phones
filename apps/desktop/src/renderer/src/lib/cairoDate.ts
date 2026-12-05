const dateFmt = new Intl.DateTimeFormat("en-CA", {
  timeZone: "Africa/Cairo",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
});

/** Calendar date in Cairo, "YYYY-MM-DD". */
export function cairoDate(at: Date = new Date()): string {
  return dateFmt.format(at);
}
