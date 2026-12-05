import type { ReactNode } from "react";
import { Button, formatCount } from "../../components/ui";

export type Tone = "green" | "amber" | "red" | "blue" | "slate";

const TONE: Record<Tone, string> = {
  green: "bg-emerald-50 text-emerald-700 ring-emerald-200",
  amber: "bg-amber-50 text-amber-700 ring-amber-200",
  red: "bg-red-50 text-red-700 ring-red-200",
  blue: "bg-blue-50 text-blue-700 ring-blue-200",
  slate: "bg-slate-100 text-slate-500 ring-slate-200",
};

/** Same pill the inventory table uses for stock status. */
export function Pill({ tone, children }: { tone: Tone; children: ReactNode }) {
  return (
    <span className={`rounded-full px-2.5 py-1 text-xs font-bold ring-1 ${TONE[tone]}`}>{children}</span>
  );
}

/** Same quick-filter buttons as the inventory filter row (all / low / out). */
export function FilterChips<T extends string>({
  options,
  value,
  onChange,
}: {
  options: ReadonlyArray<readonly [T, string]>;
  value: T;
  onChange: (value: T) => void;
}) {
  return (
    <div className="flex items-end gap-1.5">
      {options.map(([key, label]) => (
        <button
          key={key}
          type="button"
          aria-pressed={value === key}
          onClick={() => onChange(key)}
          className={`h-[46px] rounded-xl px-4 text-sm font-semibold transition ${
            value === key
              ? "bg-brand text-white"
              : "border border-line bg-white text-slate-600 hover:bg-slate-50"
          }`}
        >
          {label}
        </button>
      ))}
    </div>
  );
}

export function Pagination({
  page,
  pages,
  total,
  onPage,
}: {
  page: number;
  pages: number;
  total: number;
  onPage: (page: number) => void;
}) {
  return (
    <div className="mt-4 flex items-center justify-between text-sm">
      <span>إجمالي النتائج: {formatCount(total)}</span>
      <div className="flex gap-2">
        <Button variant="ghost" className="h-9 px-3" disabled={page <= 1} onClick={() => onPage(page - 1)}>
          السابق
        </Button>
        <span className="py-2" dir="ltr">
          صفحة {formatCount(page)} من {formatCount(pages)}
        </span>
        <Button variant="ghost" className="h-9 px-3" disabled={page >= pages} onClick={() => onPage(page + 1)}>
          التالي
        </Button>
      </div>
    </div>
  );
}

export function SkeletonRows({ testId }: { testId: string }) {
  return (
    <div className="space-y-3 p-4" data-testid={testId}>
      {[0, 1, 2].map((i) => (
        <div key={i} className="h-12 animate-pulse rounded-xl bg-slate-100" />
      ))}
    </div>
  );
}

export function ErrorAlert({ message }: { message: string }) {
  return (
    <div role="alert" className="rounded-xl border border-red-200 bg-red-50 p-4 text-red-700">
      {message}
    </div>
  );
}
