export type DashboardPreset = "today" | "week" | "month" | "prevMonth";
export type DateRange = { from: string; to: string };

const DAY_MS = 86_400_000;

const cairoDateFmt = new Intl.DateTimeFormat("en-CA", {
  timeZone: "Africa/Cairo",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
});

export function cairoToday(now: Date = new Date()): string {
  return cairoDateFmt.format(now);
}

const parseIso = (iso: string): number => Date.parse(`${iso}T00:00:00Z`);
const toIso = (ms: number): string => new Date(ms).toISOString().slice(0, 10);

export function addDays(iso: string, days: number): string {
  return toIso(parseIso(iso) + days * DAY_MS);
}

export function daysBetween(from: string, to: string): number {
  return Math.round((parseIso(to) - parseIso(from)) / DAY_MS) + 1;
}

/** Dashboard periods on the Cairo calendar. Month means month to date (same as desktop). */
export function periodFor(preset: DashboardPreset, today: string): DateRange {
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

/** Percent change with one decimal. null when there is no positive baseline. */
export function changePercent(current: number, previous: number): number | null {
  if (previous <= 0) return null;
  return Math.round(((current - previous) / previous) * 1000) / 10;
}

const AR_MONTHS = [
  "يناير",
  "فبراير",
  "مارس",
  "أبريل",
  "مايو",
  "يونيو",
  "يوليو",
  "أغسطس",
  "سبتمبر",
  "أكتوبر",
  "نوفمبر",
  "ديسمبر",
] as const;

export function formatArabicDayMonth(iso: string): string {
  const day = Number(iso.slice(8, 10));
  const month = Number(iso.slice(5, 7));
  const name = AR_MONTHS[month - 1] ?? "";
  return `${day} ${name}`;
}

export function comparisonLabel(prev: DateRange): string {
  return `مقارنة بـ ${formatArabicDayMonth(prev.from)} ← ${formatArabicDayMonth(prev.to)}`;
}

export type DailyValue = { date: string; value: number };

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

export type ChartBar = {
  key: string;
  label: string;
  value: number;
  heightPct: number;
};

function labelStep(length: number): number {
  if (length <= 7) return 1;
  if (length <= 14) return 2;
  if (length <= 21) return 3;
  return 5;
}

/** Nice axis step for chart ticks (piasters). */
export function niceAxisStep(max: number): number {
  if (!Number.isFinite(max) || max <= 0) return 100;
  const rough = max / 3;
  const pow = Math.pow(10, Math.floor(Math.log10(rough)));
  const f = rough / pow;
  const nice = f <= 1 ? 1 : f <= 2 ? 2 : f <= 5 ? 5 : 10;
  return nice * pow;
}

/** Piasters -> compact pounds label for axis (e.g. 200000 piasters = 2000 EGP -> 2k). */
export function compactPiastersLabel(piasters: number): string {
  const pounds = Math.round(Math.abs(piasters) / 100);
  const sign = piasters < 0 && pounds > 0 ? "-" : "";
  const trim = (n: number) => String(Math.round(n * 10) / 10);
  if (pounds >= 1_000_000) return `${sign}${trim(pounds / 1_000_000)}m`;
  if (pounds >= 1_000) return `${sign}${trim(pounds / 1_000)}k`;
  return `${sign}${pounds}`;
}

export function chartTicks(maxValue: number): { top: number; ticks: number[] } {
  const step = niceAxisStep(maxValue);
  const top = step * 3;
  return { top, ticks: [0, step, step * 2, top] };
}

/** Builds chart bars for a date range. Missing days become zero; no division by zero. */
export function buildDailySalesBars(
  rows: DailyValue[],
  from: string,
  to: string,
): { bars: ChartBar[]; maxValue: number; allZero: boolean; average: number; top: number; ticks: number[] } {
  const filled = fillDaily(rows, from, to);
  const maxValue = filled.reduce((m, r) => Math.max(m, r.value), 0);
  const { top, ticks } = chartTicks(maxValue);
  const step = labelStep(filled.length);
  const last = filled.length - 1;
  const total = filled.reduce((sum, r) => sum + r.value, 0);
  const average = filled.length > 0 ? Math.round(total / filled.length) : 0;
  const bars = filled.map((row, index) => {
    const day = String(Number(row.date.slice(8, 10)));
    const showLabel = index === 0 || index === last || index % step === 0;
    return {
      key: row.date,
      label: showLabel ? day : "",
      value: row.value,
      heightPct: top > 0 ? Math.round((row.value / top) * 100) : 0,
    };
  });
  return { bars, maxValue, allZero: maxValue <= 0, average, top, ticks };
}

export function averageDaily(total: number, from: string, to: string): number {
  const days = daysBetween(from, to);
  if (days <= 0) return 0;
  return Math.round(total / days);
}

export type SearchNavTarget =
  | { route: "sales"; kind: "sale"; id: number }
  | { route: "repairs"; kind: "repair"; id: number }
  | { route: "purchases"; kind: "purchase"; id: number }
  | { route: "inventory"; kind: "product"; id: number };

/** Maps a global search result to a detail screen target. Unknown/unsupported => null (safe). */
export function searchResultNavigationTarget(result: {
  type: string;
  id: number;
  route?: string;
}): SearchNavTarget | null {
  if (!Number.isInteger(result.id) || result.id <= 0) return null;
  switch (result.type) {
    case "sale":
      return { route: "sales", kind: "sale", id: result.id };
    case "repair":
      return { route: "repairs", kind: "repair", id: result.id };
    case "purchase":
      return { route: "purchases", kind: "purchase", id: result.id };
    case "product":
      return { route: "inventory", kind: "product", id: result.id };
    // phone/customer/supplier have no safe by-id deep open wired from dashboard.
    default:
      return null;
  }
}
