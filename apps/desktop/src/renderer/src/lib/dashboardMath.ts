export type Preset = "today" | "week" | "month" | "prevMonth";
export type DateRange = { from: string; to: string };
export type DailyValue = { date: string; value: number };

const DAY_MS = 86_400_000;
const parseIso = (iso: string): number => Date.parse(`${iso}T00:00:00Z`);
const toIso = (ms: number): string => new Date(ms).toISOString().slice(0, 10);

const cairoDateFmt = new Intl.DateTimeFormat("en-CA", {
  timeZone: "Africa/Cairo",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
});
const cairoHourFmt = new Intl.DateTimeFormat("en-GB", {
  timeZone: "Africa/Cairo",
  hour: "numeric",
  hourCycle: "h23",
});

/** Calendar date in Cairo, "YYYY-MM-DD". */
export function cairoToday(now: Date = new Date()): string {
  return cairoDateFmt.format(now);
}

/** Hour of the day in Cairo, 0 to 23. */
export function cairoHour(now: Date = new Date()): number {
  return Number(cairoHourFmt.format(now)) % 24;
}

export function greetingKey(hour: number): "greetingMorning" | "greetingEvening" {
  return hour < 12 ? "greetingMorning" : "greetingEvening";
}

export function addDays(iso: string, days: number): string {
  return toIso(parseIso(iso) + days * DAY_MS);
}

export function daysBetween(from: string, to: string): number {
  return Math.round((parseIso(to) - parseIso(from)) / DAY_MS) + 1;
}

/** Dashboard periods on the Cairo calendar. Month means month to date. */
export function periodFor(preset: Preset, today: string): DateRange {
  if (preset === "today") return { from: today, to: today };
  if (preset === "week") return { from: addDays(today, -6), to: today };
  const first = `${today.slice(0, 8)}01`;
  if (preset === "month") return { from: first, to: today };
  const prevLast = addDays(first, -1);
  return { from: `${prevLast.slice(0, 8)}01`, to: prevLast };
}

/** The period of the same length that ends the day before `from`. */
export function previousRange(from: string, to: string): DateRange {
  const length = daysBetween(from, to);
  const prevTo = addDays(from, -1);
  return { from: addDays(prevTo, -(length - 1)), to: prevTo };
}

/** Reports return only days with activity; charts need every calendar day. */
export function fillDaily(rows: DailyValue[], from: string, to: string): DailyValue[] {
  const length = daysBetween(from, to);
  if (length < 1 || length > 400) return [];
  const byDate = new Map<string, number>();
  for (const row of rows) byDate.set(row.date, (byDate.get(row.date) ?? 0) + row.value);
  const out: DailyValue[] = [];
  for (let i = 0; i < length; i++) {
    const date = addDays(from, i);
    out.push({ date, value: byDate.get(date) ?? 0 });
  }
  return out;
}

/** Percent change with one decimal. null when there is no positive baseline. */
export function changePercent(current: number, previous: number): number | null {
  if (previous <= 0) return null;
  return Math.round(((current - previous) / previous) * 1000) / 10;
}

/** Piasters to a short axis label in pounds: 1500 EGP becomes 1.5ك, 2.5 million becomes 2.5م. */
export function compactAmount(piasters: number): string {
  const pounds = Math.round(Math.abs(piasters) / 100);
  const sign = piasters < 0 && pounds > 0 ? "-" : "";
  const trim = (n: number) => String(Math.round(n * 10) / 10);
  if (pounds >= 1_000_000) return `${sign}${trim(pounds / 1_000_000)}م`;
  if (pounds >= 1_000) return `${sign}${trim(pounds / 1_000)}ك`;
  return `${sign}${pounds}`;
}

/** "2026-12-05" to "5/12". */
export function dayLabel(date: string): string {
  return `${Number(date.slice(8, 10))}/${Number(date.slice(5, 7))}`;
}
