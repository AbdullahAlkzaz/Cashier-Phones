/**
 * Recurring expenses: one place for the Cairo calendar, period keys and status.
 * The server uses it to validate payments / skips and to list periods; the UI uses the
 * same result to draw the badge. Nothing here is stored in the database.
 */

export type RecurringPeriod = "weekly" | "monthly" | "yearly";
export type RecurringStatus = "upcoming" | "due" | "overdue";

export interface RecurringRule {
  period: RecurringPeriod;
  /** weekly 0=Sunday..6=Saturday, monthly / yearly 1-28. */
  due_day: number;
  /** yearly only, 1-12. */
  due_month?: number | null;
  remind_days_before?: number | null;
  /** First period that can be due, "YYYY-MM-DD" in the Cairo calendar. */
  start_date: string;
}

export interface HandledPeriod {
  period_key: string;
}

export interface RecurringPeriodView {
  period_key: string;
  /** Cairo calendar date "YYYY-MM-DD". */
  due_date: string;
  status: RecurringStatus;
  /** Negative when late, zero today, positive when coming. */
  days_until_due: number;
}

const DAY = 86_400_000;
const pad = (value: number) => String(value).padStart(2, "0");

/** Calendar date in Africa/Cairo, "YYYY-MM-DD". */
export function cairoDateString(at: Date = new Date()): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Africa/Cairo",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(at);
}

function dayNumber(date: string): number {
  const [y, m, d] = date.split("-").map(Number);
  if (!y || !m || !d || m < 1 || m > 12 || d < 1 || d > 31)
    throw new Error(`invalid calendar date: ${date}`);
  return Math.floor(Date.UTC(y, m - 1, d) / DAY);
}

function fromDayNumber(n: number): string {
  return new Date(n * DAY).toISOString().slice(0, 10);
}

function mondayOf(date: string): string {
  const n = dayNumber(date);
  const weekDay = new Date(n * DAY).getUTCDay(); // 0 = Sunday
  return fromDayNumber(n - ((weekDay + 6) % 7));
}

/** ISO week key of a Cairo calendar date, e.g. "2026-W49" (the year of its Thursday). */
export function isoWeekKey(date: string): string {
  const monday = dayNumber(mondayOf(date));
  const thursday = fromDayNumber(monday + 3);
  const [year] = thursday.split("-").map(Number) as [number];
  const jan4Monday = dayNumber(mondayOf(`${year}-01-04`));
  const week = Math.floor((monday - jan4Monday) / 7) + 1;
  return `${year}-W${pad(week)}`;
}

function periodFor(rule: RecurringRule, anchor: string): { period_key: string; due_date: string } {
  if (rule.period === "weekly") {
    const monday = dayNumber(mondayOf(anchor));
    // 0=Sunday (the last day of the ISO week), 1=Monday ... 6=Saturday.
    const offset = (rule.due_day + 6) % 7;
    const due = fromDayNumber(monday + offset);
    return { period_key: isoWeekKey(due), due_date: due };
  }
  if (rule.period === "monthly") {
    const month = anchor.slice(0, 7);
    return { period_key: month, due_date: `${month}-${pad(rule.due_day)}` };
  }
  const year = anchor.slice(0, 4);
  return {
    period_key: year,
    due_date: `${year}-${pad(rule.due_month ?? 1)}-${pad(rule.due_day)}`,
  };
}

/** A bounded window: the last few payable periods plus the next one (for reminders). */
function anchors(rule: RecurringRule, today: string): string[] {
  const out: string[] = [];
  if (rule.period === "weekly") {
    const first = dayNumber(mondayOf(rule.start_date));
    const current = dayNumber(mondayOf(today));
    for (let n = Math.max(first, current - 28); n <= current + 7; n += 7)
      out.push(fromDayNumber(n));
  } else if (rule.period === "monthly") {
    const [sy, sm] = rule.start_date.split("-").map(Number) as [number, number];
    const [cy, cm] = today.split("-").map(Number) as [number, number];
    const first = sy * 12 + sm - 1;
    const current = cy * 12 + cm - 1;
    for (let i = Math.max(first, current - 3); i <= current + 1; i++)
      out.push(`${String(Math.floor(i / 12)).padStart(4, "0")}-${pad((i % 12) + 1)}-01`);
  } else {
    const first = Number(rule.start_date.slice(0, 4));
    const current = Number(today.slice(0, 4));
    for (let y = Math.max(first, current - 1); y <= current + 1; y++) out.push(`${y}-01-01`);
  }
  return out;
}

/**
 * The unpaid periods to show: overdue, due today, or due within `remind_days_before`.
 * Paid and skipped periods are hidden; at most the last three unpaid periods are returned.
 */
export function recurringPeriods(
  rule: RecurringRule,
  opts: { now?: Date | undefined; handled?: Array<string | HandledPeriod> | undefined } = {},
): RecurringPeriodView[] {
  const today = cairoDateString(opts.now);
  const handled = new Set(
    (opts.handled ?? []).map((h) => (typeof h === "string" ? h : h.period_key)),
  );
  const remind = rule.remind_days_before ?? 3;
  const found: RecurringPeriodView[] = [];
  for (const anchor of anchors(rule, today)) {
    const { period_key, due_date } = periodFor(rule, anchor);
    if (due_date < rule.start_date || handled.has(period_key)) continue;
    const days_until_due = dayNumber(due_date) - dayNumber(today);
    const status: RecurringStatus | null =
      days_until_due < 0
        ? "overdue"
        : days_until_due === 0
          ? "due"
          : days_until_due <= remind
            ? "upcoming"
            : null;
    if (status)
      found.push({ period_key, due_date, status, days_until_due });
  }
  return found
    .sort((a, b) => (a.due_date < b.due_date ? -1 : a.due_date > b.due_date ? 1 : 0))
    .slice(-3);
}

/** Colour only; the wording lives in the renderer's Arabic strings. */
export function recurringStatusTone(status: RecurringStatus): "amber" | "green" | "red" {
  if (status === "overdue") return "red";
  if (status === "due") return "amber";
  return "green";
}
