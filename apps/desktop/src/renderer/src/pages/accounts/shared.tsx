import type { ReactNode } from "react";
import { ArrowDown, ArrowUp, ChevronLeft, ChevronRight, Minus } from "lucide-react";
import { ApiRequestError } from "../../lib/api";
import { ar } from "../../lib/ar";
import { IconButton } from "../../components/ui";

const t = ar.accounts;

export type Account = {
  code: string;
  name: string;
  balance: number;
  brand?: string | null;
  identifier?: string | null;
  holder_name?: string | null;
  type?: "cash" | "wallet" | "instapay";
  is_active?: boolean;
  is_service?: boolean;
};
export type ClosingResult = "balanced" | "shortage" | "surplus";
export type ClosingView = {
  id: number;
  account: string;
  account_name: string;
  closing_date: string;
  expected_cash: number;
  actual_cash: number;
  difference: number;
  result: ClosingResult;
  notes: string | null;
  closed_at: string;
  closed_by_owner: boolean;
  reviewed_at: string | null;
  denominations?: Record<string, number> | null;
  voided_at?: string | null;
};
export type LedgerItem = {
  id: number;
  direction: "in" | "out";
  amount: number;
  kind: string;
  description: string | null;
  ref_type: string | null;
  ref_id: number | null;
  expense_category_id: number | null;
  expense_category: string | null;
  at: string;
  balance_after: number;
};
export type Ledger = {
  items: LedgerItem[];
  total: number;
  page: number;
  pageSize: number;
  balance: number;
};

export function errorText(error: unknown): string {
  return error instanceof ApiRequestError ? error.messageAr : t.unexpected;
}

export function kindLabel(kind: string): string {
  return (t.kinds as Record<string, string>)[kind] ?? kind;
}

/** Piasters -> "1,234.50 ج.م". Display only; all stored/sent money stays integer piasters. */
export function moneyText(piasters: number): string {
  const sign = piasters < 0 ? "-" : "";
  const abs = Math.abs(piasters);
  const whole = Math.floor(abs / 100);
  const frac = String(abs % 100).padStart(2, "0");
  return `${sign}${whole.toLocaleString("en-US")}.${frac} ج.م`;
}

/** "12.5" / "١٢٫٥" -> 1250 piasters. Returns null for anything that is not a plain amount. */
export function parseEgp(input: string): number | null {
  const s = input
    .trim()
    .replace(/[٠-٩]/g, (d) => String("٠١٢٣٤٥٦٧٨٩".indexOf(d)))
    .replace(/[٫,]/g, ".");
  if (!/^\d+(\.\d{1,2})?$/.test(s)) return null;
  const [whole = "0", frac = ""] = s.split(".");
  const value = Number(whole) * 100 + Number(frac.padEnd(2, "0"));
  return Number.isSafeInteger(value) ? value : null;
}

/** Stored UTC (sqlite "YYYY-MM-DD HH:MM:SS") -> Africa/Cairo display. */
export function formatDateTime(utc: string): string {
  const hasZone = /(Z|[+-]\d{2}:\d{2})$/i.test(utc);
  const d = new Date(hasZone ? utc : `${utc.replace(" ", "T")}Z`);
  if (Number.isNaN(d.getTime())) return utc;
  return new Intl.DateTimeFormat("en-GB", {
    timeZone: "Africa/Cairo",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).format(d);
}

/** Stored UTC -> Africa/Cairo "YYYY-MM-DD" for client-side date filters. */
export function cairoDay(utc: string): string {
  const hasZone = /(Z|[+-]\d{2}:\d{2})$/i.test(utc);
  const d = new Date(hasZone ? utc : `${utc.replace(" ", "T")}Z`);
  if (Number.isNaN(d.getTime())) return utc;
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Africa/Cairo",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(d);
  const get = (type: string) => parts.find((p) => p.type === type)?.value ?? "";
  return `${get("year")}-${get("month")}-${get("day")}`;
}

export function Money({
  value,
  tone,
}: {
  value: number;
  tone?: "in" | "out" | "auto";
}) {
  const color =
    tone === "in"
      ? "text-emerald-700"
      : tone === "out"
        ? "text-red-600"
        : tone === "auto"
          ? value < 0
            ? "text-red-600"
            : value > 0
              ? "text-emerald-700"
              : "text-slate-700"
          : "";
  return (
    <span dir="ltr" className={`inline-block tabular-nums ${color}`}>
      {moneyText(value)}
    </span>
  );
}

/** Accessible status indicator for every cashbox card and group total. */
export function BalanceArrow({ value, large = false }: { value: number; large?: boolean }) {
  const positive = value > 0;
  const negative = value < 0;
  const label = positive
    ? t.balancePositive
    : negative
      ? t.balanceNegative
      : t.balanceZero;
  const Icon = positive ? ArrowUp : negative ? ArrowDown : Minus;
  const color = positive
    ? "text-emerald-700"
    : negative
      ? "text-red-600"
      : "text-slate-400";
  return (
    <Icon
      aria-label={label}
      role="img"
      className={`${large ? "h-6 w-6" : "h-4 w-4"} shrink-0 ${color}`}
    >
      {negative ? <title>{t.negativeHint}</title> : undefined}
    </Icon>
  );
}

const TONES = {
  green: "border-emerald-200 bg-emerald-50 text-emerald-700",
  red: "border-red-200 bg-red-50 text-red-700",
  amber: "border-amber-200 bg-amber-50 text-amber-800",
  slate: "border-slate-200 bg-slate-50 text-slate-600",
} as const;

export function Badge({
  tone = "slate",
  children,
}: {
  tone?: keyof typeof TONES;
  children: ReactNode;
}) {
  return (
    <span
      className={`inline-flex items-center whitespace-nowrap rounded-full border px-2.5 py-0.5 text-xs font-semibold ${TONES[tone]}`}
    >
      {children}
    </span>
  );
}

export function ResultBadge({ result }: { result: ClosingResult }) {
  if (result === "balanced") return <Badge tone="green">{t.result.balanced}</Badge>;
  if (result === "shortage") return <Badge tone="red">{t.result.shortage}</Badge>;
  return <Badge tone="amber">{t.result.surplus}</Badge>;
}

export function Stat({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="rounded-xl bg-slate-50 p-3">
      <div className="text-xs font-semibold text-slate-500">{label}</div>
      <div className="mt-1 text-base font-bold text-slate-900">{children}</div>
    </div>
  );
}

export function ErrorBox({ children }: { children: ReactNode }) {
  return (
    <div
      role="alert"
      className="rounded-xl border border-red-200 bg-red-50 p-3 text-sm text-red-700"
    >
      {children}
    </div>
  );
}

export function EmptyRow({ cols, children }: { cols: number; children: ReactNode }) {
  return (
    <tr>
      <td colSpan={cols} className="px-4 py-10 text-center text-slate-500">
        {children}
      </td>
    </tr>
  );
}

export function Pager({
  page,
  pageSize,
  total,
  onPage,
}: {
  page: number;
  pageSize: number;
  total: number;
  onPage: (page: number) => void;
}) {
  const pages = Math.max(1, Math.ceil(total / pageSize));
  return (
    <div className="mt-4 flex items-center justify-between gap-3 text-sm text-slate-600">
      <span>
        {t.pager.total}: <span dir="ltr">{total}</span>
      </span>
      <div className="flex items-center gap-2">
        <IconButton
          icon={ChevronRight}
          label={t.pager.prev}
          disabled={page <= 1}
          onClick={() => onPage(page - 1)}
        />
        <span className="min-w-24 text-center">
          {t.pager.page} <span dir="ltr">{page}</span> {t.pager.of}{" "}
          <span dir="ltr">{pages}</span>
        </span>
        <IconButton
          icon={ChevronLeft}
          label={t.pager.next}
          disabled={page >= pages}
          onClick={() => onPage(page + 1)}
        />
      </div>
    </div>
  );
}
