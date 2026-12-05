import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { BarChart3, Boxes, CreditCard, ReceiptText, RotateCcw, ShoppingCart, TrendingUp, Wallet, Wrench } from "lucide-react";
import { api } from "../lib/api";
import { ar } from "../lib/ar";
import { PageHeader } from "../components/PageHeader";
import { Tabs, type TabItem } from "../components/Tabs";
import { Button, Card, Field, Input, Money, StatCard, Table, formatCount } from "../components/ui";
import { useVisibleTabs } from "../lib/usePermissions";

type ReportsTab = "sales" | "profit" | "inventory" | "purchases" | "debts" | "repairs" | "cash";

type ReportsContext = {
  today: string;
  current_month: { from: string; to: string };
  previous_month: { from: string; to: string };
};

type SalesReportDay = {
  date: string;
  invoice_count: number;
  sales_total: number;
  returns_count: number;
  returns_total: number;
  net_total: number;
};

type SalesReport = {
  period: { from: string; to: string };
  summary: {
    invoice_count: number;
    sales_total: number;
    returns_count: number;
    returns_total: number;
    net_total: number;
  };
  days: SalesReportDay[];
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
  const [report, setReport] = useState<SalesReport | null>(null);
  const [reportLoading, setReportLoading] = useState(false);
  const [reportError, setReportError] = useState<string | null>(null);
  const reportSeq = useRef(0);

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
  const salesVisible = visibleTabs.some((t) => t.key === "sales");

  const loadReport = useCallback(async () => {
    if (!dateFrom || !dateTo || dateFrom > dateTo) return;
    const seq = ++reportSeq.current;
    setReportLoading(true);
    setReportError(null);
    try {
      const data = await api<SalesReport>(
        `/reports/sales?date_from=${encodeURIComponent(dateFrom)}&date_to=${encodeURIComponent(dateTo)}`,
      );
      if (seq !== reportSeq.current) return;
      setReport(data ?? null);
    } catch {
      if (seq !== reportSeq.current) return;
      setReportError(ar.reports.sales.loadError);
      setReport(null);
    } finally {
      if (seq === reportSeq.current) setReportLoading(false);
    }
  }, [dateFrom, dateTo]);

  useEffect(() => {
    if (activeTab !== "sales" || !salesVisible || !context) return;
    void loadReport();
  }, [activeTab, salesVisible, context, loadReport]);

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

          {activeTab === "sales" && salesVisible ? (
            <div className="space-y-4">
              {reportError ? (
                <div
                  role="alert"
                  className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800"
                >
                  <span>{reportError}</span>
                  <Button variant="ghost" onClick={() => void loadReport()} disabled={reportLoading}>
                    {ar.reports.retry}
                  </Button>
                </div>
              ) : null}

              {reportLoading ? (
                <div className="text-sm text-slate-500">{ar.common.loading}</div>
              ) : report ? (
                <>
                  <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
                    <StatCard
                      label={ar.reports.sales.invoiceCount}
                      value={formatCount(report.summary.invoice_count)}
                      icon={ReceiptText}
                    />
                    <StatCard
                      label={ar.reports.sales.salesTotal}
                      value={<Money value={report.summary.sales_total} tone="inherit" />}
                      icon={ShoppingCart}
                    />
                    <StatCard
                      label={ar.reports.sales.returnsTotal}
                      value={<Money value={report.summary.returns_total} tone="inherit" />}
                      note={`${formatCount(report.summary.returns_count)} ${ar.reports.sales.returnDoc}`}
                      icon={RotateCcw}
                    />
                    <StatCard
                      label={ar.reports.sales.netTotal}
                      value={<Money value={report.summary.net_total} tone="inherit" />}
                      featured
                      icon={BarChart3}
                    />
                  </div>

                  {report.days.length === 0 ? (
                    <div className="rounded-2xl border border-dashed border-slate-300 p-8 text-center text-slate-500">
                      {ar.reports.sales.empty}
                    </div>
                  ) : (
                    <Table>
                      <thead>
                        <tr>
                          <th className="p-3">{ar.reports.sales.date}</th>
                          <th className="p-3">{ar.reports.sales.invoiceCount}</th>
                          <th className="p-3">{ar.reports.sales.salesTotal}</th>
                          <th className="p-3">{ar.reports.sales.returnsTotal}</th>
                          <th className="p-3">{ar.reports.sales.netTotal}</th>
                        </tr>
                      </thead>
                      <tbody>
                        {report.days.map((day) => (
                          <tr key={day.date} className="border-t border-slate-100">
                            <td className="p-3"><span dir="ltr">{day.date}</span></td>
                            <td className="p-3">{formatCount(day.invoice_count)}</td>
                            <td className="p-3"><Money value={day.sales_total} /></td>
                            <td className="p-3"><Money value={day.returns_total} /></td>
                            <td className="p-3"><Money value={day.net_total} tone="auto" /></td>
                          </tr>
                        ))}
                      </tbody>
                    </Table>
                  )}
                </>
              ) : null}
            </div>
          ) : (
            <div className="rounded-2xl border border-dashed border-slate-300 p-8 text-center text-slate-500">
              {ar.common.soon}
            </div>
          )}
        </div>
      </Card>
    </div>
  );
}
