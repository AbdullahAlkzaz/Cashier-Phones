import type { ReactNode } from "react";
import type { LucideIcon } from "lucide-react";

export function PageHeader({
  icon: Icon,
  title,
  subtitle,
  action,
  children,
}: {
  icon: LucideIcon;
  title: string;
  subtitle?: string | ReactNode;
  action?: ReactNode;
  /** Optional second row kept inside the sticky header (search, filters, tabs). */
  children?: ReactNode;
}) {
  const row = (
    <>
      <div className="flex min-w-0 items-center gap-3.5">
        <div className="grid h-12 w-12 shrink-0 place-items-center rounded-[14px] bg-brand text-white">
          <Icon className="h-6 w-6" aria-hidden="true" />
        </div>
        <div className="min-w-0">
          <h1 className="truncate text-2xl font-bold text-slate-900">
            {title}
          </h1>
          {subtitle && (
            <p className="mt-0.5 truncate text-sm text-slate-500">{subtitle}</p>
          )}
        </div>
      </div>
      {action && <div className="shrink-0">{action}</div>}
    </>
  );

  if (!children) {
    return (
      <header className="sticky -top-8 z-20 -mx-8 -mt-8 border-b border-slate-200 bg-surface px-8 pb-4 pt-8 flex items-center justify-between gap-4">
        {row}
      </header>
    );
  }

  return (
    <header className="sticky -top-8 z-20 -mx-8 -mt-8 border-b border-slate-200 bg-surface px-8 pb-4 pt-8">
      <div className="flex items-center justify-between gap-4">{row}</div>
      <div className="mt-4 border-t border-slate-200 pt-4">{children}</div>
    </header>
  );
}
