import type { ReactNode } from "react";
import { ar } from "../lib/ar";
import { clearOwnerToken, hasOwnerToken, onOwnerTokenChange } from "../lib/api";
import {
  BarChart3,
  Boxes,
  ClipboardList,
  CreditCard,
  KeyRound,
  LayoutDashboard,
  Package,
  Settings,
  ShoppingCart,
  Wrench,
  X,
} from "lucide-react";
import { useEffect, useRef, useState } from "react";

export type PageKey = keyof typeof ar.nav;
const ORDER: PageKey[] = [
  "dashboard",
  "inventory",
  "purchases",
  "suppliers",
  "sales",
  "repairs",
  "stocktake",
  "accounts",
  "reports",
  "settings",
];
const ICONS = {
  dashboard: LayoutDashboard,
  inventory: Boxes,
  purchases: ShoppingCart,
  suppliers: ClipboardList,
  sales: CreditCard,
  repairs: Wrench,
  stocktake: Package,
  accounts: CreditCard,
  reports: BarChart3,
  settings: Settings,
} as const;

export function Shell({
  page,
  onNavigate,
  shopName,
  children,
}: {
  page: PageKey;
  onNavigate: (p: PageKey) => void;
  shopName: string;
  children: ReactNode;
}) {
  const [ownerActive, setOwnerActive] = useState(hasOwnerToken());
  const mainRef = useRef<HTMLElement>(null);
  useEffect(() => {
    mainRef.current?.scrollTo({ top: 0 });
  }, [page]);
  useEffect(() => {
    const unsubscribe = onOwnerTokenChange(setOwnerActive);
    return () => {
      unsubscribe();
    };
  }, []);
  return (
    <div className="h-full flex">
      {/* RTL: first flex child sits on the right = sidebar on the right */}
      <aside className="w-64 shrink-0 bg-navy text-slate-200 flex flex-col">
        <div className="px-6 py-6 text-center border-b border-white/10">
          <div className="text-3xl font-bold text-white">{ar.appNameAr}</div>
          <div className="text-sm tracking-widest text-slate-400">
            {ar.appName}
          </div>
        </div>
        <nav className="flex-1 p-3 space-y-1 overflow-y-auto">
          {ORDER.map((k) => (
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
            </button>
          ))}
        </nav>
        <div className="space-y-3 border-t border-white/10 p-4">
          <div className="truncate text-sm text-slate-400">
            {shopName || ar.appNameAr}
          </div>
          {ownerActive && (
            <button
              type="button"
              onClick={clearOwnerToken}
              className="flex w-full items-center justify-center gap-2 rounded-lg border border-white/20 px-3 py-2 text-xs text-amber-200 transition hover:bg-white/10"
            >
              <X className="h-4 w-4" aria-hidden="true" />
              إغلاق صلاحية المالك
            </button>
          )}
          <div className="flex items-center gap-2 text-xs text-slate-500">
            {ownerActive && (
              <KeyRound className="h-3.5 w-3.5" aria-hidden="true" />
            )}{" "}
            {ownerActive ? "جلسة المالك نشطة" : "صلاحية المالك مغلقة"}
          </div>
        </div>
      </aside>
      <main ref={mainRef} className="flex-1 overflow-y-auto p-8">{children}</main>
    </div>
  );
}
