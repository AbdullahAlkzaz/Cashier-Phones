import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import {
  BarChart3,
  ClipboardCheck,
  Minus,
  Plus,
  Receipt,
  ShoppingCart,
  TrendingDown,
  TrendingUp,
  Truck,
  Wrench,
  type LucideIcon,
} from "lucide-react";
import { api } from "../lib/api";
import { ar } from "../lib/ar";
import { PageHeader } from "../components/PageHeader";
import { Card, CHART_PALETTE, Money, formatAmount, formatCount } from "../components/ui";
import { formatCompactNumber } from "@cashier/shared";
import type { PageKey } from "../components/Shell";
import { usePermissions } from "../lib/usePermissions";
import { InlineSearch } from "../components/InlineSearch";
import { requestQuickAction, type QuickAction } from "../lib/quickActions";
import { remainingOnCustomer } from "./repairs/shared";
import type { Row as RepairRow } from "./repairs/shared";
import {
  HighlightBarChart,
  MiniLineChart,
  ProgressRow,
  Sparkline,
  type MiniSeries,
} from "../components/DashboardCharts";
import {
  cairoHour,
  cairoToday,
  changePercent,
  dayLabel,
  fillDaily,
  greetingKey,
  periodFor,
  previousRange,
  type Preset,
} from "../lib/dashboardMath";

type SalesReport = {
  summary: { invoice_count: number; sales_total: number; returns_total: number; net_total: number };
  days: Array<{ date: string; sales_total: number; net_total: number }>;
};
type RepairsReport = {
  open_now: { received: number; in_progress: number; ready: number; total: number };
};
type InventoryReport = {
  summary: {
    active_products: number;
    low_stock_products: number;
    out_of_stock_products: number;
    available_phones: number;
  };
  alerts: {
    items: Array<{
      product_id: number;
      name: string;
      min_qty: number;
      current_qty: number;
      status: "low" | "out";
    }>;
    total: number;
  };
};
type DebtsReport = {
  customers: { items: Array<{ id: number; name: string; remaining: number }> };
  repairs?: Array<{ id: number; customer_name: string; remaining: number }>;
  suppliers_visible: boolean;
  totals: { receivables: number; payables: number | null };
};

type ReportState<T> = { data: T | null; loading: boolean; error: boolean; reload: () => void };

/** One GET per card. A null path means the session may not see that card: no request is made. */
function useReport<T>(path: string | null): ReportState<T> {
  const [state, setState] = useState<{ data: T | null; loading: boolean; error: boolean }>({
    data: null,
    loading: path !== null,
    error: false,
  });
  const [tick, setTick] = useState(0);
  const seq = useRef(0);
  useEffect(() => {
    const current = ++seq.current;
    if (path === null) {
      setState({ data: null, loading: false, error: false });
      return;
    }
    setState((s) => ({ ...s, loading: true, error: false }));
    api<T>(path)
      .then((result) => {
        if (current === seq.current) setState({ data: result ?? null, loading: false, error: false });
      })
      .catch(() => {
        if (current === seq.current) setState({ data: null, loading: false, error: true });
      });
  }, [path, tick]);
  const reload = useCallback(() => setTick((t) => t + 1), []);
  return { ...state, reload };
}

function Body<T>({
  report,
  light = false,
  children,
}: {
  report: ReportState<T>;
  light?: boolean;
  children: (data: T) => ReactNode;
}) {
  if (report.error)
    return (
      <div role="alert" className={`space-y-2 text-sm ${light ? "text-white" : "text-red-700"}`}>
        <p>{ar.dashboard.loadError}</p>
        <button type="button" onClick={report.reload} className="text-xs font-semibold underline">
          {ar.dashboard.retry}
        </button>
      </div>
    );
  if (!report.data)
    return report.loading ? (
      <p className={`text-sm ${light ? "text-white/80" : "text-slate-500"}`}>{ar.dashboard.loading}</p>
    ) : null;
  return <>{children(report.data)}</>;
}

function DetailsButton({ onClick }: { onClick: () => void }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="rounded-lg border border-slate-300 px-4 py-1.5 text-sm font-semibold text-brand transition hover:bg-brand-soft focus:outline-none focus-visible:ring-2 focus-visible:ring-brand/40"
    >
      {ar.dashboard.details}
    </button>
  );
}

function DashCard({
  title,
  action,
  className = "",
  children,
}: {
  title: string;
  action?: ReactNode;
  className?: string;
  children: ReactNode;
}) {
  return (
    <Card className={`flex flex-col gap-4 !p-5 ${className}`}>
      <div className="flex items-center justify-between gap-2">
        <h2 className="text-[15px] font-bold text-slate-900">{title}</h2>
        {action}
      </div>
      {children}
    </Card>
  );
}

function StatRow({ label, value, dot }: { label: string; value: number; dot?: string }) {
  return (
    <div className="flex items-center justify-between border-b border-slate-100 py-2 text-sm last:border-0">
      <span className="flex items-center gap-2 text-slate-600">
        {dot && <span className={`h-2 w-2 rounded-full ${dot}`} aria-hidden="true" />}
        {label}
      </span>
      <span className="font-bold text-slate-900 ltr-num">{formatInt(value)}</span>
    </div>
  );
}

function LegendLine({ color, dash, label }: { color: string; dash?: string; label: string }) {
  return (
    <span className="inline-flex items-center gap-1.5 text-xs text-slate-600">
      <svg width="18" height="6" aria-hidden="true">
        <line x1="0" y1="3" x2="18" y2="3" stroke={color} strokeWidth="2" strokeDasharray={dash} />
      </svg>
      {label}
    </span>
  );
}

const formatInt = (n: number): string => n.toLocaleString("en-US");

type DebtRow = { key: string; name: string; remaining: number };

const sumRemaining = (rows: Array<{ remaining: number }> | undefined): number =>
  (rows ?? []).reduce((sum, row) => sum + row.remaining, 0);

/** Repair balances only. */
const repairsTotal = (d: DebtsReport): number => sumRemaining(d.repairs);

/** The receivables total includes repair balances, so customers = total minus repairs. */
const customersTotal = (d: DebtsReport): number => Math.max(0, d.totals.receivables - repairsTotal(d));

const topRows = (rows: DebtRow[]): DebtRow[] =>
  rows
    .filter((r) => r.remaining > 0)
    .sort((a, b) => b.remaining - a.remaining)
    .slice(0, 3);

const customerDebtRows = (d: DebtsReport): DebtRow[] =>
  topRows(d.customers.items.map((c) => ({ key: `c${c.id}`, name: c.name, remaining: c.remaining })));

const repairDebtRows = (d: DebtsReport): DebtRow[] =>
  topRows((d.repairs ?? []).map((r) => ({ key: `r${r.id}`, name: r.customer_name, remaining: r.remaining })));

function DebtSection({ title, rows }: { title: string; rows: DebtRow[] }) {
  if (rows.length === 0) return null;
  return (
    <div>
      <p className="mb-1 text-xs font-semibold text-slate-500">{title}</p>
      {rows.length === 0 ? (
        <p className="text-sm text-slate-500">{ar.dashboard.noDebts}</p>
      ) : (
        rows.map((row) => (
          <div
            key={row.key}
            className="flex items-center justify-between border-b border-slate-100 py-2 text-sm last:border-0"
          >
            <span className="truncate text-slate-700">{row.name}</span>
            <Money value={row.remaining} />
          </div>
        ))
      )}
    </div>
  );
}

/** "row": search at the left of the action buttons. "header": search between the greeting and the period tabs. */
const SEARCH_PLACEMENT = "header" as "row" | "header";

type QuickActionItem = {
  action: QuickAction;
  page: PageKey;
  permissions: string[];
  label: string;
  icon: LucideIcon;
  primary?: boolean;
};

const QUICK_ACTIONS: QuickActionItem[] = [
  {
    action: "sale",
    page: "sales",
    permissions: ["page.sales", "action.sale.create"],
    label: ar.dashboard.actions.sale,
    icon: Plus,
    primary: true,
  },
  {
    action: "repair",
    page: "repairs",
    permissions: ["page.repairs", "action.repair.intake"],
    label: ar.dashboard.actions.repair,
    icon: Wrench,
  },
  {
    action: "purchase",
    page: "purchases",
    permissions: ["page.purchases", "action.purchase.create"],
    label: ar.dashboard.actions.purchase,
    icon: ShoppingCart,
  },
  {
    action: "expense",
    page: "accounts",
    permissions: ["page.accounts", "tab.accounts.expenses", "action.expense.create"],
    label: ar.dashboard.actions.expense,
    icon: Receipt,
  },
  {
    action: "closing",
    page: "accounts",
    permissions: ["page.accounts", "tab.accounts.closing", "action.closing.count"],
    label: ar.dashboard.actions.closing,
    icon: ClipboardCheck,
  },
];

function QuickActions({
  items,
  onRun,
}: {
  items: QuickActionItem[];
  onRun: (item: QuickActionItem) => void;
}) {
  if (items.length === 0) return null;
  return (
    <div role="group" aria-label={ar.dashboard.shortcutsTitle} className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-flow-col lg:auto-cols-fr lg:grid-cols-none">
      {items.map((item) => {
        const Icon = item.icon;
        return (
          <button
            key={item.action}
            type="button"
            onClick={() => onRun(item)}
            className={`flex h-24 flex-col items-center justify-center gap-2.5 rounded-2xl px-4 text-[15px] font-bold transition [&>svg]:h-6 [&>svg]:w-6 focus:outline-none focus-visible:ring-2 focus-visible:ring-brand/40 ${
              item.primary
                ? "bg-brand text-white shadow-sm hover:bg-brand-dark"
                : "border border-slate-200 bg-white text-slate-800 hover:bg-brand-soft"
            }`}
          >
            <Icon className="h-5 w-5" aria-hidden="true" />
            {item.label}
          </button>
        );
      })}
    </div>
  );
}

const PRESETS: Preset[] = ["today", "week", "month", "prevMonth"];

function PresetTabs({ value, onChange }: { value: Preset; onChange: (preset: Preset) => void }) {
  return (
    <div
      role="group"
      aria-label={ar.dashboard.periodLabel}
      className="inline-flex gap-1 rounded-xl border border-slate-200 bg-white p-1"
    >
      {PRESETS.map((preset) => (
        <button
          key={preset}
          type="button"
          aria-pressed={preset === value}
          onClick={() => onChange(preset)}
          className={`h-11 rounded-lg px-5 text-[15px] font-bold transition focus:outline-none focus-visible:ring-2 focus-visible:ring-brand/40 ${
            preset === value ? "bg-brand text-white shadow-sm" : "text-slate-600 hover:bg-surface"
          }`}
        >
          {ar.dashboard.presets[preset]}
        </button>
      ))}
    </div>
  );
}

type ReadyList = { items: RepairRow[]; total: number };

function EmptyLine({ text }: { text: string }) {
  return <p className="py-6 text-center text-sm text-slate-500">{text}</p>;
}

const TH = "py-2 pe-3 text-start text-xs font-semibold text-slate-500";
const TD = "py-3 pe-3 align-middle";

/** Devices ready for delivery, as a table. Delivery itself happens on the ticket page. */
function ReadyCard({
  report,
  onDeliver,
  onAll,
}: {
  report: ReportState<ReadyList>;
  onDeliver: (ticketId: number) => void;
  onAll: () => void;
}) {
  return (
    <DashCard title={ar.dashboard.readyTitle}>
      <Body report={report}>
        {(d) =>
          d.items.length === 0 ? (
            <EmptyLine text={ar.dashboard.readyNone} />
          ) : (
            <div>
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead>
                    <tr className="border-b border-slate-200">
                      <th className={TH}>{ar.dashboard.colDevice}</th>
                      <th className={TH}>{ar.dashboard.colCustomer}</th>
                      <th className={TH}>{ar.dashboard.colNumber}</th>
                      <th className={TH}>{ar.dashboard.readyRemaining}</th>
                      <th className={TH}>
                        <span className="sr-only">{ar.dashboard.colAction}</span>
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {d.items.map((ticket) => {
                      const remaining = remainingOnCustomer(ticket);
                      return (
                        <tr key={ticket.id} className="border-b border-slate-100 last:border-0">
                          <td className={`${TD} font-bold text-slate-900`}>{ticket.device_model}</td>
                          <td className={`${TD} text-slate-700`}>{ticket.customer_name}</td>
                          <td className={`${TD} text-slate-700`}>
                            <bdi dir="ltr">#{ticket.number}</bdi>
                          </td>
                          <td className={TD}>
                            {remaining !== null && remaining > 0 ? (
                              <span className="font-bold text-slate-900">
                                <Money value={remaining} />
                              </span>
                            ) : (
                              <span className="font-semibold text-emerald-700">{ar.dashboard.readyPaid}</span>
                            )}
                          </td>
                          <td className={`${TD} pe-0 text-end`}>
                            <button
                              type="button"
                              onClick={() => onDeliver(ticket.id)}
                              className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-brand px-3 text-sm font-bold text-white transition hover:bg-brand-dark focus:outline-none focus-visible:ring-2 focus-visible:ring-brand/40"
                            >
                              <Truck className="h-4 w-4" aria-hidden="true" />
                              {ar.dashboard.readyDeliver}
                            </button>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
              {d.total > d.items.length && (
                <button
                  type="button"
                  onClick={onAll}
                  className="mt-3 text-xs font-semibold text-brand underline-offset-2 hover:underline focus:outline-none focus-visible:ring-2 focus-visible:ring-brand/40"
                >
                  {ar.dashboard.readyAll} ({formatInt(d.total)})
                </button>
              )}
            </div>
          )
        }
      </Body>
    </DashCard>
  );
}

/** Products at or under their reorder level, as a table; the server orders them emptiest first. */
function LowStockCard({
  report,
  onOpenProduct,
  onAll,
}: {
  report: ReportState<InventoryReport>;
  onOpenProduct: ((productId: number) => void) | null;
  onAll: (() => void) | null;
}) {
  return (
    <DashCard
      title={ar.dashboard.lowTitle}
      action={
        onAll ? (
          <button
            type="button"
            onClick={onAll}
            className="rounded-lg border border-slate-300 px-4 py-1.5 text-sm font-semibold text-brand transition hover:bg-brand-soft focus:outline-none focus-visible:ring-2 focus-visible:ring-brand/40"
          >
            عرض كل النواقص
          </button>
        ) : null
      }
    >
      <Body report={report}>
        {(i) =>
          i.alerts.items.length === 0 ? (
            <EmptyLine text={ar.dashboard.lowNone} />
          ) : (
            <div>
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead>
                    <tr className="border-b border-slate-200">
                      <th className={TH}>{ar.dashboard.colProduct}</th>
                      <th className={TH}>{ar.dashboard.colStatus}</th>
                      <th className={TH}>{ar.dashboard.colQty}</th>
                      <th className={TH}>{ar.dashboard.colMin}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {i.alerts.items.map((product) => (
                      <tr key={product.product_id} className="border-b border-slate-100 last:border-0">
                        <td className={`${TD} font-bold text-slate-900`}>
                          {onOpenProduct ? (
                            <button
                              type="button"
                              onClick={() => onOpenProduct(product.product_id)}
                              className="text-start hover:text-brand hover:underline focus:outline-none focus-visible:ring-2 focus-visible:ring-brand/40"
                            >
                              {product.name}
                            </button>
                          ) : (
                            product.name
                          )}
                        </td>
                        <td className={TD}>
                          <span
                            className={`rounded-full px-2.5 py-0.5 text-xs font-bold ${
                              product.status === "out" ? "bg-red-50 text-red-700" : "bg-amber-50 text-amber-700"
                            }`}
                          >
                            {product.status === "out" ? ar.dashboard.outOfStock : ar.dashboard.lowStock}
                          </span>
                        </td>
                        <td className={`${TD} font-bold text-slate-900`}>
                          <bdi dir="ltr">{formatInt(product.current_qty)}</bdi>
                        </td>
                        <td className={`${TD} text-slate-700`}>
                          <bdi dir="ltr">{formatInt(product.min_qty)}</bdi>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              {i.alerts.total > i.alerts.items.length && (
                <p className="mt-3 text-xs text-slate-500">
                  +<bdi dir="ltr">{formatInt(i.alerts.total - i.alerts.items.length)}</bdi> {ar.dashboard.lowMore}
                </p>
              )}
            </div>
          )
        }
      </Body>
    </DashCard>
  );
}

function dailyNet(report: SalesReport, from: string, to: string) {
  return fillDaily(
    report.days.map((d) => ({ date: d.date, value: d.net_total })),
    from,
    to,
  );
}

export type DashboardOpenTarget = { type: "repair" | "product"; id: number };

export function DashboardPage({
  shopName,
  onNavigate,
  onOpen,
}: {
  shopName: string;
  onNavigate: (page: PageKey) => void;
  /** Open one item (a repair ticket or a product) on its own page. */
  onOpen?: (target: DashboardOpenTarget) => void;
}) {
  const { can } = usePermissions();
  const [preset, setPreset] = useState<Preset>("month");
  const today = cairoToday();
  const range = periodFor(preset, today);
  const prev = previousRange(range.from, range.to);

  const canSales = can("tab.reports.sales");
  const canRepairs = can("tab.reports.repairs");
  const canInventory = can("tab.reports.inventory");
  const canDebts = can("tab.reports.debts");

  const pick = (allowed: boolean, path: string) => (allowed ? path : null);
  const sales = useReport<SalesReport>(
    pick(canSales, `/reports/sales?date_from=${range.from}&date_to=${range.to}`),
  );
  const prevSales = useReport<SalesReport>(
    pick(canSales, `/reports/sales?date_from=${prev.from}&date_to=${prev.to}`),
  );
  const todaySales = useReport<SalesReport>(
    pick(canSales, `/reports/sales?date_from=${today}&date_to=${today}`),
  );
  const repairs = useReport<RepairsReport>(
    pick(canRepairs, `/reports/repairs?date_from=${range.from}&date_to=${range.to}`),
  );
  const inventory = useReport<InventoryReport>(
    pick(canInventory, "/reports/inventory?page=1&page_size=6"),
  );
  const debts = useReport<DebtsReport>(pick(canDebts, "/reports/debts?page=1&page_size=3"));
  const canReady = can("page.repairs") && can("action.repair.deliver");
  const ready = useReport<ReadyList>(
    pick(canReady, "/repairs?status=ready&page=1&page_size=6"),
  );

  const greeting = `${ar.dashboard[greetingKey(cairoHour())]}${shopName ? `، ${shopName}` : ""}`;
  const anyCard = canSales || canRepairs || canInventory || canDebts || canReady;
  const actions = QUICK_ACTIONS.filter((a) => a.permissions.every((p) => can(p)));
  const runAction = (item: QuickActionItem) => {
    requestQuickAction(item.action);
    onNavigate(item.page);
  };

  return (
    <div>
      <PageHeader
        icon={BarChart3}
        title={ar.nav.dashboard}
        action={<h2 className="text-xl font-bold text-slate-900">{greeting}</h2>}
      >
        {(SEARCH_PLACEMENT === "header" || canSales || canRepairs) && (
          <div className="grid items-center gap-3 lg:grid-cols-[minmax(0,1fr)_auto] lg:gap-6">
            {SEARCH_PLACEMENT === "header" ? (
              <div className="relative mx-auto w-full lg:max-w-3xl">
                <InlineSearch panelClass="left-1/2 w-[40rem] max-w-[calc(100vw-20rem)] -translate-x-1/2" />
              </div>
            ) : (
              <div />
            )}
            {(canSales || canRepairs) && (
              <div className="lg:justify-self-end">
                <PresetTabs value={preset} onChange={setPreset} />
              </div>
            )}
          </div>
        )}
      </PageHeader>
      <div className="mt-6 space-y-5">
        {SEARCH_PLACEMENT === "row" ? (
          <div className="flex flex-wrap items-center justify-between gap-3">
            <QuickActions items={actions} onRun={runAction} />
            <div className="relative z-40 mr-auto w-full sm:w-80">
              <InlineSearch panelClass="left-0 w-[28rem] max-w-[calc(100vw-20rem)]" />
            </div>
          </div>
        ) : (
          <>
            <QuickActions items={actions} onRun={runAction} />
          </>
        )}

        {!anyCard ? (
          actions.length === 0 ? (
            <Card>
              <p className="text-slate-500">{ar.dashboard.noAccess}</p>
            </Card>
          ) : null
        ) : (
          <>
            {(canSales || canRepairs) && (
            <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
              {canSales && (
                <DashCard title={ar.dashboard.compareTitle}>
                  <Body report={sales}>
                    {(cur) => {
                      const curDaily = dailyNet(cur, range.from, range.to);
                      const prevDaily = prevSales.data ? dailyNet(prevSales.data, prev.from, prev.to) : null;
                      const series: MiniSeries[] = [
                        {
                          id: "current",
                          label: ar.dashboard.thisPeriod,
                          values: curDaily.map((d) => d.value),
                          color: CHART_PALETTE.primary,
                        },
                        ...(prevDaily
                          ? [
                              {
                                id: "previous",
                                label: ar.dashboard.previousPeriod,
                                values: prevDaily.map((d) => d.value),
                                color: CHART_PALETTE.tertiary,
                                dash: "5 4",
                              },
                            ]
                          : []),
                      ];
                      return (
                        <>
                          <div className="flex flex-wrap gap-x-4 gap-y-1">
                            {series.map((s) => (
                              <LegendLine key={s.id} color={s.color} dash={s.dash} label={s.label} />
                            ))}
                          </div>
                          <MiniLineChart
                            series={series}
                            labels={curDaily.map((d) => dayLabel(d.date))}
                            ariaLabel={ar.dashboard.compareAria}
                            emptyText={ar.dashboard.notEnough}
                          />
                        </>
                      );
                    }}
                  </Body>
                </DashCard>
              )}

              {canSales && (
                <div className="flex flex-col justify-between gap-6 rounded-[20px] border border-brand bg-gradient-to-bl from-brand to-brand-dark p-5 text-white shadow-[0_10px_24px_rgba(47,85,212,.22)]">
                  <div className="flex items-center justify-between gap-2">
                    <h2 className="text-[15px] font-bold">{ar.dashboard.todaySales}</h2>
                    <span className="rounded-full bg-white/15 px-3 py-1 text-xs font-semibold">
                      {ar.dashboard.presets.today}
                    </span>
                  </div>
                  <Body report={todaySales} light>
                    {(d) => (
                      <div className="space-y-1">
                        <p className="text-3xl font-bold ltr-num">
                          <Money compact value={d.summary.net_total} tone="inherit" />
                        </p>
                        <p className="text-sm text-white/85">
                          {formatCompactNumber(d.summary.invoice_count)} {ar.dashboard.invoices}
                        </p>
                        <p className="text-xs text-white/75">
                          {ar.dashboard.returns}: <Money compact value={d.summary.returns_total} tone="inherit" />
                        </p>
                      </div>
                    )}
                  </Body>
                </div>
              )}

              {canSales && (
                <DashCard title={ar.dashboard.trendTitle}>
                  <Body report={sales}>
                    {(cur) => {
                      const base = prevSales.data;
                      const pct = base ? changePercent(cur.summary.net_total, base.summary.net_total) : null;
                      const up = pct !== null && pct > 0;
                      const down = pct !== null && pct < 0;
                      const Icon = up ? TrendingUp : down ? TrendingDown : Minus;
                      return (
                        <>
                          <div
                            className={`flex items-center gap-2 ${
                              up ? "text-emerald-700" : down ? "text-red-700" : "text-slate-500"
                            }`}
                          >
                            <Icon className="h-5 w-5" aria-hidden="true" />
                            <span className="text-3xl font-bold ltr-num">
                              <bdi dir="ltr">{pct === null ? "—" : `${pct > 0 ? "+" : ""}${pct}%`}</bdi>
                            </span>
                          </div>
                          <p className="text-xs text-slate-500">
                            {pct === null
                              ? prevSales.loading
                                ? ar.dashboard.loading
                                : ar.dashboard.noBaseline
                              : ar.dashboard.trendVs}
                          </p>
                          <Sparkline
                            values={dailyNet(cur, range.from, range.to).map((d) => d.value)}
                            ariaLabel={ar.dashboard.trendTitle}
                          />
                          <div className="space-y-1 text-sm">
                            <div className="flex justify-between">
                              <span className="text-slate-500">{ar.dashboard.thisPeriod}</span>
                              <Money compact value={cur.summary.net_total} />
                            </div>
                            <div className="flex justify-between">
                              <span className="text-slate-500">{ar.dashboard.previousPeriod}</span>
                              {base ? <Money compact value={base.summary.net_total} /> : <span>—</span>}
                            </div>
                          </div>
                        </>
                      );
                    }}
                  </Body>
                </DashCard>
              )}

              {canRepairs && (
                <DashCard
                  title={ar.dashboard.repairsTitle}
                  action={can("page.repairs") ? <DetailsButton onClick={() => onNavigate("repairs")} /> : null}
                >
                  <Body report={repairs}>
                    {(r) =>
                      r.open_now.total === 0 ? (
                        <p className="text-sm text-slate-500">{ar.dashboard.repairsNone}</p>
                      ) : (
                        <div className="space-y-4">
                          <ProgressRow
                            label={ar.dashboard.repairsReceived}
                            value={r.open_now.received}
                            total={r.open_now.total}
                          />
                          <ProgressRow
                            label={ar.dashboard.repairsInProgress}
                            value={r.open_now.in_progress}
                            total={r.open_now.total}
                          />
                          <ProgressRow
                            label={ar.dashboard.repairsReady}
                            value={r.open_now.ready}
                            total={r.open_now.total}
                          />
                          <p className="text-xs text-slate-500">
                            {ar.dashboard.repairsOpen}: <bdi dir="ltr">{formatCompactNumber(r.open_now.total)}</bdi>
                          </p>
                        </div>
                      )
                    }
                  </Body>
                </DashCard>
              )}
            </div>
            )}

            {(canInventory || canSales || canDebts) && (
            <div className="grid gap-4 lg:grid-cols-[1fr_1.7fr_1fr]">
              {canInventory && (
                <DashCard
                  title={ar.dashboard.inventoryTitle}
                  action={can("page.inventory") ? <DetailsButton onClick={() => onNavigate("inventory")} /> : null}
                >
                  <Body report={inventory}>
                    {(i) => (
                      <div>
                        <StatRow label={ar.dashboard.activeProducts} value={i.summary.active_products} />
                        <StatRow
                          label={ar.dashboard.lowStock}
                          value={i.summary.low_stock_products}
                          dot="bg-amber-500"
                        />
                        <StatRow
                          label={ar.dashboard.outOfStock}
                          value={i.summary.out_of_stock_products}
                          dot="bg-red-600"
                        />
                        <StatRow label={ar.dashboard.availablePhones} value={i.summary.available_phones} />
                      </div>
                    )}
                  </Body>
                </DashCard>
              )}

              {canSales && (
                <DashCard title={ar.dashboard.barsTitle}>
                  <Body report={sales}>
                    {(cur) => {
                      const daily = fillDaily(
                        cur.days.map((d) => ({ date: d.date, value: d.sales_total })),
                        range.from,
                        range.to,
                      );
                      return (
                        <>
                          <p className="text-xs text-slate-500">
                            {ar.dashboard.barsTotal}: <Money compact value={cur.summary.sales_total} />
                          </p>
                          <HighlightBarChart
                            bars={daily.map((d) => ({
                              label: String(Number(d.date.slice(8, 10))),
                              title: d.date,
                              value: d.value,
                            }))}
                            formatValue={(v) => formatAmount(Math.round(v))}
                            averageLabel={ar.dashboard.barsAverage}
                            ariaLabel={ar.dashboard.barsAria}
                            emptyText={ar.dashboard.notEnough}
                          />
                        </>
                      );
                    }}
                  </Body>
                </DashCard>
              )}

              {canDebts && (
                <DashCard
                  title={ar.dashboard.debtsTitle}
                  action={can("page.accounts") ? <DetailsButton onClick={() => onNavigate("accounts")} /> : null}
                >
                  <Body report={debts}>
                    {(d) => (
                      <div className="space-y-4">
                        <div className="space-y-2 text-sm">
                          <div className="flex justify-between">
                            <span className="text-slate-600">{ar.dashboard.customerDebts}</span>
                            <Money compact value={customersTotal(d)} tone="in" />
                          </div>
                          <div className="flex justify-between">
                            <span className="text-slate-600">{ar.dashboard.repairDebts}</span>
                            <Money compact value={repairsTotal(d)} tone="in" />
                          </div>
                          {d.suppliers_visible && d.totals.payables !== null && (
                            <div className="flex justify-between">
                              <span className="text-slate-600">{ar.dashboard.payables}</span>
                              <Money compact value={d.totals.payables} tone="out" />
                            </div>
                          )}
                        </div>
                        <DebtSection title={ar.dashboard.customerDebtsTop} rows={customerDebtRows(d)} />
                        <DebtSection title={ar.dashboard.repairDebtsTop} rows={repairDebtRows(d)} />
                        {customerDebtRows(d).length + repairDebtRows(d).length === 0 && (
                          <p className="text-sm text-slate-500">{ar.dashboard.noDebts}</p>
                        )}
                      </div>
                    )}
                  </Body>
                </DashCard>
              )}
            </div>
            )}

            {(canReady || canInventory) && (
              <div className={`grid items-stretch gap-4 ${canReady && canInventory ? "lg:grid-cols-2" : ""}`}>
                {canReady && (
                  <ReadyCard
                    report={ready}
                    onDeliver={(id) => (onOpen ? onOpen({ type: "repair", id }) : onNavigate("repairs"))}
                    onAll={() => onNavigate("repairs")}
                  />
                )}
                {canInventory && (
                  <LowStockCard
                    report={inventory}
                    onOpenProduct={
                      can("page.inventory") && onOpen ? (id) => onOpen({ type: "product", id }) : null
                    }
                    onAll={
                      can("view.shortages")
                        ? () => {
                            localStorage.setItem("inventory.tab", "shortages");
                            onNavigate("inventory");
                          }
                        : null
                    }
                  />
                )}
              </div>
            )}
          </>
        )}
      </div>
    </div>
  );
}
