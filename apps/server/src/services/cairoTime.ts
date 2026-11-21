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

/** SQLite datetime('now') format, UTC. */
export function sqliteUtc(at: Date): string {
  return at.toISOString().slice(0, 19).replace("T", " ");
}

function firstInstantOf(date: string): Date {
  const [y, m, d] = date.split("-").map(Number) as [number, number, number];
  const base = Date.UTC(y, m - 1, d) - 4 * 3_600_000; // Cairo is UTC+2/+3, so the day starts within 4h before UTC midnight
  for (let i = 0; i < 14; i++) {
    const t = new Date(base + i * 1_800_000);
    if (cairoDate(t) === date) return t;
  }
  throw new Error(`cannot resolve Cairo day ${date}`);
}

/**
 * [from, to) of one Cairo calendar day as SQLite UTC strings.
 * Walks forward instead of assuming 00:00 exists: Egypt's DST change skips midnight.
 */
export function cairoDayRange(date: string): { from: string; to: string } {
  const [y, m, d] = date.split("-").map(Number) as [number, number, number];
  const next = new Date(Date.UTC(y, m - 1, d + 1)).toISOString().slice(0, 10);
  return { from: sqliteUtc(firstInstantOf(date)), to: sqliteUtc(firstInstantOf(next)) };
}
