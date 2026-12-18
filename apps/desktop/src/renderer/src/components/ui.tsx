import type {
  ButtonHTMLAttributes,
  HTMLAttributes,
  InputHTMLAttributes,
  ReactNode,
  SelectHTMLAttributes,
} from "react";
import {
  forwardRef,
  isValidElement,
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { createPortal } from "react-dom";
import { MoreHorizontal, X } from "lucide-react";
import type { LucideIcon } from "lucide-react";
import { formatCompactAmount, formatCompactNumber, formatMoney } from "@cashier/shared";

export function Button({
  variant = "primary",
  className = "",
  ...p
}: ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: "primary" | "success" | "ghost" | "warning" | "danger";
}) {
  const v = {
    primary:
      "bg-brand text-white shadow-[0_4px_12px_rgba(47,85,212,.28)] hover:bg-brand-dark",
    success: "bg-emerald-600 text-white hover:bg-emerald-700",
    ghost: "bg-transparent text-slate-600 border border-line hover:bg-white",
    warning:
      "border border-amber-200 bg-amber-50 text-amber-800 hover:bg-amber-100",
    danger: "border border-red-200 bg-white text-red-700 hover:bg-red-50",
  }[variant];
  return (
    <button
      {...p}
      className={`${/(^|\s)h-/.test(className) ? "" : "h-[46px]"} ${/(^|\s)px-/.test(className) ? "" : "px-5"} inline-flex items-center justify-center whitespace-nowrap rounded-xl font-bold transition disabled:opacity-50 disabled:cursor-not-allowed disabled:shadow-none focus:outline-none focus-visible:ring-2 focus-visible:ring-brand/40 ${v} ${className}`}
    />
  );
}

export function Field({
  label,
  error,
  children,
}: {
  label: string;
  error?: string;
  children: ReactNode;
}) {
  return (
    <label className="block">
      <span className="block mb-1.5 text-[13px] font-semibold text-slate-600">
        {label}
      </span>
      {children}
      {error && (
        <span className="block mt-1 text-sm text-red-600">{error}</span>
      )}
    </label>
  );
}

const fieldClass =
  "w-full h-[46px] px-3.5 rounded-xl border border-line bg-white text-sm text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-brand/40 focus:border-brand";

export const Input = forwardRef<HTMLInputElement, InputHTMLAttributes<HTMLInputElement>>(
  function Input(p, ref) {
    return <input ref={ref} {...p} className={`${fieldClass} ${p.className ?? ""}`} />;
  },
);

export function Select(p: SelectHTMLAttributes<HTMLSelectElement>) {
  return <select {...p} className={`${fieldClass} ${p.className ?? ""}`} />;
}

export function Card({
  children,
  className = "",
  ...props
}: HTMLAttributes<HTMLDivElement>) {
  return (
    <div
      {...props}
      className={`bg-white rounded-[20px] border border-slate-200 shadow-sm p-6 [&>div.tbl]:rounded-none [&>div.tbl]:border-0 ${className}`}
    >
      {children}
    </div>
  );
}

export function Table({ children }: { children: ReactNode }) {
  return (
    <div className="tbl overflow-x-auto rounded-xl border border-slate-200">
      <table className="w-full text-sm text-right [&_thead]:bg-slate-50 [&_th]:font-semibold [&_th]:text-slate-600">
        {children}
      </table>
    </div>
  );
}

export function IconButton({
  icon: Icon,
  label,
  variant = "ghost",
  className = "",
  ...p
}: ButtonHTMLAttributes<HTMLButtonElement> & {
  icon: LucideIcon;
  label: string;
  variant?: "primary" | "success" | "ghost" | "warning";
}) {
  return (
    <Button
      {...p}
      variant={variant}
      title={label}
      aria-label={label}
      className={`w-[46px] px-0 ${className}`}
    >
      <Icon className="h-5 w-5" aria-hidden="true" />
    </Button>
  );
}

/* ───────── numbers & shared visual tokens ───────── */

export type Digits = "arabic" | "western";
const AR_DIGITS = "٠١٢٣٤٥٦٧٨٩";

/** Numbers follow the UI digit setting; Western (0-9) is the default. */
export function formatCount(value: number | string, digits: Digits = "western"): string {
  const raw = String(value).trim();
  const n = typeof value === "number" ? value : Number(raw.replace(/[٠-٩]/g, (d) => String(AR_DIGITS.indexOf(d))).replace(/,/g, ""));
  const text = Number.isFinite(n) && /^-?[0-9]+(\.[0-9]+)?$/.test(String(value).trim().replace(/[٠-٩]/g, (d) => String(AR_DIGITS.indexOf(d))).replace(/,/g, ""))
    ? new Intl.NumberFormat("en-US").format(n)
    : raw.replace(/[٠-٩]/g, (d) => String(AR_DIGITS.indexOf(d)));
  return digits === "western"
    ? text
    : text.replace(/\d/g, (d) => AR_DIGITS[Number(d)]!);
}

/** Piasters -> "3,609" (no currency). Whole amounts lose ".00"; fractions keep it. */
export function formatAmountNumber(
  piasters: number,
  digits: Digits = "western",
  group = true,
): string {
  const plain = formatMoney(piasters).replace(/\.00$/, "");
  const text = group ? plain : plain.replace(/,/g, "");
  return digits === "western"
    ? text
    : text.replace(/\d/g, (d) => AR_DIGITS[Number(d)]!);
}

const NBSP = "\u00a0";

/** Piasters -> "3,609\u00a0ج.م" via the same formatter used by <Money />. */
export function formatAmount(piasters: number, digits: Digits = "western"): string {
  return `${formatAmountNumber(piasters, digits)}${NBSP}ج.م`;
}

/**
 * One money renderer. Only the number is inside <bdi dir="ltr">; the currency label stays
 * outside, so RTL reads "250 ج.م" instead of reversing the whole phrase.
 */
export function Money({
  value,
  tone = "default",
  digits = "western",
  className = "",
  compact = false,
}: {
  value: number;
  tone?: "default" | "inherit" | "in" | "out" | "auto" | "success" | "payable";
  digits?: Digits;
  className?: string;
  compact?: boolean;
}) {
  const color =
    tone === "in" || tone === "success"
      ? "text-emerald-700"
      : tone === "out" || tone === "payable"
        ? "text-red-700"
        : tone === "auto"
          ? value < 0
            ? "text-red-700"
            : value > 0
              ? "text-emerald-700"
              : "text-slate-700"
          : tone === "inherit"
            ? ""
            : "text-slate-900";
  const full = formatAmountNumber(value, digits);
  const shown = compact ? formatCompactAmount(value, digits) : full;
  const title = compact && shown !== full ? `${formatMoney(value)} ج.م` : undefined;
  return (
    <span
      dir="rtl"
      title={title}
      className={`inline-flex whitespace-nowrap tabular-nums ${color} ${className}`}
    >
      <bdi dir="ltr">{shown}</bdi>
      {`${NBSP}ج.م`}
    </span>
  );
}

/** One badge for invoice settlement, shared by purchases, individuals and returns. */
export function paymentStatusBadge(
  status: "paid" | "partial" | "unpaid" | undefined,
): ReactNode {
  const badge = {
    paid: { label: "مسددة", className: "bg-emerald-50 text-emerald-700" },
    partial: { label: "جزئي", className: "bg-amber-50 text-amber-700" },
    unpaid: { label: "آجل", className: "bg-red-50 text-red-700" },
  }[status ?? "unpaid"];
  return (
    <span className={`rounded-full px-2 py-1 text-xs font-semibold ${badge.className}`}>
      {badge.label}
    </span>
  );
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

/** Cairo calendar day (YYYY-MM-DD) from an injectable clock. */
export function cairoDay(now: number = Date.now()): string {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: "Africa/Cairo",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(new Date(now));
  const part = (type: Intl.DateTimeFormatPartTypes) =>
    parts.find((item) => item.type === type)?.value ?? "";
  return `${part("year")}-${part("month")}-${part("day")}`;
}

/** "2026-11-30" -> "30 نوفمبر 2026" (Western digits, Arabic month). */
export function arabicDate(iso: string): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso);
  if (!match) return iso;
  const day = Number(match[3]);
  const month = Number(match[2]);
  if (month < 1 || month > 12 || day < 1 || day > 31) return iso;
  return `${day} ${AR_MONTHS[month - 1]} ${match[1]}`;
}

/** Due-day label: "30 نوفمبر"; the year appears only when it differs from the Cairo clock. */
export function arabicDateShort(iso: string, now: number = Date.now()): string {
  const full = arabicDate(iso);
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso);
  if (!match) return full;
  return match[1] === cairoDay(now).slice(0, 4) ? full.slice(0, -5) : full;
}

/** Stored UTC timestamp -> "18 نوفمبر · 3:45 م" in Africa/Cairo. */
export function arabicDateTime(utc: string | null | undefined, fallbackDate?: string): string {
  const raw = utc || fallbackDate || "";
  if (!raw) return "—";
  const iso = /[Zz]|[+-]\d{2}:?\d{2}$/.test(raw) ? raw : `${raw.replace(" ", "T")}Z`;
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return arabicDate(raw.slice(0, 10));
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: "Africa/Cairo",
    month: "2-digit",
    day: "2-digit",
    hour: "numeric",
    minute: "2-digit",
    hour12: true,
  }).formatToParts(date);
  const get = (type: Intl.DateTimeFormatPartTypes) =>
    parts.find((item) => item.type === type)?.value ?? "";
  const month = Number(get("month"));
  const day = Number(get("day"));
  const period = get("dayPeriod").toLowerCase().startsWith("a") ? "ص" : "م";
  return `${day} ${AR_MONTHS[month - 1] ?? ""} · ${get("hour")}:${get("minute")} ${period}`;
}

/** Plain-Arabic relative hint for a due day, measured against the injected Cairo clock. */
export function dueHint(
  dueDate: string,
  now: number = Date.now(),
): { label: string; overdue: boolean; days: number } {
  const parse = (value: string) => {
    const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
    return match
      ? Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3]))
      : Number.NaN;
  };
  const due = parse(dueDate);
  const today = parse(cairoDay(now));
  if (Number.isNaN(due) || Number.isNaN(today))
    return { label: "", overdue: false, days: 0 };
  const days = Math.round((due - today) / 86_400_000);
  if (days === 0) return { label: "اليوم", overdue: false, days };
  if (days === 1) return { label: "بعد يوم", overdue: false, days };
  if (days === 2) return { label: "بعد يومين", overdue: false, days };
  if (days > 0) return { label: `بعد ${days} أيام`, overdue: false, days };
  if (days === -1) return { label: "متأخر يوم", overdue: true, days };
  if (days === -2) return { label: "متأخر يومين", overdue: true, days };
  return { label: `متأخر ${Math.abs(days)} أيام`, overdue: true, days };
}

/** Piasters -> chart label built on the same number formatter as <Money />. */
export function formatChartMoney(piasters: number, digits: Digits = "western"): string {
  return formatAmount(Math.round(piasters), digits);
}

/** One blue palette for all charts; dashes carry meaning besides colour. */
export const CHART_PALETTE = {
  primary: "#2F55D4",
  secondary: "#6C8CEB",
  tertiary: "#9FB6F2",
  grid: "#E3E7F1",
  label: "#667089",
} as const;

export function StatCard({
  label,
  value,
  change,
  note,
  action,
  featured = false,
  tone = "default",
  className = "",
  icon: Icon,
  digits = "western",
  compact = false,
  onClick,
  selected = false,
  loading = false,
  error,
}: {
  label: string;
  value: number | string | ReactNode;
  change?: string;
  /** Small Arabic note under the value (e.g. minimum stock or revenue). */
  note?: ReactNode;
  action?: ReactNode;
  featured?: boolean;
  /** "payable" = legacy red card kept for backward compat; prefer warning/danger/info/success/neutral. */
  tone?: "default" | "payable" | "blue" | "amber" | "red" | "green" | "neutral" | "info" | "warning" | "danger" | "success";
  className?: string;
  icon?: LucideIcon;
  digits?: Digits;
  compact?: boolean;
  onClick?: () => void;
  selected?: boolean;
  loading?: boolean;
  error?: ReactNode;
}) {
  const toneKey =
    tone === "info" ? "blue"
    : tone === "warning" ? "amber"
    : tone === "danger" ? "red"
    : tone === "success" ? "success"
    : tone;
  const numberLike =
    typeof value === "number" ||
    isValidElement(value) ||
    (typeof value === "string" && /^-?\d[\d.,-]*(?:\s+(?:ألف|مليون|مليار))?$/.test(value.trim()));
  const fullValueTitle =
    compact && typeof value === "number"
      ? formatCount(value, digits)
      : undefined;
  const shown =
    typeof value === "number"
      ? compact
        ? formatCompactNumber(value, digits)
        : formatCount(value, digits)
      : typeof value === "string" && digits !== "western"
        ? value.replace(/\d/g, (d) => AR_DIGITS[Number(d)]!)
        : value;
  const payable = toneKey === "payable";
  const featuredCard = featured && !payable;
  const legacyLight = featured || payable;

  // Fixed card surface for every state: color lives on the number and the icon only.
  const palette: Record<
    "blue" | "amber" | "red" | "green" | "neutral",
    { value: string; block: string; icon: string; ring: string }
  > = {
    blue: { value: "text-blue-600", block: "bg-blue-50", icon: "text-blue-600", ring: "ring-blue-400" },
    amber: { value: "text-amber-600", block: "bg-amber-50", icon: "text-amber-600", ring: "ring-amber-400" },
    red: { value: "text-red-600", block: "bg-red-50", icon: "text-red-600", ring: "ring-red-400" },
    green: { value: "text-emerald-600", block: "bg-emerald-50", icon: "text-emerald-600", ring: "ring-emerald-400" },
    neutral: { value: "text-slate-600", block: "bg-slate-100", icon: "text-slate-500", ring: "ring-brand" },
  };
  const colorKey: keyof typeof palette =
    toneKey === "blue"
      ? "blue"
      : toneKey === "amber"
        ? "amber"
        : toneKey === "red"
          ? "red"
          : toneKey === "green" || toneKey === "success"
            ? "green"
            : "neutral";
  const colors = palette[colorKey];

  const selectedRing = selected ? `ring-2 ${colors.ring}` : "";
  const interactive = onClick
    ? "cursor-pointer transition hover:shadow-md focus:outline-none focus-visible:ring-2 focus-visible:ring-brand/40 active:translate-y-px"
    : "";

  // Legacy tones keep their old markup until those pages are restyled.
  const legacyContent = (
    <>
      <div className="flex items-center justify-between gap-2">
        <p className={`text-[13px] font-semibold ${legacyLight ? "text-white/80" : "text-slate-500"}`}>
          {label}
        </p>
        {Icon && <Icon className="h-5 w-5 text-white/80" aria-hidden="true" />}
      </div>
      {loading ? (
        <div className="mt-3 space-y-2" aria-hidden="true">
          <div className="h-7 w-20 animate-pulse rounded-lg bg-white/40" />
          <div className="h-3 w-28 animate-pulse rounded bg-white/25" />
        </div>
      ) : error ? (
        <p className="mt-2 text-sm font-medium text-white/90">{error}</p>
      ) : (
        <>
          <p className={`mt-2 ${numberLike ? "text-2xl font-bold ltr-num" : "text-sm font-normal text-white/85"}`}>
            {numberLike && typeof shown !== "object" ? <bdi dir="ltr">{shown}</bdi> : shown}
          </p>
          {change && (
            <p className="mt-1 text-xs font-semibold text-white/85">
              <bdi dir="ltr">{change}</bdi>
            </p>
          )}
          {note && <p className="mt-1 text-xs text-white/85">{note}</p>}
        </>
      )}
      {action && !loading && !error && (
        <div className="mt-3 [&>button]:!border-white/40 [&>button]:!bg-white [&>button]:!text-red-700 [&>button]:hover:!bg-red-50">
          {action}
        </div>
      )}
    </>
  );

  const content = legacyLight ? (
    legacyContent
  ) : (
    <div className="flex items-center gap-4">
      <div className="min-w-0 flex-1 text-right">
        <p className="text-[13px] font-semibold text-slate-500">{label}</p>
        {loading ? (
          <div className="mt-2 space-y-2" aria-hidden="true">
            <div className="h-7 w-20 animate-pulse rounded-lg bg-slate-200" />
            <div className="h-3 w-28 animate-pulse rounded bg-slate-100" />
          </div>
        ) : error ? (
          <p className="mt-2 text-xs font-medium text-red-600">{error}</p>
        ) : (
          <>
            <p
              title={fullValueTitle}
              className={`mt-2 ${
                numberLike
                  ? `overflow-hidden whitespace-nowrap text-2xl font-bold ltr-num ${colors.value}`
                  : "text-sm font-normal text-slate-500"
              }`}
            >
              {numberLike && typeof shown !== "object" ? <bdi dir="ltr">{shown}</bdi> : shown}
            </p>
            {change && (
              <p className="mt-1 text-xs font-semibold text-slate-500">
                <bdi dir="ltr">{change}</bdi>
              </p>
            )}
            {note && <p className="mt-1 text-xs text-slate-500">{note}</p>}
          </>
        )}
        {action && !loading && !error && <div className="mt-3">{action}</div>}
      </div>
      {Icon && (
        <span
          className={`flex h-12 w-12 shrink-0 items-center justify-center rounded-[14px] ${colors.block}`}
          aria-hidden="true"
        >
          <Icon className={`h-[26px] w-[26px] ${colors.icon}`} />
        </span>
      )}
    </div>
  );

  const baseClass = `w-full rounded-[20px] border p-5 shadow-sm text-right ${className} ${
    payable
      ? "border-red-200 bg-red-600 text-white shadow-[0_10px_24px_rgba(190,45,45,.20)]"
      : featuredCard
        ? "border-brand bg-gradient-to-bl from-brand to-brand-dark text-white shadow-[0_10px_24px_rgba(47,85,212,.22)]"
        : "border-slate-200 bg-white text-slate-900"
  } ${selectedRing} ${interactive}`;
  if (onClick) {
    return (
      <button type="button" onClick={onClick} aria-pressed={selected} data-stat-card className={baseClass}>
        {content}
      </button>
    );
  }
  return (
    <div data-stat-card className={baseClass}>
      {content}
    </div>
  );
}

export type Period = "week" | "month" | "all";
const PERIODS: Array<{ value: Period; label: string }> = [
  { value: "week", label: "أسبوع" },
  { value: "month", label: "شهر" },
  { value: "all", label: "الكل" },
];

export function PeriodFilter({
  value,
  onChange,
}: {
  value: Period;
  onChange: (period: Period) => void;
}) {
  return (
    <div
      role="group"
      aria-label="فلتر الفترة"
      className="inline-flex gap-1 rounded-xl bg-surface p-1"
    >
      {PERIODS.map((option) => (
        <button
          key={option.value}
          type="button"
          aria-pressed={option.value === value}
          onClick={() => onChange(option.value)}
          className={`rounded-lg px-3 py-1.5 text-xs font-bold transition focus:outline-none focus-visible:ring-2 focus-visible:ring-brand/40 ${
            option.value === value
              ? "bg-brand text-white shadow-sm"
              : "text-slate-600 hover:bg-white"
          }`}
        >
          {option.label}
        </button>
      ))}
    </div>
  );
}

export function ChartCard({
  title,
  period,
  onPeriodChange,
  loading = false,
  error = "",
  empty = false,
  emptyText = "لا توجد بيانات كافية للرسم بعد",
  onRetry,
  legend,
  summary,
  children,
}: {
  title: string;
  period: Period;
  onPeriodChange: (period: Period) => void;
  loading?: boolean;
  error?: string;
  empty?: boolean;
  emptyText?: string;
  onRetry?: () => void;
  legend?: ReactNode;
  /** Small meta line under the title (highest / lowest / latest price). */
  summary?: ReactNode;
  children: ReactNode;
}) {
  return (
    <Card className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-lg font-bold text-slate-900">{title}</h2>
          {summary && <div className="mt-1 text-xs text-slate-500">{summary}</div>}
        </div>
        <PeriodFilter value={period} onChange={onPeriodChange} />
      </div>
      {legend && <div className="flex flex-wrap gap-x-5 gap-y-2 text-xs text-slate-600">{legend}</div>}
      {loading ? (
        <div role="status" className="py-12 text-center text-slate-500">
          جاري تحميل الرسم…
        </div>
      ) : error ? (
        <div role="alert" className="space-y-3 py-8 text-center text-red-700">
          <p>{error}</p>
          {onRetry && <Button variant="ghost" onClick={onRetry}>إعادة المحاولة</Button>}
        </div>
      ) : empty ? (
        <div role="status" data-testid="chart-empty" className="py-12 text-center text-slate-500">
          {emptyText}
        </div>
      ) : (
        children
      )}
    </Card>
  );
}

/* ───────── SVG charts ───────── */

export type ChartPoint = { t: number; v: number };
export type ChartSeries = {
  id: string;
  label: string;
  points: ChartPoint[];
  color?: string;
  /** Different stroke patterns keep series distinguishable without relying on colour. */
  dash?: string;
  /** "step" keeps price changes honest; "dots" draws observations without a connecting line. */
  style?: "smooth" | "step" | "dots";
  markerSize?: number;
};

const smoothPath = (points: Array<[number, number]>): string => {
  if (!points.length) return "";
  let path = `M${points[0]![0]} ${points[0]![1]}`;
  for (let i = 1; i < points.length; i++) {
    const [x0, y0] = points[i - 1]!;
    const [x1, y1] = points[i]!;
    const mid = (x0 + x1) / 2;
    path += ` C${mid} ${y0} ${mid} ${y1} ${x1} ${y1}`;
  }
  return path;
};

/** Horizontal-then-vertical segments: a price stays put until the next document. */
const stepPath = (points: Array<[number, number]>): string => {
  if (!points.length) return "";
  let path = `M${points[0]![0]} ${points[0]![1]}`;
  for (let i = 1; i < points.length; i++) {
    const [x, y] = points[i]!;
    path += ` H${x} V${y}`;
  }
  return path;
};

/** Round axis steps to 1 / 2 / 5 × 10ⁿ so labels read 0, 50, 100, 150. */
export function niceAxisStep(range: number): number {
  const raw = Math.abs(range) > 0 ? range : 1;
  const magnitude = 10 ** Math.floor(Math.log10(raw));
  const normalized = raw / magnitude;
  const multiple = normalized <= 1 ? 1 : normalized <= 2 ? 2 : normalized <= 5 ? 5 : 10;
  return multiple * magnitude;
}

const axisDate = (t: number) =>
  new Intl.DateTimeFormat("ar-EG-u-ca-gregory-nu-latn", {
    day: "numeric",
    month: "short",
    timeZone: "UTC",
  }).format(new Date(t));

const axisDayKey = new Intl.DateTimeFormat("en-CA", {
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  timeZone: "Africa/Cairo",
});

/** When every point falls on the same Cairo day, the useful axis unit is the hour. */
const axisTime = (t: number) =>
  new Intl.DateTimeFormat("ar-EG-u-ca-gregory-nu-latn", {
    hour: "numeric",
    minute: "2-digit",
    hour12: true,
    timeZone: "Africa/Cairo",
  }).format(new Date(t));

export function LineAreaChart({
  series,
  digits = "western",
  compact = false,
}: {
  series: ChartSeries[];
  digits?: Digits;
  /** Short price-history chart: rounded axis, no smoothing and no filled area. */
  compact?: boolean;
}) {
  const uid = useId().replace(/:/g, "");
  const [hover, setHover] = useState<{ t: number; x: number; y: number } | null>(null);
  const all = series.flatMap((s) => s.points);
  if (all.length < 2)
    return (
      <div role="status" data-testid="chart-empty" className="py-12 text-center text-slate-500">
        لا توجد بيانات كافية للرسم بعد
      </div>
    );

  const W = 720,
    H = compact ? 220 : 260,
    L = compact ? 68 : 76,
    R = compact ? 16 : 18,
    T = compact ? 14 : 18,
    B = compact ? 30 : 34;
  const days = [...new Set(all.map((p) => axisDayKey.format(new Date(p.t))))];
  const sameDay = days.length <= 1;
  let tMin = Math.min(...all.map((p) => p.t));
  let tMax = Math.max(...all.map((p) => p.t));
  if (tMin === tMax) {
    // A single observation still needs a visible width; keep the hour readable the same day.
    const pad = sameDay ? 3_600_000 : 86_400_000;
    tMin -= pad;
    tMax += pad;
  } else {
    // Inner axis margin: the first and last dots never touch the plotting edge.
    const pad = (tMax - tMin) * 0.05;
    tMin -= pad;
    tMax += pad;
  }
  const vLo = Math.min(...all.map((p) => p.v));
  const vHi = Math.max(...all.map((p) => p.v));
  let lo: number;
  let hi: number;
  let ticks: number[];
  if (compact) {
    const step = niceAxisStep((vHi - vLo || vHi || 100) / 3);
    lo = Math.max(0, Math.floor(vLo / step) * step);
    hi = Math.max(Math.ceil(vHi / step) * step, lo + 3 * step);
    ticks = [0, 1, 2, 3].map((i) => lo + i * step);
  } else {
    const pad = (vHi - vLo || vHi || 100) * 0.1;
    lo = Math.max(0, vLo - pad);
    hi = vHi + pad || lo + 1;
    ticks = [0, 1, 2, 3].map((i) => lo + ((hi - lo) * i) / 3);
  }
  const x = (t: number) => L + ((t - tMin) / (tMax - tMin)) * (W - L - R);
  const y = (v: number) => T + (1 - (v - lo) / (hi - lo)) * (H - T - B);
  const base = y(lo);
  // One day → hours; several days → distinct date labels, never a repeated label.
  const labelFor = (t: number) => (sameDay ? axisTime(t) : axisDate(t));
  const rawTicks: number[] =
    days.length <= 4
      ? days.map((day) => Date.parse(`${day}T00:00:00Z`))
      : [0, 1, 2, 3].map((i) => Date.parse(`${days[Math.round((i * (days.length - 1)) / 3)]}T00:00:00Z`));
  const dateTicks = sameDay
    ? [0, 1, 2, 3].map((i) => tMin + ((tMax - tMin) * i) / 3)
    : [...new Map(rawTicks.map((tick) => [labelFor(tick), tick])).values()];

  return (
    <div dir="ltr" className="w-full">
      <svg
        viewBox={`0 0 ${W} ${H}`}
        className={compact ? "h-[220px] w-full" : "w-full"}
        role="img"
        aria-label={`رسم خطي لـ ${formatCount(series.length, digits)} سلاسل`}
      >
        {!compact && (
          <defs>
            {series.map((s, i) => (
              <linearGradient key={`gradient-${i}`} id={`area-${uid}-${i}`} x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stopColor={s.color ?? CHART_PALETTE.primary} stopOpacity="0.22" />
                <stop offset="100%" stopColor={s.color ?? CHART_PALETTE.primary} stopOpacity="0" />
              </linearGradient>
            ))}
          </defs>
        )}
        {ticks.map((tick, i) => (
          <g key={i}>
            <line x1={L} x2={W - R} y1={y(tick)} y2={y(tick)} stroke={CHART_PALETTE.grid} />
            <text x={L - 8} y={y(tick) + 4} textAnchor="end" fontSize="11" fill={CHART_PALETTE.label}>
              {formatChartMoney(tick, digits)}
            </text>
          </g>
        ))}
        {dateTicks.map((tick, i) => {
          const at = Math.min(W - R, Math.max(L, x(tick)));
          return (
            <text
              key={`date-${i}`}
              x={at}
              y={H - 8}
              textAnchor={i === 0 ? "start" : i === dateTicks.length - 1 ? "end" : "middle"}
              fontSize="11"
              fill={CHART_PALETTE.label}
            >
              {labelFor(tick)}
            </text>
          );
        })}
        {series.map((s, i) => {
          const color = s.color ?? [CHART_PALETTE.primary, CHART_PALETTE.secondary, CHART_PALETTE.tertiary][i % 3]!;
          const style = s.style ?? "smooth";
          const coords = s.points.map((p) => [x(p.t), y(p.v)] as [number, number]);
          const path =
            style === "dots" ? "" : style === "step" ? stepPath(coords) : smoothPath(coords);
          const first = coords[0]!;
          const last = coords[coords.length - 1]!;
          return (
            <g key={`series-${i}`}>
              {!compact && path && (
                <path
                  d={`${path} L${last[0]} ${base} L${first[0]} ${base} Z`}
                  fill={`url(#area-${uid}-${i})`}
                />
              )}
              {path && (
                <path
                  d={path}
                  fill="none"
                  stroke={color}
                  strokeWidth={style === "step" && compact ? 2 : 2.5}
                  strokeDasharray={s.dash}
                  strokeLinecap="round"
                />
              )}
              {style === "dots" || (!compact && path)
                ? coords.map(([px, py], pointIndex) => {
                    const isEdge = pointIndex === 0 || pointIndex === coords.length - 1;
                    const radius = style === "dots" ? (s.markerSize ?? 4) : isEdge ? 5.5 : 3.5;
                    return (
                      <circle
                        key={`point-${i}-${pointIndex}`}
                        cx={px}
                        cy={py}
                        r={radius}
                        fill={color}
                        stroke="#fff"
                        strokeWidth="1.5"
                      />
                    );
                  })
                : null}
              {s.points.map((p, pointIndex) => (
                <circle
                  key={`hit-${i}-${pointIndex}`}
                  cx={x(p.t)}
                  cy={y(p.v)}
                  r={compact ? 10 : 12}
                  fill="transparent"
                  data-testid="chart-hit"
                  onMouseEnter={() => setHover({ t: p.t, x: x(p.t), y: y(p.v) })}
                  onMouseLeave={() => setHover(null)}
                />
              ))}
            </g>
          );
        })}
        {hover &&
          (() => {
            // كل السلاسل التي لها نقطة عند هذا التاريخ تظهر معًا، حتى لو تساوت القيم.
            const rows = series.flatMap((s, seriesIndex) =>
              s.points.flatMap((p, pointIndex) =>
                p.t === hover.t
                  ? [
                      {
                        id: `${seriesIndex}-${pointIndex}`,
                        label: s.label,
                        time: labelFor(p.t),
                        value: formatChartMoney(p.v, digits),
                      },
                    ]
                  : [],
              ),
            );
            const height = 26 + rows.length * 18;
            const boxX = Math.min(Math.max(hover.x - 80, L), W - R - 160);
            const boxY = Math.max(hover.y - height - 8, T);
            return (
              <g data-testid="chart-tooltip" pointerEvents="none">
                <rect
                  x={boxX}
                  y={boxY}
                  width="160"
                  height={height}
                  rx="8"
                  fill="#0f1d35"
                  opacity="0.96"
                />
                {rows.map((row, i) => (
                  <g key={row.id}>
                    <text x={boxX + 8} y={boxY + 16 + i * 18} fontSize="11" fontWeight="700" fill="#fff">
                      {row.label}
                    </text>
                    <text x={boxX + 8} y={boxY + 30 + i * 18} fontSize="11" fill="#fff">
                      {row.time} · {row.value}
                    </text>
                  </g>
                ))}
              </g>
            );
          })()}
      </svg>
    </div>
  );
}

export function BarChart({
  bars,
  digits = "western",
}: {
  bars: Array<{ label: string; value: number }>;
  digits?: Digits;
}) {
  const uid = useId().replace(/:/g, "");
  if (!bars.length)
    return (
      <div role="status" data-testid="chart-empty" className="py-12 text-center text-slate-500">
        لا توجد بيانات كافية للرسم بعد
      </div>
    );
  const W = 720,
    H = 220,
    L = 52,
    R = 16,
    T = 20,
    B = 36;
  const hi = Math.max(...bars.map((b) => b.value)) || 1;
  const slot = (W - L - R) / bars.length;
  const width = Math.min(64, slot * 0.6);
  return (
    <div dir="ltr" className="w-full">
      <svg viewBox={`0 0 ${W} ${H}`} className="w-full" role="img" aria-label="رسم أعمدة">
        <defs>
          <linearGradient id={`bar-${uid}`} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor={CHART_PALETTE.primary} />
            <stop offset="100%" stopColor={CHART_PALETTE.tertiary} />
          </linearGradient>
        </defs>
        {[0, 1, 2].map((i) => {
          const yy = T + ((H - T - B) * i) / 2;
          return <line key={i} x1={L} x2={W - R} y1={yy} y2={yy} stroke={CHART_PALETTE.grid} />;
        })}
        {bars.map((bar, i) => {
          const height = ((H - T - B) * bar.value) / hi;
          const bx = L + slot * i + (slot - width) / 2;
          const by = H - B - height;
          return (
            <g key={`${bar.label}-${i}`}>
              <rect x={bx} y={by} width={width} height={height} rx="6" fill={`url(#bar-${uid})`} />
              <text x={bx + width / 2} y={by - 6} textAnchor="middle" fontSize="11" fill={CHART_PALETTE.label}>
                {formatCount(bar.value, digits)}
              </text>
              <text x={bx + width / 2} y={H - 12} textAnchor="middle" fontSize="11" fill={CHART_PALETTE.label}>
                {bar.label}
              </text>
            </g>
          );
        })}
      </svg>
    </div>
  );
}

/* ───────── shared overlays: one centred modal + one action menu ───────── */

export type ModalSize = "sm" | "md" | "lg" | "xl";
export type ModalMode = "view" | "form";

const MODAL_WIDTH: Record<ModalSize, string> = {
  sm: "max-w-sm",
  md: "max-w-xl",
  lg: "max-w-3xl",
  xl: "max-w-5xl",
};

let openModalCount = 0;

/**
 * The only overlay used for details, forms, edits and additions.
 * View dialogs close on backdrop; form dialogs never do, and dirty forms ask first.
 */
export function Modal({
  open,
  title,
  subtitle,
  badge,
  actions,
  size = "md",
  mode = "view",
  dirty = false,
  onClose,
  children,
  footer,
  testId,
}: {
  open: boolean;
  title: string;
  subtitle?: ReactNode;
  badge?: ReactNode;
  actions?: ReactNode;
  size?: ModalSize;
  mode?: ModalMode;
  dirty?: boolean;
  onClose: () => void;
  children: ReactNode;
  footer?: ReactNode;
  testId?: string;
}) {
  const titleId = useId();
  const panelRef = useRef<HTMLDivElement>(null);
  const [confirmClose, setConfirmClose] = useState(false);

  useEffect(() => {
    setConfirmClose(false);
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const previous = document.activeElement as HTMLElement | null;
    const previousOverflow = document.body.style.overflow;
    openModalCount += 1;
    document.body.style.overflow = "hidden";
    panelRef.current?.focus();
    return () => {
      openModalCount = Math.max(0, openModalCount - 1);
      if (openModalCount === 0) document.body.style.overflow = previousOverflow;
      previous?.focus?.();
    };
  }, [open]);

  const requestClose = useCallback(() => {
    if (mode === "form" && dirty) {
      setConfirmClose(true);
      return;
    }
    onClose();
  }, [dirty, mode, onClose]);

  useEffect(() => {
    if (!open) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.stopPropagation();
      requestClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, requestClose]);

  if (!open) return null;

  return createPortal(
    <div
      className="fixed inset-0 z-[100] flex items-center justify-center bg-slate-950/55 p-4 backdrop-blur-[2px]"
      dir="rtl"
      data-testid={testId ? `${testId}-overlay` : "modal-overlay"}
    >
      <div
        className="absolute inset-0"
        data-testid="modal-backdrop"
        aria-hidden="true"
        onClick={mode === "view" ? onClose : undefined}
      />
      <div
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        tabIndex={-1}
        data-testid={testId ?? "modal"}
        className={`relative flex max-h-[90vh] w-full flex-col overflow-hidden rounded-[20px] border border-slate-200 bg-white shadow-2xl outline-none ${MODAL_WIDTH[size]}`}
      >
        <header className="flex shrink-0 items-start justify-between gap-3 border-b border-slate-200 bg-white px-5 py-4">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <h2 id={titleId} className="text-lg font-bold text-slate-900">
                {title}
              </h2>
              {badge}
            </div>
            {subtitle && <p className="mt-1 text-xs text-slate-500">{subtitle}</p>}
          </div>
          <div className="flex shrink-0 items-center gap-2">
            {actions}
            <button
              type="button"
              onClick={requestClose}
              aria-label="إغلاق"
              className="grid h-9 w-9 place-items-center rounded-lg text-slate-500 hover:bg-surface focus:outline-none focus-visible:ring-2 focus-visible:ring-brand/40"
            >
              <X className="h-5 w-5" aria-hidden="true" />
            </button>
          </div>
        </header>
        <div className="min-h-0 flex-1 overflow-y-auto px-5 py-4">
          {children}
          {confirmClose && (
            <div
              role="alertdialog"
              aria-label="تأكيد الإغلاق"
              className="mt-4 rounded-xl border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900"
              data-testid="modal-unsaved-confirm"
            >
              <p>لديك تعديلات غير محفوظة. هل تريد الإغلاق؟</p>
              <div className="mt-2 flex gap-2">
                <Button type="button" variant="warning" className="h-8 px-3 text-xs" onClick={onClose}>
                  إغلاق دون حفظ
                </Button>
                <Button
                  type="button"
                  variant="ghost"
                  className="h-8 px-3 text-xs"
                  onClick={() => setConfirmClose(false)}
                >
                  متابعة التحرير
                </Button>
              </div>
            </div>
          )}
        </div>
        {footer && (
          <footer className="flex shrink-0 flex-wrap items-center gap-3 border-t border-slate-200 bg-white px-5 py-3">
            {footer}
          </footer>
        )}
      </div>
    </div>,
    document.body,
  );
}

export type ActionMenuItem = {
  label: string;
  onSelect: () => void;
  icon?: LucideIcon;
  disabled?: boolean;
  danger?: boolean;
  testId?: string;
};

let activeActionMenu: string | null = null;
const actionMenuListeners = new Set<() => void>();

function emitActionMenus() {
  for (const listener of actionMenuListeners) listener();
}

function setActiveActionMenu(id: string | null) {
  if (activeActionMenu === id) return;
  activeActionMenu = id;
  emitActionMenus();
}

function subscribeActionMenus(listener: () => void) {
  actionMenuListeners.add(listener);
  return () => actionMenuListeners.delete(listener);
}

/** The only dropdown/action menu; one menu at most is open anywhere. */
export function ActionMenu({
  label,
  items,
  trigger,
  className = "",
  testId,
}: {
  label: string;
  items: ActionMenuItem[];
  trigger?: ReactNode;
  className?: string;
  testId?: string;
}) {
  const id = useId();
  const triggerRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const [position, setPosition] = useState<{ top: number; left: number } | null>(null);
  const getSnapshot = useCallback(() => activeActionMenu === id, [id]);
  const open = useSyncExternalStore(subscribeActionMenus, getSnapshot, () => false);

  useLayoutEffect(() => {
    if (!open || !triggerRef.current) {
      setPosition(null);
      return;
    }
    const rect = triggerRef.current.getBoundingClientRect();
    const width = menuRef.current?.offsetWidth || 192;
    const height = menuRef.current?.offsetHeight || Math.max(80, items.length * 42 + 8);
    const below = rect.bottom + 4;
    const above = rect.top - height - 4;
    const preferred = below + height > window.innerHeight && above >= 0 ? above : below;
    const top = Math.max(8, Math.min(preferred, window.innerHeight - height - 8));
    const left = Math.max(
      8,
      Math.min(rect.right - width, window.innerWidth - width - 8),
    );
    setPosition({ top, left });
  }, [open, items.length]);

  useEffect(() => {
    if (!open) return;
    const close = () => setActiveActionMenu(null);
    const onPointerDown = (event: PointerEvent) => {
      const target = event.target as Node;
      if (triggerRef.current?.contains(target) || menuRef.current?.contains(target)) return;
      close();
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.stopPropagation();
        close();
      }
    };
    window.addEventListener("pointerdown", onPointerDown);
    window.addEventListener("keydown", onKeyDown);
    window.addEventListener("scroll", close, true);
    window.addEventListener("resize", close);
    return () => {
      window.removeEventListener("pointerdown", onPointerDown);
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("scroll", close, true);
      window.removeEventListener("resize", close);
    };
  }, [open]);

  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        aria-label={label}
        aria-haspopup="menu"
        aria-expanded={open}
        data-testid={testId ? `${testId}-trigger` : undefined}
        className={`grid h-9 w-9 place-items-center rounded-lg text-slate-500 hover:bg-slate-100 focus:outline-none focus-visible:ring-2 focus-visible:ring-brand/40 ${className}`}
        onClick={() => setActiveActionMenu(open ? null : id)}
      >
        {trigger ?? <MoreHorizontal className="h-5 w-5" aria-hidden="true" />}
      </button>
      {open &&
        createPortal(
          <div
            ref={menuRef}
            role="menu"
            dir="rtl"
            aria-label={label}
            data-testid={testId ?? "action-menu"}
            className="fixed z-[110] min-w-[192px] rounded-xl border border-slate-200 bg-white p-1 text-right shadow-xl"
            style={{
              top: position?.top ?? 0,
              left: position?.left ?? 0,
              visibility: position ? "visible" : "hidden",
            }}
          >
            {items.map((item, index) => (
              <button
                key={`${item.label}-${index}`}
                role="menuitem"
                type="button"
                disabled={item.disabled}
                data-testid={item.testId}
                className={`flex w-full items-center gap-2 rounded-lg px-3 py-2 text-sm hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-50 ${
                  item.danger ? "text-red-600" : "text-slate-700"
                }`}
                onClick={() => {
                  setActiveActionMenu(null);
                  item.onSelect();
                }}
              >
                {item.icon && <item.icon className="h-4 w-4" aria-hidden="true" />}
                {item.label}
              </button>
            ))}
          </div>,
          document.body,
        )}
    </>
  );
}
