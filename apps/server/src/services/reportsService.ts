import { z } from "zod";
import { cairoDate, cairoDayRange } from "./cairoTime.js";

const isoDay = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "صيغة التاريخ يجب أن تكون YYYY-MM-DD");

export const periodQuerySchema = z
  .object({
    date_from: isoDay,
    date_to: isoDay,
  })
  .superRefine((value, ctx) => {
    if (value.date_from > value.date_to) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["date_from"],
        message: "تاريخ البداية يجب أن يكون قبل تاريخ النهاية أو مساوياً له",
      });
    }
    const from = Date.parse(`${value.date_from}T00:00:00Z`);
    const to = Date.parse(`${value.date_to}T00:00:00Z`);
    const days = Math.floor((to - from) / 86_400_000) + 1;
    if (days > 366) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["date_to"],
        message: "الفترة لا يمكن أن تتجاوز 366 يوماً",
      });
    }
  });

export type Period = {
  from: string;
  to: string;
  fromUtc: string;
  toUtc: string;
};

/** Validates YYYY-MM-DD bounds and returns Cairo-day UTC range using cairoDayRange only. */
export function resolvePeriod(date_from: string, date_to: string): Period {
  const parsed = periodQuerySchema.parse({ date_from, date_to });
  const from = parsed.date_from;
  const to = parsed.date_to;
  return {
    from,
    to,
    fromUtc: cairoDayRange(from).from,
    toUtc: cairoDayRange(to).to,
  };
}

function monthBounds(year: number, month: number): { from: string; to: string } {
  const last = new Date(Date.UTC(year, month, 0)).getUTCDate();
  const m = String(month).padStart(2, "0");
  return { from: `${year}-${m}-01`, to: `${year}-${m}-${String(last).padStart(2, "0")}` };
}

function shiftMonth(year: number, month: number, delta: number): { year: number; month: number } {
  const d = new Date(Date.UTC(year, month - 1 + delta, 1));
  return { year: d.getUTCFullYear(), month: d.getUTCMonth() + 1 };
}

export function getReportsContext(now: Date = new Date()) {
  const today = cairoDate(now);
  const [year, month] = today.split("-").map(Number) as [number, number];
  const current = monthBounds(year, month);
  const prev = shiftMonth(year, month, -1);
  const previous = monthBounds(prev.year, prev.month);
  return {
    today,
    current_month: { ...current },
    previous_month: { ...previous },
  };
}
