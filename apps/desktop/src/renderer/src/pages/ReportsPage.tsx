import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  AlertTriangle,
  BarChart3,
  Boxes,
  CreditCard,
  ReceiptText,
  RotateCcw,
  ShoppingCart,
  TrendingUp,
  Wallet,
  Wrench,
} from "lucide-react";
import { api } from "../lib/api";
import { formatCompactNumber } from "@cashier/shared";
import { ar } from "../lib/ar";
import { PageHeader } from "../components/PageHeader";
import { Tabs, type TabItem } from "../components/Tabs";
import {
  Button,
  Card,
  Field,
  Input,
  Money,
  StatCard,
  Table,
  formatCount,
} from "../components/ui";
import { usePermissions, useVisibleTabs } from "../lib/usePermissions";
import { PhoneNumber } from "../components/PhoneNumber";

type DebtsReport = {
  customers: {
    items: Array<{
      id: number;
      name: string;
      phone: string | null;
      remaining: number;
      oldest_doc_date: string | null;
    }>;
    page: number;
    page_size: number;
    total: number;
  };
  suppliers: Array<{
    id: number;
    name: string;
    phone: string | null;
    remaining: number;
    oldest_invoice_date: string | null;
    next_due_date: string | null;
  }>;
  suppliers_visible: boolean;
  repairs: Array<{
    id: number;
    number: number;
    customer_name: string;
    customer_phone: string | null;
    remaining: number;
    price_basis: "final" | "estimate";
  }>;
  totals: {
    receivables: number;
    customers: number;
    repairs: number;
    payables: number | null;
    net: number | null;
  };
};

type RepairsReport = {
  period: { from: string; to: string };
  summary: {
    received: number;
    ready: number;
    delivered: number;
    cancelled: number;
    deposits_total: number;
    finals_total: number;
    refunds_total: number;
    collected_net: number;
    avg_ready_hours: number | null;
  };
  open_now: { received: number; in_progress: number; ready: number; total: number };
  days: Array<{ date: string; received: number; delivered: number; collected_net: number }>;
};

type CashReport = {
  period: { from: string; to: string };
  accounts: Array<{
    code: string;
    name: string;
    type: "cash" | "wallet" | "instapay";
    identifier: string | null;
    is_active: boolean;
    opening_balance: number;
    total_in: number;
    total_out: number;
    closing_balance: number;
  }>;
  by_kind: Array<{
    kind: string;
    in_total: number;
    in_count: number;
    out_total: number;
    out_count: number;
  }>;
  totals: {
    opening_balance: number;
    closing_balance: number;
    external_in: number;
    external_out: number;
    transfers_in: number;
    transfers_out: number;
  };
};

type ReportsTab = "sales" | "profit" | "inventory" | "purchases" | "debts" | "repairs" | "cash";

type PeriodPreset = "today" | "week" | "month" | "prevMonth";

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

type ProfitReportDay = {
  date: string;
  net_sales: number;
  net_cost: number;
  damaged_cost: number;
  profit: number;
};

type ProfitReport = {
  period: { from: string; to: string };
  summary: { net_sales: number; net_cost: number; damaged_cost: number; profit: number };
  days: ProfitReportDay[];
};

type InventoryReport = {
  summary: {
    active_products: number;
    low_stock_products: number;
    out_of_stock_products: number;
    available_phones: number;
    products_lot_cost: number;
    products_unlotted_cost: number;
    phones_cost: number;
    total_cost: number;
  };
  alerts: {
    items: Array<{
      product_id: number;
      name: string;
      min_qty: number;
      current_qty: number;
      status: "low" | "out";
    }>;
    page: number;
    page_size: number;
    total: number;
  };
  last_stocktake: {
    count_id: number;
    completed_at: string;
    shortage_cost: number;
    surplus_cost: number;
    missing_phones_count: number;
  } | null;
};

type PurchasesReportTotals = {
  invoice_count: number;
  purchases_total: number;
  returns_count: number;
  returns_total: number;
  net_total: number;
};

type PurchasesReport = {
  period: { from: string; to: string };
  summary: PurchasesReportTotals;
  days: Array<PurchasesReportTotals & { date: string }>;
  suppliers: Array<
    PurchasesReportTotals & { supplier_id: number | null; supplier_name: string | null }
  >;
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

type PeriodReport<T> = {
  data: T | null;
  loading: boolean;
  error: string | null;
  reload: () => Promise<void>;
};

/** One period report loader; only the active tab fetches. */
function usePeriodReport<T>(params: {
  path: string;
  enabled: boolean;
  from: string;
  to: string;
  errorMessage: string;
}): PeriodReport<T> {
  const { path, enabled, from, to, errorMessage } = params;
  const [data, setData] = useState<T | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const seq = useRef(0);

  const reload = useCallback(async () => {
    if (!enabled || !from || !to || from > to) return;
    const current = ++seq.current;
    setLoading(true);
    setError(null);
    try {
      const result = await api<T>(
        `${path}?date_from=${encodeURIComponent(from)}&date_to=${encodeURIComponent(to)}`,
      );
      if (current !== seq.current) return;
      setData(result ?? null);
    } catch {
      if (current !== seq.current) return;
      setError(errorMessage);
      setData(null);
    } finally {
      if (current === seq.current) setLoading(false);
    }
  }, [enabled, from, to, path, errorMessage]);

  useEffect(() => {
    void reload();
  }, [reload]);

  return { data, loading, error, reload };
}

export function ReportsPage() {
  const [tab, setTab] = useState<ReportsTab>("sales");
  const [context, setContext] = useState<ReportsContext | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [dateFrom, setDateFrom] = useState("");
  const [dateTo, setDateTo] = useState("");
  const [inventoryPage, setInventoryPage] = useState(1);
  // Which quick period is selected; null once the dates are edited by hand.
  const [preset, setPreset] = useState<PeriodPreset | null>("month");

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
  const { can } = usePermissions();
  const visibleTabs = useVisibleTabs(tabItems, TAB_PERMISSIONS).filter(
    (item) =>
      (item.key !== "profit" || (can("tab.reports.profit") && can("view.cost"))) &&
      (item.key !== "purchases" || (can("tab.reports.purchases") && can("view.cost"))),
  );
  const activeTab = (visibleTabs.some((t) => t.key === tab) ? tab : (visibleTabs[0]?.key ?? "sales")) as ReportsTab;
  const salesVisible = visibleTabs.some((t) => t.key === "sales");
  const profitVisible = visibleTabs.some((t) => t.key === "profit");
  const inventoryVisible = visibleTabs.some((t) => t.key === "inventory");
  const purchasesVisible = visibleTabs.some((t) => t.key === "purchases");
  const debtsVisible = visibleTabs.some((t) => t.key === "debts");
  const repairsVisible = visibleTabs.some((t) => t.key === "repairs");
  const cashVisible = visibleTabs.some((t) => t.key === "cash");

  const sales = usePeriodReport<SalesReport>({
    path: "/reports/sales",
    enabled: activeTab === "sales" && salesVisible,
    from: dateFrom,
    to: dateTo,
    errorMessage: ar.reports.sales.loadError,
  });
  const profit = usePeriodReport<ProfitReport>({
    path: "/reports/profit",
    enabled: activeTab === "profit" && profitVisible,
    from: dateFrom,
    to: dateTo,
    errorMessage: ar.reports.profit.loadError,
  });
  const purchases = usePeriodReport<PurchasesReport>({
    path: "/reports/purchases",
    enabled: activeTab === "purchases" && purchasesVisible,
    from: dateFrom,
    to: dateTo,
    errorMessage: ar.reports.purchases.loadError,
  });
  const repairsReport = usePeriodReport<RepairsReport>({
    path: "/reports/repairs",
    enabled: activeTab === "repairs" && repairsVisible,
    from: dateFrom,
    to: dateTo,
    errorMessage: ar.reports.repairs.loadError,
  });
  const cashReport = usePeriodReport<CashReport>({
    path: "/reports/cash",
    enabled: activeTab === "cash" && cashVisible,
    from: dateFrom,
    to: dateTo,
    errorMessage: ar.reports.cash.loadError,
  });

  const debtsSeq = useRef(0);
  const [debts, setDebts] = useState<DebtsReport | null>(null);
  const [debtsPage, setDebtsPage] = useState(1);
  const [debtsLoading, setDebtsLoading] = useState(false);
  const [debtsError, setDebtsError] = useState<string | null>(null);
  const loadDebts = useCallback(async () => {
    if (activeTab !== "debts" || !debtsVisible) return;
    const current = ++debtsSeq.current;
    setDebtsLoading(true);
    setDebtsError(null);
    try {
      const result = await api<DebtsReport>(`/reports/debts?page=${debtsPage}&page_size=20`);
      if (current !== debtsSeq.current) return;
      setDebts(result ?? null);
    } catch {
      if (current !== debtsSeq.current) return;
      setDebtsError(ar.reports.debts.loadError);
      setDebts(null);
    } finally {
      if (current === debtsSeq.current) setDebtsLoading(false);
    }
  }, [activeTab, debtsVisible, debtsPage]);
  useEffect(() => {
    void loadDebts();
  }, [loadDebts]);

  const inventorySeq = useRef(0);
  const [inventory, setInventory] = useState<InventoryReport | null>(null);
  const [inventoryLoading, setInventoryLoading] = useState(false);
  const [inventoryError, setInventoryError] = useState<string | null>(null);
  const loadInventory = useCallback(async () => {
    if (activeTab !== "inventory" || !inventoryVisible) return;
    const current = ++inventorySeq.current;
    setInventoryLoading(true);
    setInventoryError(null);
    try {
      const result = await api<InventoryReport>(`/reports/inventory?page=${inventoryPage}&page_size=20`);
      if (current !== inventorySeq.current) return;
      setInventory(result ?? null);
    } catch {
      if (current !== inventorySeq.current) return;
      setInventoryError(ar.reports.inventory.loadError);
      setInventory(null);
    } finally {
      if (current === inventorySeq.current) setInventoryLoading(false);
    }
  }, [activeTab, inventoryVisible, inventoryPage]);

  useEffect(() => {
    void loadInventory();
  }, [loadInventory]);

  function applyToday() {
    if (!context) return;
    setPreset("today");
    setDateFrom(context.today);
    setDateTo(context.today);
  }
  function applyWeek() {
    if (!context) return;
    setPreset("week");
    setDateFrom(addDays(context.today, -6));
    setDateTo(context.today);
  }
  function applyMonth() {
    if (!context) return;
    setPreset("month");
    setDateFrom(context.current_month.from);
    setDateTo(context.today);
  }
  function applyPrevMonth() {
    if (!context) return;
    setPreset("prevMonth");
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

          {activeTab === "inventory" || activeTab === "debts" ? (
            <div className="rounded-2xl border border-slate-200 bg-slate-50 p-4">
              <div className="text-sm font-semibold text-slate-700">
                {activeTab === "debts" ? ar.reports.debts.currentNote : ar.reports.inventory.currentNote}
              </div>
            </div>
          ) : (
            <div className="rounded-2xl border border-slate-200 bg-slate-50 p-4">
              <div className="mb-3 text-sm font-semibold text-slate-700">{ar.reports.period.title}</div>
              <div className="flex flex-wrap items-end gap-3">
                <div className="w-44">
                  <Field label={ar.reports.period.from}>
                    <Input type="date" value={dateFrom} onChange={(e) => { setPreset(null); setDateFrom(e.target.value); }} />
                  </Field>
                </div>
                <div className="w-44">
                  <Field label={ar.reports.period.to}>
                    <Input type="date" value={dateTo} onChange={(e) => { setPreset(null); setDateTo(e.target.value); }} />
                  </Field>
                </div>
                <div className="flex flex-wrap gap-2">
                  <Button variant={preset === "today" ? "primary" : "ghost"} aria-pressed={preset === "today"} onClick={applyToday} disabled={periodDisabled || loading}>{ar.reports.period.today}</Button>
                  <Button variant={preset === "week" ? "primary" : "ghost"} aria-pressed={preset === "week"} onClick={applyWeek} disabled={periodDisabled || loading}>{ar.reports.period.week}</Button>
                  <Button variant={preset === "month" ? "primary" : "ghost"} aria-pressed={preset === "month"} onClick={applyMonth} disabled={periodDisabled || loading}>{ar.reports.period.month}</Button>
                  <Button variant={preset === "prevMonth" ? "primary" : "ghost"} aria-pressed={preset === "prevMonth"} onClick={applyPrevMonth} disabled={periodDisabled || loading}>{ar.reports.period.prevMonth}</Button>
                </div>
              </div>
              {loading && !context ? (
                <div className="mt-3 text-sm text-slate-500">{ar.common.loading}</div>
              ) : null}
            </div>
          )}

          {activeTab === "sales" && salesVisible ? (
            <div className="space-y-4">
              {sales.error ? (
                <div
                  role="alert"
                  className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800"
                >
                  <span>{sales.error}</span>
                  <Button variant="ghost" onClick={() => void sales.reload()} disabled={sales.loading}>
                    {ar.reports.retry}
                  </Button>
                </div>
              ) : null}

              {sales.loading ? (
                <div className="text-sm text-slate-500">{ar.common.loading}</div>
              ) : sales.data ? (
                <>
                  <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
                    <StatCard compact
                      label={ar.reports.sales.invoiceCount}
                      value={formatCount(sales.data.summary.invoice_count)}
                      icon={ReceiptText}
                    />
                    <StatCard compact
                      label={ar.reports.sales.salesTotal}
                      value={<Money compact value={sales.data.summary.sales_total} tone="inherit" />}
                      icon={ShoppingCart}
                    />
                    <StatCard compact
                      label={ar.reports.sales.returnsTotal}
                      value={<Money compact value={sales.data.summary.returns_total} tone="inherit" />}
                      note={`${formatCount(sales.data.summary.returns_count)} ${ar.reports.sales.returnDoc}`}
                      icon={RotateCcw}
                    />
                    <StatCard compact
                      label={ar.reports.sales.netTotal}
                      value={<Money compact value={sales.data.summary.net_total} tone="inherit" />}
                      featured
                      icon={BarChart3}
                    />
                  </div>

                  {sales.data.days.length === 0 ? (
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
                        {sales.data.days.map((day) => (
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
          ) : null}

          {activeTab === "profit" && profitVisible ? (
            <div className="space-y-4">
              <p className="text-xs text-slate-500">{ar.reports.profit.note}</p>

              {profit.error ? (
                <div
                  role="alert"
                  className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800"
                >
                  <span>{profit.error}</span>
                  <Button variant="ghost" onClick={() => void profit.reload()} disabled={profit.loading}>
                    {ar.reports.retry}
                  </Button>
                </div>
              ) : null}

              {profit.loading ? (
                <div className="text-sm text-slate-500">{ar.common.loading}</div>
              ) : profit.data ? (
                <>
                  <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
                    <StatCard compact
                      label={ar.reports.profit.netSales}
                      value={<Money compact value={profit.data.summary.net_sales} tone="inherit" />}
                      icon={ShoppingCart}
                    />
                    <StatCard compact
                      label={ar.reports.profit.netCost}
                      value={<Money compact value={profit.data.summary.net_cost} tone="inherit" />}
                      icon={Boxes}
                    />
                    <StatCard compact
                      label={ar.reports.profit.damagedCost}
                      value={<Money compact value={profit.data.summary.damaged_cost} tone="inherit" />}
                      icon={AlertTriangle}
                    />
                    <StatCard compact
                      label={ar.reports.profit.grossProfit}
                      value={<Money compact value={profit.data.summary.profit} tone="inherit" />}
                      featured
                      icon={TrendingUp}
                    />
                  </div>

                  {profit.data.days.length === 0 ? (
                    <div className="rounded-2xl border border-dashed border-slate-300 p-8 text-center text-slate-500">
                      {ar.reports.profit.empty}
                    </div>
                  ) : (
                    <Table>
                      <thead>
                        <tr>
                          <th className="p-3">{ar.reports.profit.date}</th>
                          <th className="p-3">{ar.reports.profit.netSales}</th>
                          <th className="p-3">{ar.reports.profit.netCost}</th>
                          <th className="p-3">{ar.reports.profit.damagedCost}</th>
                          <th className="p-3">{ar.reports.profit.grossProfit}</th>
                        </tr>
                      </thead>
                      <tbody>
                        {profit.data.days.map((day) => (
                          <tr key={day.date} className="border-t border-slate-100">
                            <td className="p-3"><span dir="ltr">{day.date}</span></td>
                            <td className="p-3"><Money value={day.net_sales} /></td>
                            <td className="p-3"><Money value={day.net_cost} /></td>
                            <td className="p-3"><Money value={day.damaged_cost} /></td>
                            <td className="p-3"><Money value={day.profit} tone="auto" /></td>
                          </tr>
                        ))}
                      </tbody>
                    </Table>
                  )}
                </>
              ) : null}
            </div>
          ) : null}

          {activeTab === "inventory" && inventoryVisible ? (
            <div className="space-y-4">
              {inventoryError ? (
                <div
                  role="alert"
                  className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800"
                >
                  <span>{inventoryError}</span>
                  <Button variant="ghost" onClick={() => void loadInventory()} disabled={inventoryLoading}>
                    {ar.reports.retry}
                  </Button>
                </div>
              ) : null}

              {inventoryLoading ? (
                <div className="text-sm text-slate-500">{ar.common.loading}</div>
              ) : inventory ? (
                <>
                  <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
                    <StatCard compact label={ar.reports.inventory.activeProducts} value={formatCompactNumber(inventory.summary.active_products)} icon={Boxes} />
                    <StatCard compact label={ar.reports.inventory.lowStock} value={formatCompactNumber(inventory.summary.low_stock_products)} icon={AlertTriangle} />
                    <StatCard compact label={ar.reports.inventory.outOfStock} value={formatCompactNumber(inventory.summary.out_of_stock_products)} icon={AlertTriangle} />
                    <StatCard compact label={ar.reports.inventory.availablePhones} value={formatCompactNumber(inventory.summary.available_phones)} icon={Boxes} />
                  </div>

                  {can("view.cost") ? (
                    <div className="rounded-2xl border border-slate-200 bg-white p-4">
                      <div className="mb-3 text-sm font-semibold text-slate-700">{ar.reports.inventory.costTitle}</div>
                      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
                        <StatCard compact label={ar.reports.inventory.lotCost} value={<Money compact value={inventory.summary.products_lot_cost} tone="inherit" />} />
                        <StatCard compact label={ar.reports.inventory.unlottedCost} value={<Money compact value={inventory.summary.products_unlotted_cost} tone="inherit" />} />
                        <StatCard compact label={ar.reports.inventory.phonesCost} value={<Money compact value={inventory.summary.phones_cost} tone="inherit" />} />
                        <StatCard compact label={ar.reports.inventory.totalCost} value={<Money compact value={inventory.summary.total_cost} tone="inherit" />} featured />
                      </div>
                    </div>
                  ) : null}

                  <div className="space-y-3">
                    <div className="text-sm font-semibold text-slate-700">{ar.reports.inventory.alertsTitle}</div>
                    {inventory.alerts.items.length === 0 ? (
                      <div className="rounded-2xl border border-dashed border-slate-300 p-8 text-center text-slate-500">
                        {ar.reports.inventory.emptyAlerts}
                      </div>
                    ) : (
                      <>
                        <Table>
                          <thead>
                            <tr>
                              <th className="p-3">{ar.reports.inventory.product}</th>
                              <th className="p-3">{ar.reports.inventory.currentQty}</th>
                              <th className="p-3">{ar.reports.inventory.minQty}</th>
                              <th className="p-3">{ar.reports.inventory.status}</th>
                            </tr>
                          </thead>
                          <tbody>
                            {inventory.alerts.items.map((row) => (
                              <tr key={row.product_id} className="border-t border-slate-100">
                                <td className="p-3">{row.name}</td>
                                <td className="p-3">{formatCount(row.current_qty)}</td>
                                <td className="p-3">{formatCount(row.min_qty)}</td>
                                <td className="p-3">
                                  {row.status === "out" ? ar.reports.inventory.statusOut : ar.reports.inventory.statusLow}
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </Table>
                        <div className="flex flex-wrap items-center justify-between gap-2 text-sm text-slate-600">
                          <span>{formatCount(inventory.alerts.total)}</span>
                          <div className="flex gap-2">
                            <Button variant="ghost" disabled={inventoryPage <= 1 || inventoryLoading} onClick={() => setInventoryPage((p) => Math.max(1, p - 1))}>
                              {ar.accounts.pager.prev}
                            </Button>
                            <span>{inventory.alerts.page} / {Math.max(1, Math.ceil(inventory.alerts.total / inventory.alerts.page_size))}</span>
                            <Button
                              variant="ghost"
                              disabled={inventoryLoading || inventory.alerts.page >= Math.ceil(inventory.alerts.total / inventory.alerts.page_size)}
                              onClick={() => setInventoryPage((p) => p + 1)}
                            >
                              {ar.accounts.pager.next}
                            </Button>
                          </div>
                        </div>
                      </>
                    )}
                  </div>

                  <div className="rounded-2xl border border-slate-200 bg-white p-4">
                    <div className="mb-3 text-sm font-semibold text-slate-700">{ar.reports.inventory.lastCountTitle}</div>
                    {!inventory.last_stocktake ? (
                      <div className="text-sm text-slate-500">{ar.reports.inventory.noCount}</div>
                    ) : (
                      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
                        <StatCard compact label={ar.reports.inventory.countDate} value={<span dir="ltr">{inventory.last_stocktake.completed_at.slice(0, 10)}</span>} />
                        {can("view.cost") ? (
                          <StatCard compact label={ar.reports.inventory.shortageCost} value={<Money compact value={inventory.last_stocktake.shortage_cost} tone="inherit" />} />
                        ) : null}
                        {can("view.cost") ? (
                          <StatCard compact label={ar.reports.inventory.surplusCost} value={<Money compact value={inventory.last_stocktake.surplus_cost} tone="inherit" />} />
                        ) : null}
                        <StatCard compact label={ar.reports.inventory.missingPhones} value={formatCompactNumber(inventory.last_stocktake.missing_phones_count)} />
                      </div>
                    )}
                  </div>
                </>
              ) : null}
            </div>
          ) : null}

          {activeTab === "purchases" && purchasesVisible ? (
            <div className="space-y-4">
              <p className="text-xs text-slate-500">{ar.reports.purchases.note}</p>
              {purchases.error ? (
                <div
                  role="alert"
                  className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800"
                >
                  <span>{purchases.error}</span>
                  <Button variant="ghost" onClick={() => void purchases.reload()} disabled={purchases.loading}>
                    {ar.reports.retry}
                  </Button>
                </div>
              ) : null}

              {purchases.loading ? (
                <div className="text-sm text-slate-500">{ar.common.loading}</div>
              ) : purchases.data ? (
                <>
                  <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
                    <StatCard compact
                      label={ar.reports.purchases.invoiceCount}
                      value={formatCount(purchases.data.summary.invoice_count)}
                      icon={ReceiptText}
                    />
                    <StatCard compact
                      label={ar.reports.purchases.purchasesTotal}
                      value={<Money compact value={purchases.data.summary.purchases_total} tone="inherit" />}
                      icon={ShoppingCart}
                    />
                    <StatCard compact
                      label={ar.reports.purchases.returnsTotal}
                      value={<Money compact value={purchases.data.summary.returns_total} tone="inherit" />}
                      note={`${formatCount(purchases.data.summary.returns_count)} ${ar.reports.purchases.returnDoc}`}
                      icon={RotateCcw}
                    />
                    <StatCard compact
                      label={ar.reports.purchases.netTotal}
                      value={<Money compact value={purchases.data.summary.net_total} tone="inherit" />}
                      featured
                      icon={BarChart3}
                    />
                  </div>

                  {purchases.data.days.length === 0 ? (
                    <div className="rounded-2xl border border-dashed border-slate-300 p-8 text-center text-slate-500">
                      {ar.reports.purchases.empty}
                    </div>
                  ) : (
                    <>
                      <Table>
                        <thead>
                          <tr>
                            <th className="p-3">{ar.reports.purchases.date}</th>
                            <th className="p-3">{ar.reports.purchases.invoiceCount}</th>
                            <th className="p-3">{ar.reports.purchases.purchasesTotal}</th>
                            <th className="p-3">{ar.reports.purchases.returnsTotal}</th>
                            <th className="p-3">{ar.reports.purchases.netTotal}</th>
                          </tr>
                        </thead>
                        <tbody>
                          {purchases.data.days.map((day) => (
                            <tr key={day.date} className="border-t border-slate-100">
                              <td className="p-3"><span dir="ltr">{day.date}</span></td>
                              <td className="p-3">{formatCount(day.invoice_count)}</td>
                              <td className="p-3"><Money value={day.purchases_total} /></td>
                              <td className="p-3"><Money value={day.returns_total} /></td>
                              <td className="p-3"><Money value={day.net_total} tone="auto" /></td>
                            </tr>
                          ))}
                        </tbody>
                      </Table>

                      <div className="text-sm font-semibold text-slate-700">{ar.reports.purchases.bySupplier}</div>
                      <Table>
                        <thead>
                          <tr>
                            <th className="p-3">{ar.reports.purchases.supplier}</th>
                            <th className="p-3">{ar.reports.purchases.invoiceCount}</th>
                            <th className="p-3">{ar.reports.purchases.purchasesTotal}</th>
                            <th className="p-3">{ar.reports.purchases.returnsTotal}</th>
                            <th className="p-3">{ar.reports.purchases.netTotal}</th>
                          </tr>
                        </thead>
                        <tbody>
                          {purchases.data.suppliers.map((row) => (
                            <tr key={row.supplier_id ?? "individuals"} className="border-t border-slate-100">
                              <td className="p-3">{row.supplier_id === null ? ar.reports.purchases.individuals : (row.supplier_name ?? "")}</td>
                              <td className="p-3">{formatCount(row.invoice_count)}</td>
                              <td className="p-3"><Money value={row.purchases_total} /></td>
                              <td className="p-3"><Money value={row.returns_total} /></td>
                              <td className="p-3"><Money value={row.net_total} tone="auto" /></td>
                            </tr>
                          ))}
                        </tbody>
                      </Table>
                    </>
                  )}
                </>
              ) : null}
            </div>
          ) : null}

          {activeTab === "debts" && debtsVisible ? (
            <div className="space-y-4">
              {debtsError ? (
                <div
                  role="alert"
                  className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800"
                >
                  <span>{debtsError}</span>
                  <Button variant="ghost" onClick={() => void loadDebts()} disabled={debtsLoading}>
                    {ar.reports.retry}
                  </Button>
                </div>
              ) : null}
              {debtsLoading && !debts ? (
                <div className="text-sm text-slate-500">{ar.reports.debts.loading}</div>
              ) : debts ? (
                <>
                  <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
                    <StatCard compact
                      label={ar.reports.debts.receivables}
                      value={<Money compact value={debts.totals.receivables} tone="inherit" />}
                      note={`${ar.reports.debts.customersTotal}: ${formatCount(debts.totals.customers)} · ${ar.reports.debts.repairsTotal}: ${formatCount(debts.totals.repairs)}`}
                    />
                    {debts.suppliers_visible && debts.totals.payables !== null && debts.totals.net !== null ? (
                      <>
                        <StatCard compact
                          label={ar.reports.debts.payables}
                          value={<Money compact value={debts.totals.payables} tone="inherit" />}
                        />
                        <StatCard compact
                          label={ar.reports.debts.net}
                          value={<Money compact value={debts.totals.net} tone="inherit" />}
                          featured
                        />
                      </>
                    ) : (
                      <div className="rounded-2xl border border-dashed border-slate-300 p-4 text-sm text-slate-500">
                        {ar.reports.debts.suppliersHidden}
                      </div>
                    )}
                  </div>

                  <div className="space-y-2">
                    <div className="text-sm font-semibold text-slate-700">{ar.reports.debts.customersTitle}</div>
                    {debts.customers.items.length === 0 ? (
                      <div className="rounded-2xl border border-dashed border-slate-300 p-4 text-center text-sm text-slate-500">
                        {ar.reports.debts.empty}
                      </div>
                    ) : (
                      <>
                        <Table>
                          <thead>
                            <tr>
                              <th className="p-3">{ar.reports.debts.name}</th>
                              <th className="p-3">{ar.reports.debts.phone}</th>
                              <th className="p-3">{ar.reports.debts.oldestDoc}</th>
                              <th className="p-3">{ar.reports.debts.remaining}</th>
                            </tr>
                          </thead>
                          <tbody>
                            {debts.customers.items.map((row) => (
                              <tr key={row.id}>
                                <td className="p-3">{row.name}</td>
                                <td className="p-3"><PhoneNumber value={row.phone} showCall={false} /></td>
                                <td className="p-3"><span dir="ltr">{row.oldest_doc_date?.slice(0, 10) ?? ""}</span></td>
                                <td className="p-3 font-semibold text-emerald-700">
                                  <Money value={row.remaining} tone="inherit" />
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </Table>
                        <div className="flex items-center justify-between text-sm text-slate-600">
                          <span>{formatCount(debts.customers.total)}</span>
                          <div className="flex items-center gap-2">
                            <Button
                              variant="ghost"
                              disabled={debtsPage <= 1 || debtsLoading}
                              onClick={() => setDebtsPage((p) => Math.max(1, p - 1))}
                            >
                              {ar.reports.debts.prev}
                            </Button>
                            <span>
                              {debts.customers.page} / {Math.max(1, Math.ceil(debts.customers.total / debts.customers.page_size))}
                            </span>
                            <Button
                              variant="ghost"
                              disabled={debtsLoading || debts.customers.page >= Math.ceil(debts.customers.total / debts.customers.page_size)}
                              onClick={() => setDebtsPage((p) => p + 1)}
                            >
                              {ar.reports.debts.next}
                            </Button>
                          </div>
                        </div>
                      </>
                    )}
                  </div>

                  {debts.suppliers_visible ? (
                    <div className="space-y-2">
                      <div className="text-sm font-semibold text-slate-700">{ar.reports.debts.suppliersTitle}</div>
                      {debts.suppliers.length === 0 ? (
                        <div className="rounded-2xl border border-dashed border-slate-300 p-4 text-center text-sm text-slate-500">
                          {ar.reports.debts.empty}
                        </div>
                      ) : (
                        <Table>
                          <thead>
                            <tr>
                              <th className="p-3">{ar.reports.debts.name}</th>
                              <th className="p-3">{ar.reports.debts.oldestInvoice}</th>
                              <th className="p-3">{ar.reports.debts.nextDue}</th>
                              <th className="p-3">{ar.reports.debts.remaining}</th>
                            </tr>
                          </thead>
                          <tbody>
                            {debts.suppliers.map((row) => (
                              <tr key={row.id}>
                                <td className="p-3">{row.name}</td>
                                <td className="p-3"><span dir="ltr">{row.oldest_invoice_date?.slice(0, 10) ?? ""}</span></td>
                                <td className="p-3"><span dir="ltr">{row.next_due_date?.slice(0, 10) ?? ""}</span></td>
                                <td className="p-3 font-semibold text-red-700">
                                  <Money value={row.remaining} tone="inherit" />
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </Table>
                      )}
                    </div>
                  ) : null}

                  <div className="space-y-2">
                    <div className="text-sm font-semibold text-slate-700">{ar.reports.debts.repairsTitle}</div>
                    {debts.repairs.length === 0 ? (
                      <div className="rounded-2xl border border-dashed border-slate-300 p-4 text-center text-sm text-slate-500">
                        {ar.reports.debts.empty}
                      </div>
                    ) : (
                      <Table>
                        <thead>
                          <tr>
                            <th className="p-3">{ar.reports.debts.ticket}</th>
                            <th className="p-3">{ar.reports.debts.name}</th>
                            <th className="p-3">{ar.reports.debts.phone}</th>
                            <th className="p-3">{ar.reports.debts.priceBasis}</th>
                            <th className="p-3">{ar.reports.debts.remaining}</th>
                          </tr>
                        </thead>
                        <tbody>
                          {debts.repairs.map((row) => (
                            <tr key={row.id}>
                              <td className="p-3"><span dir="ltr">{row.number}</span></td>
                              <td className="p-3">{row.customer_name}</td>
                              <td className="p-3"><PhoneNumber value={row.customer_phone} showCall={false} /></td>
                              <td className="p-3">
                                {row.price_basis === "estimate" ? ar.reports.debts.estimate : ar.reports.debts.final}
                              </td>
                              <td className="p-3 font-semibold text-emerald-700">
                                <Money value={row.remaining} tone="inherit" />
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </Table>
                    )}
                  </div>
                </>
              ) : null}
            </div>
          ) : null}

          {activeTab === "repairs" && repairsVisible ? (
            <div className="space-y-4">
              <p className="text-xs text-slate-500">{ar.reports.repairs.note}</p>
              {repairsReport.error ? (
                <div
                  role="alert"
                  className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800"
                >
                  <span>{repairsReport.error}</span>
                  <Button variant="ghost" onClick={() => void repairsReport.reload()} disabled={repairsReport.loading}>
                    {ar.reports.retry}
                  </Button>
                </div>
              ) : null}

              {repairsReport.loading ? (
                <div className="text-sm text-slate-500">{ar.common.loading}</div>
              ) : repairsReport.data ? (
                <>
                  <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
                    <StatCard compact
                      label={ar.reports.repairs.received}
                      value={formatCount(repairsReport.data.summary.received)}
                      icon={ReceiptText}
                    />
                    <StatCard compact
                      label={ar.reports.repairs.delivered}
                      value={formatCount(repairsReport.data.summary.delivered)}
                      icon={Wrench}
                    />
                    <StatCard compact
                      label={ar.reports.repairs.cancelled}
                      value={formatCount(repairsReport.data.summary.cancelled)}
                      icon={RotateCcw}
                    />
                    <StatCard compact
                      label={ar.reports.repairs.avgReady}
                      value={
                        repairsReport.data.summary.avg_ready_hours === null
                          ? "—"
                          : `${repairsReport.data.summary.avg_ready_hours} ${ar.reports.repairs.hoursUnit}`
                      }
                      icon={BarChart3}
                    />
                  </div>
                  <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
                    <StatCard compact
                      label={ar.reports.repairs.collected}
                      value={<Money compact value={repairsReport.data.summary.collected_net} tone="inherit" />}
                      note={ar.reports.repairs.collectedNote}
                      featured
                      icon={Wallet}
                    />
                    <StatCard compact
                      label={ar.reports.repairs.deposits}
                      value={<Money compact value={repairsReport.data.summary.deposits_total} tone="inherit" />}
                      icon={Wallet}
                    />
                    <StatCard compact
                      label={ar.reports.repairs.finals}
                      value={<Money compact value={repairsReport.data.summary.finals_total} tone="inherit" />}
                      icon={Wallet}
                    />
                    <StatCard compact
                      label={ar.reports.repairs.refunds}
                      value={<Money compact value={repairsReport.data.summary.refunds_total} tone="inherit" />}
                      icon={RotateCcw}
                    />
                  </div>

                  <div className="rounded-2xl border border-slate-200 bg-slate-50 p-4 text-sm text-slate-700">
                    <span className="font-semibold">{ar.reports.repairs.openNow}: </span>
                    {`${ar.reports.repairs.received} ${formatCount(repairsReport.data.open_now.received)} · ${ar.reports.repairs.inProgress} ${formatCount(repairsReport.data.open_now.in_progress)} · ${ar.reports.repairs.readyNow} ${formatCount(repairsReport.data.open_now.ready)} · ${ar.reports.repairs.total} ${formatCount(repairsReport.data.open_now.total)}`}
                  </div>

                  {repairsReport.data.days.length === 0 ? (
                    <div className="rounded-2xl border border-dashed border-slate-300 p-8 text-center text-slate-500">
                      {ar.reports.repairs.empty}
                    </div>
                  ) : (
                    <Table>
                      <thead>
                        <tr>
                          <th className="p-3">{ar.reports.repairs.date}</th>
                          <th className="p-3">{ar.reports.repairs.received}</th>
                          <th className="p-3">{ar.reports.repairs.delivered}</th>
                          <th className="p-3">{ar.reports.repairs.collected}</th>
                        </tr>
                      </thead>
                      <tbody>
                        {repairsReport.data.days.map((day) => (
                          <tr key={day.date} className="border-t border-slate-100">
                            <td className="p-3"><span dir="ltr">{day.date}</span></td>
                            <td className="p-3">{formatCount(day.received)}</td>
                            <td className="p-3">{formatCount(day.delivered)}</td>
                            <td className="p-3"><Money value={day.collected_net} tone="auto" /></td>
                          </tr>
                        ))}
                      </tbody>
                    </Table>
                  )}
                </>
              ) : null}
            </div>
          ) : null}

          {activeTab === "cash" && cashVisible ? (
            <div className="space-y-4">
              <p className="text-xs text-slate-500">{ar.reports.cash.note}</p>
              {cashReport.error ? (
                <div
                  role="alert"
                  className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800"
                >
                  <span>{cashReport.error}</span>
                  <Button variant="ghost" onClick={() => void cashReport.reload()} disabled={cashReport.loading}>
                    {ar.reports.retry}
                  </Button>
                </div>
              ) : null}

              {cashReport.loading ? (
                <div className="text-sm text-slate-500">{ar.common.loading}</div>
              ) : cashReport.data ? (
                <>
                  <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
                    <StatCard
                      label={ar.reports.cash.opening}
                      value={<Money value={cashReport.data.totals.opening_balance} tone="inherit" compact />}
                      icon={Wallet}
                    />
                    <StatCard
                      label={ar.reports.cash.totalIn}
                      value={<Money value={cashReport.data.totals.external_in} tone="inherit" compact />}
                      icon={TrendingUp}
                    />
                    <StatCard
                      label={ar.reports.cash.totalOut}
                      value={<Money value={cashReport.data.totals.external_out} tone="inherit" compact />}
                      icon={RotateCcw}
                    />
                    <StatCard
                      label={ar.reports.cash.closing}
                      value={<Money value={cashReport.data.totals.closing_balance} tone="inherit" compact />}
                      featured
                      icon={Wallet}
                    />
                  </div>

                  <div className="text-sm font-semibold text-slate-700">{ar.reports.cash.accountsTitle}</div>
                  <Table>
                    <thead>
                      <tr>
                        <th className="p-3">{ar.reports.cash.account}</th>
                        <th className="p-3">{ar.reports.cash.opening}</th>
                        <th className="p-3">{ar.reports.cash.in}</th>
                        <th className="p-3">{ar.reports.cash.out}</th>
                        <th className="p-3">{ar.reports.cash.closing}</th>
                      </tr>
                    </thead>
                    <tbody>
                      {cashReport.data.accounts.map((row) => (
                        <tr key={row.code} className="border-t border-slate-100">
                          <td className="p-3">
                            {row.name}
                            {row.identifier ? (
                              <span dir="ltr" className="ms-2 text-xs text-slate-500">{row.identifier}</span>
                            ) : null}
                          </td>
                          <td className="p-3"><Money value={row.opening_balance} /></td>
                          <td className="p-3"><Money value={row.total_in} /></td>
                          <td className="p-3"><Money value={row.total_out} /></td>
                          <td className="p-3"><Money value={row.closing_balance} /></td>
                        </tr>
                      ))}
                    </tbody>
                  </Table>

                  {cashReport.data.by_kind.length === 0 ? (
                    <div className="rounded-2xl border border-dashed border-slate-300 p-8 text-center text-slate-500">
                      {ar.reports.cash.empty}
                    </div>
                  ) : (
                    <>
                      <div className="text-sm font-semibold text-slate-700">{ar.reports.cash.byKindTitle}</div>
                      <Table>
                        <thead>
                          <tr>
                            <th className="p-3">{ar.reports.cash.kind}</th>
                            <th className="p-3">{ar.reports.cash.in}</th>
                            <th className="p-3">{ar.reports.cash.out}</th>
                            <th className="p-3">{ar.reports.cash.count}</th>
                          </tr>
                        </thead>
                        <tbody>
                          {cashReport.data.by_kind.map((row) => (
                            <tr key={row.kind} className="border-t border-slate-100">
                              <td className="p-3">
                                {ar.accounts.kinds[row.kind as keyof typeof ar.accounts.kinds] ?? row.kind}
                              </td>
                              <td className="p-3"><Money value={row.in_total} /></td>
                              <td className="p-3"><Money value={row.out_total} /></td>
                              <td className="p-3">{formatCount(row.in_count + row.out_count)}</td>
                            </tr>
                          ))}
                        </tbody>
                      </Table>
                    </>
                  )}
                </>
              ) : null}
            </div>
          ) : null}

          {activeTab !== "sales" && activeTab !== "profit" && activeTab !== "inventory" && activeTab !== "purchases" && activeTab !== "debts" && activeTab !== "repairs" && activeTab !== "cash" ? (
            <div className="rounded-2xl border border-dashed border-slate-300 p-8 text-center text-slate-500">
              {ar.common.soon}
            </div>
          ) : null}
        </div>
      </Card>
    </div>
  );
}
