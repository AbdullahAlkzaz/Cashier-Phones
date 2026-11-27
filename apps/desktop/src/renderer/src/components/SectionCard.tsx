import type { ReactNode } from "react";
import type { LucideIcon } from "lucide-react";

/** ONE shared card style for every card in Settings tabs. */
export function SectionCard({
  icon: Icon,
  title,
  helper,
  children,
  className = "",
}: {
  icon: LucideIcon;
  title: string;
  helper?: string;
  children: ReactNode;
  className?: string;
}) {
  return (
    <section
      data-section-card
      className={`rounded-[20px] border border-slate-200 bg-white shadow-sm p-4 ${className}`}
    >
      <div className="flex items-start gap-3 mb-4">
        <span className="grid h-9 w-9 shrink-0 place-items-center rounded-xl bg-brand/10 text-brand" aria-hidden="true">
          <Icon className="h-5 w-5" />
        </span>
        <div className="min-w-0">
          <h3 className="text-base font-bold text-slate-900">{title}</h3>
          {helper && <p className="text-xs text-slate-500 mt-0.5">{helper}</p>}
        </div>
      </div>
      <div className="space-y-3 min-h-0">{children}</div>
    </section>
  );
}
