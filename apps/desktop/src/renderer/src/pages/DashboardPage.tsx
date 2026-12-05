import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { BarChart3, Minus, TrendingDown, TrendingUp } from "lucide-react";
import { api } from "../lib/api";
import { ar } from "../lib/ar";
import { PageHeader } from "../components/PageHeader";
import { Button, Card, CHART_PALETTE, Money, formatAmount, formatCount } from "../components/ui";
import type { PageKey } from "../components/Shell";
import { usePermissions } from "../lib/usePermissions";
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
};
type DebtsReport = {
  customers: { items: Array<{ id: number; name: string; remaining: number }> };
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
      className="rounded-full border border-slate-200 px-3 py-1 text-xs font-semibold text-brand transition hover:bg-brand-soft focus:outline-none focus-visible:ring-2 focus-visible:ring-brand/40"
    >
      {ar.dashboard.details}
    </button>
  );
}

function DashCard({
  title,
  action,
  children,
}: {
  title: string;
  action?: ReactNode;
  children: ReactNode;
}) {
  return (
    <Card className="flex flex-col gap-4 !p-5">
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
      <span className="font-bold text-slate-900 ltr-num">{formatCount(value)}</span>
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
          className={`h-9 rounded-lg px-4 text-sm font-bold transition focus:outline-none focus-visible:ring-2 focus-visible:ring-brand/40 ${
            preset === value ? "bg-brand text-white shadow-sm" : "text-slate-600 hover:bg-surface"
          }`}
        >
          {ar.dashboard.presets[preset]}
        </button>
      ))}
    </div>
  );
}

function dailyNet(report: SalesReport, from: string, to: string) {
  return fillDaily(
    report.days.map((d) => ({ date: d.date, value: d.net_total })),
    from,
    to,
  );
}

export function DashboardPage({
  shopName,
  onNavigate,
}: {
  shopName: string;
  onNavigate: (page: PageKey) => void;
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
    pick(canInventory, "/reports/inventory?page=1&page_size=1"),
  );
  const debts = useReport<DebtsReport>(pick(canDebts, "/reports/debts?page=1&page_size=3"));

  const greeting = `${ar.dashboard[greetingKey(cairoHour())]}${shopName ? `، ${shopName}` : ""}`;
  const anyCard = canSales || canRepairs || canInventory || canDebts;

  return (
    <div>
      <PageHeader
        icon={BarChart3}
        title={ar.nav.dashboard}
        action={
          can("page.sales") ? (
            <Button variant="primary" onClick={() => onNavigate("sales")}>
              {ar.dashboard.openSales}
            </Button>
          ) : undefined
        }
      />
      <div className="mt-6 space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 className="text-2xl font-bold text-slate-900">{greeting}</h2>
          {anyCard && <PresetTabs value={preset} onChange={setPreset} />}
        </div>

        {!anyCard ? (
          <Card>
            <p className="text-slate-500">{ar.dashboard.noAccess}</p>
          </Card>
        ) : (
          <>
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
                          <Money value={d.summary.net_total} tone="inherit" />
                        </p>
                        <p className="text-sm text-white/85">
                          {formatCount(d.summary.invoice_count)} {ar.dashboard.invoices}
                        </p>
                        <p className="text-xs text-white/75">
                          {ar.dashboard.returns}: <Money value={d.summary.returns_total} tone="inherit" />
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
                              <Money value={cur.summary.net_total} />
                            </div>
                            <div className="flex justify-between">
                              <span className="text-slate-500">{ar.dashboard.previousPeriod}</span>
                              {base ? <Money value={base.summary.net_total} /> : <span>—</span>}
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
                            {ar.dashboard.repairsOpen}: <bdi dir="ltr">{formatCount(r.open_now.total)}</bdi>
                          </p>
                        </div>
                      )
                    }
                  </Body>
                </DashCard>
              )}
            </div>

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
                            {ar.dashboard.barsTotal}: <Money value={cur.summary.sales_total} />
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
                            <span className="text-slate-600">{ar.dashboard.receivables}</span>
                            <Money value={d.totals.receivables} tone="in" />
                          </div>
                          {d.suppliers_visible && d.totals.payables !== null && (
                            <div className="flex justify-between">
                              <span className="text-slate-600">{ar.dashboard.payables}</span>
                              <Money value={d.totals.payables} tone="out" />
                            </div>
                          )}
                        </div>
                        <div>
                          <p className="mb-1 text-xs font-semibold text-slate-500">{ar.dashboard.topDebtors}</p>
                          {d.customers.items.length === 0 ? (
                            <p className="text-sm text-slate-500">{ar.dashboard.noDebts}</p>
                          ) : (
                            d.customers.items.slice(0, 3).map((c) => (
                              <div
                                key={c.id}
                                className="flex items-center justify-between border-b border-slate-100 py-2 text-sm last:border-0"
                              >
                                <span className="truncate text-slate-700">{c.name}</span>
                                <Money value={c.remaining} />
                              </div>
                            ))
                          )}
                        </div>
                      </div>
                    )}
                  </Body>
                </DashCard>
              )}
            </div>
          </>
        )}
      </div>
    </div>
  );
}
