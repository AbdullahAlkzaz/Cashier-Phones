import type { ReactNode } from "react";
import { ar } from "../lib/ar";
import { api } from "../lib/api";
import { usePermissions } from "../lib/usePermissions";
import {
  BarChart3,
  Boxes,
  ClipboardList,
  CreditCard,
  LayoutDashboard,
  Lock,
  Package,
  Search,
  Settings,
  ShoppingCart,
  UserCircle,
  Users,
  Wrench,
} from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { ErrorBoundary } from "./ErrorBoundary";
import { OPEN_SEARCH_EVENT } from "../lib/searchTargets";

export type PageKey = keyof typeof ar.nav;
const ORDER: PageKey[] = [
  "dashboard",
  "inventory",
  "purchases",
  "suppliers",
  "customers",
  "sales",
  "repairs",
  "stocktake",
  "accounts",
  "employees",
  "reports",
  "settings",
  "account",
];
const ICONS = {
  dashboard: LayoutDashboard,
  inventory: Boxes,
  purchases: ShoppingCart,
  suppliers: ClipboardList,
  customers: Users,
  sales: CreditCard,
  repairs: Wrench,
  stocktake: Package,
  accounts: CreditCard,
  employees: Users,
  reports: BarChart3,
  settings: Settings,
  account: UserCircle,
} as const;

/** A nav item is shown only when its page/action permission is granted. */
export const PAGE_PERMISSIONS: Partial<Record<PageKey, string>> = {
  dashboard: "page.home",
  inventory: "page.inventory",
  stocktake: "page.stocktake",
  purchases: "page.purchases",
  suppliers: "page.suppliers",
  customers: "page.customers",
  sales: "page.sales",
  repairs: "page.repairs",
  accounts: "page.accounts",
  employees: "action.user.manage",
  reports: "page.reports",
  settings: "page.settings",
};

export function Shell({
  page,
  onNavigate,
  shopName,
  user,
  onLock,
  children,
}: {
  page: PageKey;
  onNavigate: (p: PageKey) => void;
  shopName: string;
  user?: { name: string; role: string } | null;
  onLock?: () => void;
  children: ReactNode;
}) {
  const { can, isOwner } = usePermissions();
  const repairsAllowed = can("page.repairs");
  const [readyCount, setReadyCount] = useState(0);
  const mainRef = useRef<HTMLElement>(null);
  useEffect(() => {
    mainRef.current?.scrollTo({ top: 0 });
  }, [page]);
  // Sidebar badge: number of devices ready for delivery. Refreshed while the sidebar is shown.
  useEffect(() => {
    if (!repairsAllowed) {
      setReadyCount(0);
      return;
    }
    let alive = true;
    const load = () =>
      api<{ total: number }>("/repairs?status=ready&page=1&page_size=1")
        .then((result) => {
          if (alive) setReadyCount(result.total);
        })
        .catch(() => {
          if (alive) setReadyCount(0);
        });
    void load();
    const timer = window.setInterval(load, 30_000);
    return () => {
      alive = false;
      window.clearInterval(timer);
    };
  }, [repairsAllowed]);
  return (
    <div className="h-full flex">
      {/* RTL: first flex child sits on the right = sidebar on the right */}
      <aside className="sticky top-0 h-screen w-64 shrink-0 bg-navy text-slate-200 flex flex-col">
        <div className="px-6 py-6 text-center border-b border-white/10">
          <div className="text-3xl font-bold text-white">{ar.appNameAr}</div>
          <div className="text-sm tracking-widest text-slate-400">
            {ar.appName}
          </div>
        </div>
        {page !== "dashboard" && (
          <div className="px-3 pt-3">
          <button
            type="button"
            aria-label="بحث عام"
            onClick={() => window.dispatchEvent(new Event(OPEN_SEARCH_EVENT))}
            className="flex w-full items-center gap-2 rounded-xl bg-white/10 px-3 py-2.5 text-sm text-slate-300 transition hover:bg-white/15"
          >
            <Search className="h-4 w-4 shrink-0" aria-hidden="true" />
            <span className="flex-1 text-start">بحث…</span>
            <kbd dir="ltr" className="rounded bg-white/10 px-1.5 py-0.5 text-[11px] text-slate-400">
              Ctrl+K
            </kbd>
          </button>
        </div>
        )}
        <nav className="flex-1 p-3 space-y-1 overflow-y-auto">
          {ORDER.filter((k) =>
            k === "account" ? !isOwner : can(PAGE_PERMISSIONS[k] ?? ""),
          ).map((k) => (
            <button
              key={k}
              onClick={() => onNavigate(k)}
              className={`flex w-full items-center gap-3 text-start px-4 py-2.5 rounded-xl transition ${page === k ? "bg-brand text-white font-semibold" : "hover:bg-white/10"}`}
            >
              {(() => {
                const Icon = ICONS[k];
                return <Icon className="h-5 w-5 shrink-0" aria-hidden="true" />;
              })()}
              <span>{ar.nav[k]}</span>
              {k === "repairs" && readyCount > 0 && (
                <span className="mr-auto min-w-6 rounded-full bg-white/20 px-2 py-0.5 text-center text-xs font-bold text-white">
                  {readyCount}
                </span>
              )}
            </button>
          ))}
        </nav>
        <div className="space-y-3 border-t border-white/10 p-4">
          <div className="truncate text-sm text-slate-400">
            {shopName || ar.appNameAr}
          </div>
          {user && (
            <>
              <div className="truncate text-sm font-semibold text-white">
                {user.name}
              </div>
              <div>
                <button
                  type="button"
                  onClick={onLock}
                  className="flex items-center justify-center gap-1 rounded-lg border border-white/20 px-2 py-2 text-xs text-amber-200 transition hover:bg-white/10"
                >
                  <Lock className="h-3.5 w-3.5" aria-hidden="true" /> قفل
                </button>
              </div>
            </>
          )}
        </div>
      </aside>
      <main ref={mainRef} className="flex-1 overflow-y-auto p-8">
        <ErrorBoundary>{children}</ErrorBoundary>
      </main>
    </div>
  );
}
