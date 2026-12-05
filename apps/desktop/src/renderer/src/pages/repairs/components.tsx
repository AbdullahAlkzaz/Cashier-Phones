import { Check, type LucideIcon } from "lucide-react";
import type { ReactNode } from "react";
import { Money } from "../../components/ui";
import {
  PROGRESS_STEPS,
  STATUS_BADGE,
  STATUS_DOT,
  STATUS_LABEL,
  type Status,
} from "./shared";

/** Bigger, calmer status pill used in the list and the ticket header. */
export function StatusBadge({ status, large = false }: { status: Status; large?: boolean }) {
  return (
    <span
      className={`inline-flex items-center gap-1.5 rounded-full font-semibold ring-1 ${STATUS_BADGE[status]} ${
        large ? "px-3.5 py-1 text-sm" : "px-2.5 py-0.5 text-xs"
      }`}
    >
      <span className={`h-1.5 w-1.5 rounded-full ${STATUS_DOT[status]}`} aria-hidden="true" />
      {STATUS_LABEL[status]}
    </span>
  );
}

/**
 * Received → working → ready → delivered, read right-to-left.
 * The current step carries aria-current="step"; cancelled tickets get a plain red banner.
 */
export function TicketProgress({ status }: { status: Status }) {
  if (status === "cancelled")
    return (
      <div
        role="status"
        className="flex items-center gap-2 rounded-xl border border-red-200 bg-red-50 px-4 py-2.5 text-sm font-semibold text-red-700"
      >
        <span className="h-2 w-2 rounded-full bg-red-500" aria-hidden="true" />
        التذكرة ملغاة — لا توجد مراحل بعد الإلغاء
      </div>
    );
  const currentIndex = PROGRESS_STEPS.findIndex((step) => step.key === status);
  return (
    <ol aria-label="مراحل التذكرة" className="flex items-center gap-1 overflow-x-auto py-1">
      {PROGRESS_STEPS.map((step, index) => {
        const done = index < currentIndex;
        const current = index === currentIndex;
        return (
          <li
            key={step.key}
            aria-current={current ? "step" : undefined}
            data-testid={`progress-${step.key}`}
            className="flex flex-1 items-center gap-1 last:flex-none"
          >
            <div className="flex min-w-0 items-center gap-2">
              <span
                className={`grid h-7 w-7 shrink-0 place-items-center rounded-full text-xs font-bold ${
                  done
                    ? "bg-emerald-600 text-white"
                    : current
                      ? "bg-brand text-white ring-4 ring-brand/15"
                      : "bg-slate-100 text-slate-500"
                }`}
              >
                {done ? <Check className="h-4 w-4" aria-hidden="true" /> : index + 1}
              </span>
              <span
                className={`whitespace-nowrap text-xs font-semibold ${
                  current ? "text-brand" : done ? "text-emerald-700" : "text-slate-500"
                }`}
              >
                {step.label}
              </span>
            </div>
            {index < PROGRESS_STEPS.length - 1 && (
              <span
                aria-hidden="true"
                className={`mx-1 hidden h-0.5 flex-1 rounded-full sm:block ${
                  done ? "bg-emerald-500" : "bg-slate-200"
                }`}
              />
            )}
          </li>
        );
      })}
    </ol>
  );
}

/**
 * Light section header for the intake/edit form card: title + hint, no index
 * circles — the card itself separates the sections.
 */
export function Section({
  title,
  icon: Icon,
  hint,
  children,
}: {
  title: string;
  icon?: LucideIcon;
  hint?: string;
  children: ReactNode;
}) {
  return (
    <section className="py-5 first:pt-0 last:pb-0">
      <header className="mb-4 flex items-center gap-3">
        {Icon && <Icon className="h-5 w-5 shrink-0 text-slate-400" aria-hidden="true" />}
        <div className="min-w-0">
          <h3 className="text-base font-bold text-slate-900">{title}</h3>
          {hint && <p className="text-xs text-slate-500">{hint}</p>}
        </div>
      </header>
      {children}
    </section>
  );
}

/** Quick-pick pill for accessories and common faults. */
export function Chip({
  active = false,
  onClick,
  children,
}: {
  active?: boolean;
  onClick: () => void;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      aria-pressed={active}
      onClick={onClick}
      className={`rounded-full border px-3.5 py-1.5 text-sm font-semibold transition ${
        active
          ? "border-brand bg-brand text-white shadow-sm"
          : "border-slate-200 bg-white text-slate-600 hover:border-brand/40 hover:text-brand"
      }`}
    >
      {children}
    </button>
  );
}

/** Small labelled amount row used inside the account card. */
export function AmountRow({
  label,
  value,
  strong = false,
  tone = "default",
}: {
  label: string;
  value: number | null;
  strong?: boolean;
  tone?: "default" | "success" | "danger";
}) {
  const color =
    tone === "success" ? "text-emerald-700" : tone === "danger" ? "text-red-700" : "text-slate-900";
  return (
    <div className="flex items-center justify-between gap-3 text-sm">
      <span className="text-slate-600">{label}</span>
      <span className={`${strong ? "text-lg font-bold" : "font-semibold"} ${color}`}>
        {value === null ? "—" : <Money value={value} tone="inherit" />}
      </span>
    </div>
  );
}
