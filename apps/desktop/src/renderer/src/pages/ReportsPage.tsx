import { useCallback, useEffect, useMemo, useState } from "react";
import { BarChart3, Boxes, CreditCard, ShoppingCart, TrendingUp, Wallet, Wrench } from "lucide-react";
import { api } from "../lib/api";
import { ar } from "../lib/ar";
import { PageHeader } from "../components/PageHeader";
import { Tabs, type TabItem } from "../components/Tabs";
import { Button, Card, Field, Input } from "../components/ui";
import { useVisibleTabs } from "../lib/usePermissions";

type ReportsTab = "sales" | "profit" | "inventory" | "purchases" | "debts" | "repairs" | "cash";

type ReportsContext = {
  today: string;
  current_month: { from: string; to: string };
  previous_month: { from: string; to: string };
};

const TAB_PERMISSIONS: Record<ReportsTab, string> = {
  sales: "tab.reports.sales",
  profit: "tab.reports.profit",
  inventory: "tab.reports.inventory",
  purchases: "tab.reports.purchases",
  debts: "tab.reports.debts",
  repairs: "tab.reports.repairs",
  cash: "tab.reports.cash",
};

function addDays(isoDate: string, days: number): string {
  const [y, m, d] = isoDate.split("-").map(Number) as [number, number, number];
  return new Date(Date.UTC(y, m - 1, d + days)).toISOString().slice(0, 10);
}

export function ReportsPage() {
  const [tab, setTab] = useState<ReportsTab>("sales");
  const [context, setContext] = useState<ReportsContext | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [dateFrom, setDateFrom] = useState("");
  const [dateTo, setDateTo] = useState("");

  const loadContext = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const ctx = await api<ReportsContext>("/reports/context");
      setContext(ctx);
      setDateFrom((prev) => prev || ctx.current_month.from);
      setDateTo((prev) => prev || ctx.today);
    } catch {
      setError(ar.reports.loadError);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadContext();
  }, [loadContext]);

  const tabItems = useMemo<TabItem[]>(
    () => [
      { key: "sales", label: ar.reports.tabs.sales, icon: BarChart3 },
      { key: "profit", label: ar.reports.tabs.profit, icon: TrendingUp },
      { key: "inventory", label: ar.reports.tabs.inventory, icon: Boxes },
      { key: "purchases", label: ar.reports.tabs.purchases, icon: ShoppingCart },
      { key: "debts", label: ar.reports.tabs.debts, icon: CreditCard },
      { key: "repairs", label: ar.reports.tabs.repairs, icon: Wrench },
      { key: "cash", label: ar.reports.tabs.cash, icon: Wallet },
    ],
    [],
  );
  const visibleTabs = useVisibleTabs(tabItems, TAB_PERMISSIONS);
  const activeTab = (visibleTabs.some((t) => t.key === tab) ? tab : (visibleTabs[0]?.key ?? "sales")) as ReportsTab;

  function applyToday() {
    if (!context) return;
    setDateFrom(context.today);
    setDateTo(context.today);
  }
  function applyWeek() {
    if (!context) return;
    setDateFrom(addDays(context.today, -6));
    setDateTo(context.today);
  }
  function applyMonth() {
    if (!context) return;
    setDateFrom(context.current_month.from);
    setDateTo(context.today);
  }
  function applyPrevMonth() {
    if (!context) return;
    setDateFrom(context.previous_month.from);
    setDateTo(context.previous_month.to);
  }

  const periodDisabled = !context;

  return (
    <div>
      <PageHeader icon={BarChart3} title={ar.nav.reports} subtitle={ar.reports.subtitle} />

      <div className="mb-4">
        <Tabs tabs={visibleTabs} active={activeTab} onChange={(key) => setTab(key as ReportsTab)} />
      </div>

      <Card>
        <div className="space-y-4">
          {error ? (
            <div
              role="alert"
              className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800"
            >
              <span>{error}</span>
              <Button variant="ghost" onClick={() => void loadContext()} disabled={loading}>
                {ar.reports.retry}
              </Button>
            </div>
          ) : null}

          <div className="rounded-2xl border border-slate-200 bg-slate-50 p-4">
            <div className="mb-3 text-sm font-semibold text-slate-700">{ar.reports.period.title}</div>
            <div className="flex flex-wrap items-end gap-3">
              <div className="w-44">
                <Field label={ar.reports.period.from}>
                  <Input type="date" value={dateFrom} onChange={(e) => setDateFrom(e.target.value)} />
                </Field>
              </div>
              <div className="w-44">
                <Field label={ar.reports.period.to}>
                  <Input type="date" value={dateTo} onChange={(e) => setDateTo(e.target.value)} />
                </Field>
              </div>
              <div className="flex flex-wrap gap-2">
                <Button variant="ghost" onClick={applyToday} disabled={periodDisabled || loading}>{ar.reports.period.today}</Button>
                <Button variant="ghost" onClick={applyWeek} disabled={periodDisabled || loading}>{ar.reports.period.week}</Button>
                <Button variant="ghost" onClick={applyMonth} disabled={periodDisabled || loading}>{ar.reports.period.month}</Button>
                <Button variant="ghost" onClick={applyPrevMonth} disabled={periodDisabled || loading}>{ar.reports.period.prevMonth}</Button>
              </div>
            </div>
            {loading && !context ? (
              <div className="mt-3 text-sm text-slate-500">{ar.common.loading}</div>
            ) : null}
          </div>

          <div className="rounded-2xl border border-dashed border-slate-300 p-8 text-center text-slate-500">
            {ar.common.soon}
          </div>
        </div>
      </Card>
    </div>
  );
}
