import type { ReactNode } from "react";
import type { LucideIcon } from "lucide-react";

export function PageHeader({
  icon: Icon,
  title,
  subtitle,
  action,
}: {
  icon: LucideIcon;
  title: string;
  subtitle?: string;
  action?: ReactNode;
}) {
  return (
    <header className="flex items-center justify-between gap-4">
      <div className="flex min-w-0 items-center gap-3">
        <Icon className="h-7 w-7 shrink-0 text-brand" aria-hidden="true" />
        <div className="min-w-0">
          <h1 className="truncate text-2xl font-bold text-slate-900">
            {title}
          </h1>
          {subtitle && (
            <p className="mt-1 truncate text-slate-500">{subtitle}</p>
          )}
        </div>
      </div>
      {action && <div className="shrink-0">{action}</div>}
    </header>
  );
}
