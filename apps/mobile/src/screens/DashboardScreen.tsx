import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { RefreshControl, StyleSheet, View } from "react-native";
import { formatCompactEGP, formatEGP } from "@cashier/shared";
import { formatMoneyDisplay } from "../lib/compactMoney";
import { api, type RepairsReport, type SalesReport } from "../lib/api";
import type { RepairPage, RepairRow } from "../repairs/logic";
import { remainingOnCustomer } from "../repairs/logic";
import { useAuth } from "../state/AuthProvider";
import { usePermissions } from "../state/PermissionsProvider";
import { useNavigation } from "../navigation/NavigationProvider";
import { BarcodeScannerModal, useBarcodeScanner } from "../components/BarcodeScanner";
import { normalizeCode, looksLikeCode } from "../sales/scanMatch";
import {
  AppText,
  Button,
  Card,
  EmptyState,
  ErrorBanner,
  SegmentedControl,
  LoadingState,
  Screen,
  SearchBar,
  SectionHeader,
  StatusChip,
} from "../components/ui";
import { colors, layout, radii, spacing, typeScale } from "../theme";
import { GlobalSearchResults } from "./GlobalSearchResults";
import { useGlobalSearch } from "./useGlobalSearch";
import { searchResultNavigationTarget } from "./dashboardLogic";
import { requestOpenProduct, requestOpenShortages } from "../inventory/intent";
import { requestOpenPurchase } from "../purchases/intent";
import { requestOpenRepair } from "../repairs/intent";
import { requestOpenSale } from "../sales/intent";
import {
  averageDaily,
  buildDailySalesBars,
  compactPiastersLabel,
  cairoToday,
  changePercent,
  comparisonLabel,
  periodFor,
  previousRange,
  type DashboardPreset,
  type DateRange,
} from "./dashboardLogic";

type LoadState<T> =
  | { status: "idle" }
  | { status: "loading" }
  | { status: "ready"; data: T }
  | { status: "error"; message: string };

const PRESETS: Array<{ key: DashboardPreset; label: string }> = [
  { key: "today", label: "اليوم" },
  { key: "week", label: "الأسبوع" },
  { key: "month", label: "الشهر" },
  { key: "prevMonth", label: "الشهر السابق" },
];

function formatCount(n: number): string {
  return String(n);
}

function pctLabel(pct: number | null): string {
  if (pct === null) return "—";
  const sign = pct > 0 ? "+" : "";
  return `${sign}${pct}%`;
}

function pctColor(pct: number | null): string {
  if (pct === null || pct === 0) return colors.muted;
  return pct > 0 ? colors.green : colors.red;
}

function CardError({ message, onRetry }: { message: string; onRetry: () => void }) {
  return (
    <View style={styles.gapSm}>
      <ErrorBanner message={message} />
      <Button label="إعادة المحاولة" onPress={onRetry} tone="secondary" />
    </View>
  );
}

export function DashboardScreen() {
  const { handleError } = useAuth();
  const { can } = usePermissions();
  const { navigate } = useNavigation();

  const [preset, setPreset] = useState<DashboardPreset>("month");
  const [refreshing, setRefreshing] = useState(false);
  const today = cairoToday();
  const range = useMemo(() => periodFor(preset, today), [preset, today]);
  const prev = useMemo(() => previousRange(range.from, range.to), [range]);

  const canSalesReport = can("tab.reports.sales");
  const canRepairsReport = can("tab.reports.repairs");
  const canReadyRepairs = can("page.repairs") && can("action.repair.deliver");
  const canViewShortages = can("view.shortages");

  const [sales, setSales] = useState<LoadState<SalesReport>>({ status: "idle" });
  const [prevSales, setPrevSales] = useState<LoadState<SalesReport>>({ status: "idle" });
  const [repairs, setRepairs] = useState<LoadState<RepairsReport>>({ status: "idle" });
  const [ready, setReady] = useState<LoadState<RepairPage>>({ status: "idle" });

  const [shortages, setShortages] = useState<LoadState<{ out_count: number; low_count: number }>>({ status: "idle" });
  const shortagesSeq = useRef(0);

  const salesSeq = useRef(0);
  const repairsSeq = useRef(0);
  const readySeq = useRef(0);

  const search = useGlobalSearch();
  const { open: scanOpen, setOpen: setScanOpen, permission, openScanner } = useBarcodeScanner();
  const pendingScanCode = useRef<string | null>(null);

  const loadSales = useCallback(
    async (r: DateRange) => {
      const token = ++salesSeq.current;
      setSales({ status: "loading" });
      setPrevSales({ status: "loading" });
      const p = previousRange(r.from, r.to);
      const [curRes, prevRes] = await Promise.allSettled([
        api.getSalesReport(r.from, r.to),
        api.getSalesReport(p.from, p.to),
      ]);
      if (token !== salesSeq.current) return;
      if (curRes.status === "fulfilled") {
        setSales({ status: "ready", data: curRes.value });
      } else {
        const view = await handleError(curRes.reason);
        if (token !== salesSeq.current) return;
        if (view.action !== "pairing" && view.action !== "reenterKey" && view.action !== "clearSession") {
          setSales({ status: "error", message: view.message });
        } else {
          setSales({ status: "idle" });
        }
      }
      if (prevRes.status === "fulfilled") {
        setPrevSales({ status: "ready", data: prevRes.value });
      } else {
        // comparison failure must not break the current-period card
        setPrevSales({ status: "error", message: "" });
      }
    },
    [handleError],
  );

  const loadRepairs = useCallback(
    async (r: DateRange) => {
      const token = ++repairsSeq.current;
      setRepairs({ status: "loading" });
      try {
        const data = await api.getRepairsReport(r.from, r.to);
        if (token !== repairsSeq.current) return;
        setRepairs({ status: "ready", data });
      } catch (e) {
        const view = await handleError(e);
        if (token !== repairsSeq.current) return;
        if (view.action !== "pairing" && view.action !== "reenterKey" && view.action !== "clearSession") {
          setRepairs({ status: "error", message: view.message });
        } else {
          setRepairs({ status: "idle" });
        }
      }
    },
    [handleError],
  );

  const loadReady = useCallback(async () => {
    const token = ++readySeq.current;
    setReady({ status: "loading" });
    try {
      const data = await api.listReadyRepairs(5);
      if (token !== readySeq.current) return;
      setReady({ status: "ready", data });
    } catch (e) {
      const view = await handleError(e);
      if (token !== readySeq.current) return;
      if (view.action !== "pairing" && view.action !== "reenterKey" && view.action !== "clearSession") {
        setReady({ status: "error", message: view.message });
      } else {
        setReady({ status: "idle" });
      }
    }
  }, [handleError]);

  const loadShortages = useCallback(async () => {
    const token = ++shortagesSeq.current;
    setShortages({ status: "loading" });
    try {
      const data = await api.listShortages({ page: 1, page_size: 1, status: "all" });
      if (token !== shortagesSeq.current) return;
      setShortages({ status: "ready", data: { out_count: data.out_count ?? 0, low_count: data.low_count ?? 0 } });
    } catch (e) {
      const view = await handleError(e);
      if (token !== shortagesSeq.current) return;
      if (view.action !== "pairing" && view.action !== "reenterKey" && view.action !== "clearSession") {
        setShortages({ status: "error", message: view.message });
      } else {
        setShortages({ status: "idle" });
      }
    }
  }, [handleError]);

  useEffect(() => {
    if (canSalesReport) void loadSales(range);
    else {
      salesSeq.current += 1;
      setSales({ status: "idle" });
      setPrevSales({ status: "idle" });
    }
  }, [canSalesReport, range, loadSales]);

  useEffect(() => {
    if (canRepairsReport) void loadRepairs(range);
    else {
      repairsSeq.current += 1;
      setRepairs({ status: "idle" });
    }
  }, [canRepairsReport, range, loadRepairs]);

  useEffect(() => {
    if (canReadyRepairs) void loadReady();
    else {
      readySeq.current += 1;
      setReady({ status: "idle" });
    }
  }, [canReadyRepairs, loadReady]);

  useEffect(() => {
    if (canViewShortages) void loadShortages();
    else {
      shortagesSeq.current += 1;
      setShortages({ status: "idle" });
    }
  }, [canViewShortages, loadShortages]);

  const onRefresh = useCallback(async () => {
    setRefreshing(true);
    const jobs: Promise<void>[] = [];
    if (canSalesReport) jobs.push(loadSales(range));
    if (canRepairsReport) jobs.push(loadRepairs(range));
    if (canReadyRepairs) jobs.push(loadReady());
    if (canViewShortages) jobs.push(loadShortages());
    await Promise.allSettled(jobs);
    setRefreshing(false);
  }, [canSalesReport, canRepairsReport, canReadyRepairs, canViewShortages, loadSales, loadRepairs, loadReady, loadShortages, range]);

  const hasAnyCard = canSalesReport || canRepairsReport || canReadyRepairs || canViewShortages || search.hasQuery;

  const readyItems: RepairRow[] = ready.status === "ready" ? ready.data.items.slice(0, 5) : [];
  const readyTotal = ready.status === "ready" ? ready.data.total : 0;
  const pct =
    sales.status === "ready" && prevSales.status === "ready"
      ? changePercent(sales.data.summary.net_total, prevSales.data.summary.net_total)
      : null;

  const onSearchSelect = useCallback(
    (item: { type: string; id: number; route: string }) => {
      const target = searchResultNavigationTarget(item);
      if (!target) return;
      if (target.kind === "sale") requestOpenSale(target.id);
      else if (target.kind === "repair") requestOpenRepair(target.id);
      else if (target.kind === "purchase") requestOpenPurchase(target.id);
      else if (target.kind === "product") requestOpenProduct(target.id);
      navigate(target.route);
    },
    [navigate],
  );

  useEffect(() => {
    const code = pendingScanCode.current;
    if (!code || search.loading || search.error) return;
    if (normalizeCode(search.query) !== code) return;
    const exact = search.items.find(
      (item) => item.exact && (item.type === "product" || item.type === "phone"),
    );
    if (exact) {
      pendingScanCode.current = null;
      const target = searchResultNavigationTarget(exact);
      if (target) {
        if (target.kind === "sale") requestOpenSale(target.id);
        else if (target.kind === "repair") requestOpenRepair(target.id);
        else if (target.kind === "purchase") requestOpenPurchase(target.id);
        else if (target.kind === "product") requestOpenProduct(target.id);
        navigate(target.route);
      }
      // phone (or any unsupported) => keep results visible (no details screen by id)
    } else if (!search.loading) {
      // keep results visible; no auto-open when no exact product/phone match
      pendingScanCode.current = null;
    }
  }, [search.items, search.loading, search.error, search.query, navigate]);

  const onScan = useCallback(
    (raw: string) => {
      const code = normalizeCode(raw);
      if (!code) return;
      pendingScanCode.current = looksLikeCode(code) ? code : null;
      search.setQuery(code);
      setScanOpen(false);
    },
    [search, setScanOpen],
  );

  const chart = useMemo(() => {
    if (sales.status !== "ready") return null;
    return buildDailySalesBars(
      sales.data.days.map((d) => ({ date: d.date, value: d.sales_total })),
      range.from,
      range.to,
    );
  }, [sales, range]);

  return (
    <Screen
      refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => void onRefresh()} />}
      contentStyle={styles.content}
    >
      <View style={styles.periodBlock}>
        <SegmentedControl
          items={PRESETS}
          selected={preset}
          onSelect={(key) => setPreset(key as DashboardPreset)}
        />
        <AppText style={styles.compareLabel}>{comparisonLabel(prev)}</AppText>
      </View>

      <View style={styles.searchBlock}>
        <SearchBar
          value={search.query}
          onChangeText={search.setQuery}
          placeholder="ابحث بالاسم أو الباركود أو رقم الهاتف أو الفاتورة"
          onScanPress={() => void openScanner()}
        />
        {search.hasQuery ? (
          <GlobalSearchResults
            loading={search.loading}
            error={search.error}
            hasQuery={search.hasQuery}
            items={search.items}
            groups={search.groups}
            onSelect={onSearchSelect}
            isOpenable={(item) => searchResultNavigationTarget(item) !== null}
          />
        ) : null}
      </View>

      {canViewShortages ? (
        <Card style={styles.card}>
          <SectionHeader
            title="النواقص"
            actionLabel="عرض النواقص"
            onAction={() => {
              requestOpenShortages();
              navigate("inventory");
            }}
          />
          {shortages.status === "loading" ? <LoadingState variant="summary" /> : null}
          {shortages.status === "error" ? <CardError message={shortages.message} onRetry={() => void loadShortages()} /> : null}
          {shortages.status === "ready" ? (
            <View style={styles.shortageRow}>
              <View style={styles.shortageMetric}>
                <AppText style={[styles.shortageValue, { color: colors.red }]}>{formatCount(shortages.data.out_count)}</AppText>
                <AppText style={styles.shortageLabel}>منتهي</AppText>
              </View>
              <View style={styles.metricDivider} />
              <View style={styles.shortageMetric}>
                <AppText style={[styles.shortageValue, { color: colors.amber }]}>{formatCount(shortages.data.low_count)}</AppText>
                <AppText style={styles.shortageLabel}>قارب يخلص</AppText>
              </View>
            </View>
          ) : null}
        </Card>
      ) : null}

      {canSalesReport ? (
        <Card style={styles.card}>
          <SectionHeader title="مبيعات الفترة" />
          {sales.status === "loading" ? <LoadingState variant="summary" /> : null}
          {sales.status === "error" ? (
            <CardError message={sales.message} onRetry={() => void loadSales(range)} />
          ) : null}
          {sales.status === "ready" ? (
            <View style={styles.gapMd}>
              <View style={styles.heroBlock}>
                <AppText style={styles.heroLabel}>صافي المبيعات</AppText>
                <AppText style={styles.heroValue}>{formatCompactEGP(sales.data.summary.net_total)}</AppText>
              </View>
              <View style={styles.metricsRow}>
                <View style={styles.metric}>
                  <AppText style={styles.metricLabel}>عدد الفواتير</AppText>
                  <AppText style={styles.metricValue}>{formatCount(sales.data.summary.invoice_count)}</AppText>
                </View>
                <View style={styles.metric}>
                  <AppText style={styles.metricLabel}>المرتجعات</AppText>
                  <AppText style={styles.metricValue}>{formatCompactEGP(sales.data.summary.returns_total)}</AppText>
                </View>
              </View>
              <View style={styles.changeRow}>
                <AppText style={styles.changeLabel}>التغيير عن الفترة السابقة</AppText>
                <View style={styles.changeValueWrap}>
                  {prevSales.status === "loading" ? (
                    <AppText style={styles.changeMuted}>جارٍ الحساب...</AppText>
                  ) : (
                    <AppText style={[styles.changeValue, { color: pctColor(pct) }]}>{pctLabel(pct)}</AppText>
                  )}
                </View>
              </View>
            </View>
          ) : null}
        </Card>
      ) : null}

      {canSalesReport ? (
        <Card style={styles.card}>
          <SectionHeader title="المبيعات اليومية" />
          {sales.status === "loading" ? <LoadingState variant="summary" /> : null}
          {sales.status === "error" ? (
            <CardError message={sales.message} onRetry={() => void loadSales(range)} />
          ) : null}
          {sales.status === "ready" && chart ? (
            <View style={styles.gapMd}>
              <View style={styles.chartSummaryRow}>
                <AppText style={styles.chartSummaryText}>
                  إجمالي الفترة: {formatCompactEGP(sales.data.summary.sales_total)}
                </AppText>
                <AppText style={styles.chartSummaryText}>
                  متوسط اليوم: {formatCompactEGP(averageDaily(sales.data.summary.sales_total, range.from, range.to))}
                </AppText>
              </View>
              {chart.allZero ? (
                <EmptyState message="لا توجد مبيعات في هذه الفترة." />
              ) : (
                <DailySalesChart bars={chart.bars} ticks={chart.ticks} top={chart.top} average={chart.average} />
              )}
            </View>
          ) : null}
        </Card>
      ) : null}

      {canRepairsReport ? (
        <Card style={styles.card}>
          <SectionHeader title="الصيانة الآن" actionLabel="فتح الصيانة" onAction={() => navigate("repairs")} />
          {repairs.status === "loading" ? <LoadingState variant="summary" /> : null}
          {repairs.status === "error" ? (
            <CardError message={repairs.message} onRetry={() => void loadRepairs(range)} />
          ) : null}
          {repairs.status === "ready" ? (
            <View style={styles.gapSm}>
              <RepairStatRow label="مستلمة" value={repairs.data.open_now.received} tone="received" />
              <RepairStatRow label="قيد العمل" value={repairs.data.open_now.in_progress} tone="working" />
              <RepairStatRow label="جاهزة" value={repairs.data.open_now.ready} tone="available" />
              <AppText style={styles.mutedLine}>
                إجمالي المفتوحة: {formatCount(repairs.data.open_now.total)}
              </AppText>
            </View>
          ) : null}
        </Card>
      ) : null}

      {canReadyRepairs ? (
        <Card style={styles.card}>
          <SectionHeader
            title="أجهزة جاهزة للتسليم"
            actionLabel={readyTotal > 5 ? "عرض الكل" : undefined}
            onAction={readyTotal > 5 ? () => navigate("repairs") : undefined}
          />
          {ready.status === "loading" ? <LoadingState variant="list" /> : null}
          {ready.status === "error" ? (
            <CardError message={ready.message} onRetry={() => void loadReady()} />
          ) : null}
          {ready.status === "ready" && readyItems.length === 0 ? (
            <EmptyState message="لا توجد أجهزة جاهزة للتسليم الآن." />
          ) : null}
          {ready.status === "ready" && readyItems.length > 0 ? (
            <View style={styles.gapSm}>
              {readyItems.map((ticket) => (
                <ReadyRow key={ticket.id} ticket={ticket} />
              ))}
              {readyTotal > readyItems.length ? (
                <Button
                  label={`عرض الكل (${formatCount(readyTotal)})`}
                  onPress={() => navigate("repairs")}
                  tone="secondary"
                />
              ) : null}
            </View>
          ) : null}
        </Card>
      ) : null}

      {!hasAnyCard ? <EmptyState message="لا توجد بيانات متاحة لك على الرئيسية حالياً." /> : null}

      <BarcodeScannerModal
        visible={scanOpen}
        permissionGranted={!!permission?.granted}
        onClose={() => setScanOpen(false)}
        onScan={onScan}
        hint="وجّه الكاميرا نحو الباركود أو IMEI"
      />
    </Screen>
  );
}

function DailySalesChart({
  bars,
  ticks,
  top,
  average,
}: {
  bars: Array<{ key: string; label: string; value: number; heightPct: number }>;
  ticks: number[];
  top: number;
  average: number;
}) {
  const max = bars.reduce((m, b) => Math.max(m, b.value), 0);
  const avgPct = top > 0 ? (average / top) * 100 : 0;
  return (
    <View style={styles.chartWrap} accessibilityLabel="رسم المبيعات اليومية">
      <View style={styles.chartArea}>
        <View style={styles.chartGrid}>
          {[...ticks].reverse().map((tick) => (
            <View key={tick} style={styles.chartGridRow}>
              <AppText style={styles.chartGridLabel} numberOfLines={1}>
                {compactPiastersLabel(tick)}
              </AppText>
              <View style={styles.chartGridLine} />
            </View>
          ))}
        </View>
        <View style={styles.chartBarsLayer}>
          <View style={styles.chartBars}>
            {bars.map((bar) => {
              const isPeak = max > 0 && bar.value === max;
              return (
                <View key={bar.key} style={styles.chartBarCol}>
                  <View style={styles.chartBarTrack}>
                    <View
                      style={[
                        styles.chartBarFill,
                        isPeak ? styles.chartBarFillPeak : null,
                        { height: `${Math.max(bar.heightPct, bar.value > 0 ? 4 : 0)}%` as `${number}%` },
                        bar.value === 0 ? styles.chartBarFillZero : null,
                      ]}
                    />
                  </View>
                </View>
              );
            })}
          </View>
          {top > 0 ? (
            <View pointerEvents="none" style={[styles.chartAvgLine, { bottom: `${avgPct}%` as `${number}%` }]}>
              <View style={styles.chartAvgDash} />
            </View>
          ) : null}
        </View>
      </View>
      {top > 0 ? (
        <AppText style={styles.chartAvgLabel}>متوسط اليوم {formatMoneyDisplay(Number.isFinite(average) ? Math.round(average) : 0, true)}</AppText>
      ) : null}
      <View style={styles.chartXAxis}>
        {bars.map((bar) => (
          <View key={bar.key} style={styles.chartBarCol}>
            <AppText style={styles.chartBarLabel} numberOfLines={1}>{bar.label}</AppText>
          </View>
        ))}
      </View>
    </View>
  );
}

function RepairStatRow({
  label,
  value,
  tone,
}: {
  label: string;
  value: number;
  tone: "received" | "working" | "available";
}) {
  return (
    <View style={styles.repairRow}>
      <View style={styles.repairRowRight}>
        <StatusChip tone={tone} label={label} />
      </View>
      <AppText style={styles.repairValue}>{formatCount(value)}</AppText>
    </View>
  );
}

function ReadyRow({ ticket }: { ticket: RepairRow }) {
  const remaining = remainingOnCustomer(ticket);
  const paid = remaining === null || remaining <= 0;
  return (
    <View style={styles.readyRow}>
      <View style={styles.readyMain}>
        <AppText style={styles.readyDevice} numberOfLines={1}>
          {ticket.device_model}
        </AppText>
        <AppText style={styles.readyMeta} numberOfLines={1}>
          {ticket.customer_name} · #{formatCount(ticket.number)}
        </AppText>
      </View>
      <View style={styles.readySide}>
        {paid ? (
          <StatusChip tone="available" label="مدفوع" />
        ) : (
          <AppText style={styles.readyAmount}>{formatEGP(remaining ?? 0)}</AppText>
        )}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  content: {
    gap: spacing.md,
    paddingHorizontal: layout.screenPaddingHorizontal,
    width: "100%",
    maxWidth: 720,
    alignSelf: "center",
  },
  periodBlock: {
    gap: spacing.sm,
    paddingTop: spacing.xs,
  },
  compareLabel: {
    color: colors.muted,
    ...typeScale.secondary,
  },
  searchBlock: {
    gap: spacing.sm,
  },
  card: {
    gap: spacing.md,
  },
  gapSm: { gap: spacing.sm },
  gapMd: { gap: spacing.md },
  heroBlock: { gap: 2 },
  heroLabel: { color: colors.muted, ...typeScale.label },
  heroValue: {
    color: colors.navy,
    fontSize: 28,
    fontWeight: "800",
    lineHeight: 36,
  },
  metricsRow: {
    flexDirection: "row",
    gap: spacing.sm,
  },
  metric: {
    flex: 1,
    minWidth: 0,
    borderRadius: radii.input,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.lineSoft,
    padding: spacing.md,
    gap: 4,
  },
  metricLabel: { color: colors.muted, ...typeScale.caption },
  metricValue: { color: colors.text, fontSize: 16, fontWeight: "700" },
  changeRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: spacing.sm,
    paddingTop: spacing.xs,
    borderTopWidth: 1,
    borderTopColor: colors.lineSoft,
  },
  changeLabel: { color: colors.muted, ...typeScale.secondary, flex: 1 },
  changeValueWrap: { minWidth: 64, alignItems: "flex-end" },
  changeValue: { fontSize: 18, fontWeight: "800" },
  changeMuted: { color: colors.muted, ...typeScale.secondary },
  shortageRow: {
    flexDirection: "row",
    alignItems: "stretch",
    gap: spacing.sm,
  },
  shortageMetric: {
    flex: 1,
    minWidth: 0,
    borderRadius: radii.input,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.lineSoft,
    padding: spacing.md,
    gap: 4,
    alignItems: "center",
  },
  shortageValue: { fontSize: 22, fontWeight: "800", lineHeight: 28 },
  shortageLabel: { color: colors.muted, ...typeScale.caption },
  metricDivider: { width: 0 },
  chartSummaryRow: {
    gap: spacing.xs,
  },
  chartSummaryText: {
    color: colors.muted,
    ...typeScale.secondary,
  },
  chartWrap: { width: "100%", gap: spacing.xs },
  chartArea: { height: 150, position: "relative" },
  chartGrid: { position: "absolute", top: 0, start: 0, end: 0, bottom: 0, justifyContent: "space-between" },
  chartGridRow: { flexDirection: "row", alignItems: "center", gap: spacing.xs },
  chartGridLabel: { width: 34, color: colors.muted, fontSize: 10, lineHeight: 12, textAlign: "left" },
  chartGridLine: { flex: 1, height: 1, backgroundColor: colors.lineSoft },
  chartBarsLayer: { position: "absolute", top: 0, bottom: 0, start: 38, end: 0 },
  chartBars: { flex: 1, flexDirection: "row", alignItems: "flex-end", gap: 2 },
  chartBarCol: { flex: 1, minWidth: 0, alignItems: "center" },
  chartBarTrack: { width: "100%", minWidth: 3, maxWidth: 18, height: "100%", justifyContent: "flex-end" },
  chartBarFill: { width: "100%", backgroundColor: colors.brandSoft, borderRadius: 4, minHeight: 0 },
  chartBarFillPeak: { backgroundColor: colors.brand },
  chartBarFillZero: { backgroundColor: "transparent" },
  chartAvgLine: { position: "absolute", start: 0, end: 0, flexDirection: "row", alignItems: "center" },
  chartAvgDash: { flex: 1, borderTopWidth: 1, borderTopColor: colors.brand, borderStyle: "dashed" },
  chartAvgLabel: { color: colors.brand, fontSize: 11, fontWeight: "600" },
  chartXAxis: { flexDirection: "row", gap: 2, marginStart: 38 },
  chartBarLabel: { color: colors.muted, fontSize: 10, lineHeight: 12, textAlign: "center", minHeight: 12 },
  repairRow: {
    minHeight: 44,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: spacing.md,
    paddingVertical: spacing.xs,
    borderBottomWidth: 1,
    borderBottomColor: colors.lineSoft,
  },
  repairRowRight: { flexDirection: "row", alignItems: "center", gap: spacing.sm },
  repairValue: { color: colors.navy, fontSize: 18, fontWeight: "800" },
  mutedLine: { color: colors.muted, ...typeScale.secondary },
  readyRow: {
    minHeight: 52,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: spacing.md,
    paddingVertical: spacing.sm,
    borderBottomWidth: 1,
    borderBottomColor: colors.lineSoft,
  },
  readyMain: { flex: 1, minWidth: 0, gap: 2 },
  readyDevice: { color: colors.text, fontSize: 15, fontWeight: "700" },
  readyMeta: { color: colors.muted, ...typeScale.secondary },
  readySide: { alignItems: "flex-end", minWidth: 72 },
  readyAmount: { color: colors.navy, fontSize: 15, fontWeight: "800" },
});
