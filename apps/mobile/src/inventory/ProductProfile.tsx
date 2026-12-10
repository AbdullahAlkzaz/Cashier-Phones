import { useEffect, useMemo, useState } from "react";
import { Pressable, ScrollView, StyleSheet, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import {
  AppText,
  AppBar,
  EmptyState,
  ErrorBanner,
  FilterChips,
  LoadingState,
  StatCard,
  StatusChip,
} from "../components/ui";
import { api, type ProductProfileResponse } from "../lib/api";
import { formatEGP } from "@cashier/shared";
import { useAuth } from "../state/AuthProvider";
import { colors, contentBottomPadding, layout, spacing, typeScale } from "../theme";
import { useHideTabBar } from "../navigation/TabBarVisibility";
import { moneyLabel } from "./logic";
import { Metric } from "./parts";
import {
  buildPricePoints,
  filterPoints,
  firstSeenAt,
  formatDateTime,
  formatShortDate,
  lastPurchaseLabel,
  lastSaleLabel,
  marginPercent,
  marginPiasters,
  monthSales,
  movementDocLabel,
  movementOriginalLabel,
  movementReasonLabel,
  priceSummary,
  productTypeLabel,
  signedQty,
  stockBadge,
  visibleProfileTabs,
  type ProfileTab,
} from "./profileLogic";

type Period = "week" | "month" | "all";

const PERIODS: Array<{ key: Period; label: string }> = [
  { key: "week", label: "أسبوع" },
  { key: "month", label: "شهر" },
  { key: "all", label: "الكل" },
];

const MOVEMENT_PAGE_SIZE = 20;

export function ProductProfile({
  id,
  canViewCost,
  onBack,
}: {
  id: number;
  canViewCost: boolean;
  onBack: () => void;
}) {
  useHideTabBar(true);
  const insets = useSafeAreaInsets();
  const { handleError } = useAuth();
  const [data, setData] = useState<ProductProfileResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [movementPage, setMovementPage] = useState(1);
  const [tab, setTab] = useState<ProfileTab>("movements");
  const [period, setPeriod] = useState<Period>("all");
  const [version, setVersion] = useState(0);

  useEffect(() => {
    let alive = true;
    const seq = version;
    setLoading(true);
    setError(null);
    void (async () => {
      try {
        const result = await api.getProductProfile(id, { page: movementPage, page_size: MOVEMENT_PAGE_SIZE });
        if (!alive || seq !== version) return;
        setData(result);
      } catch (apiError) {
        const view = await handleError(apiError);
        if (!alive || seq !== version) return;
        if (view.action === "pairing" || view.action === "reenterKey" || view.action === "clearSession") return;
        setError(view.message);
      } finally {
        if (alive && seq === version) setLoading(false);
      }
    })();
    return () => {
      alive = false;
    };
  }, [id, movementPage, version, handleError]);

  const tabs = visibleProfileTabs(canViewCost);
  const activeTab = tabs.some((t) => t.key === tab) ? tab : "movements";

  const summary = useMemo(() => {
    if (!data) return null;
    const product = data.product;
    const balance = data.balance;
    const minQty = Number(product.min_qty ?? 0);
    const margin = marginPiasters(product);
    const pct = marginPercent(product);
    const recent = monthSales(data.sales);
    const lastBuy = lastPurchaseLabel(data.purchases);
    const lastSell = lastSaleLabel(data.sales);
    const points = buildPricePoints({
      purchases: data.purchases,
      sales: data.sales,
      price_changes: data.price_changes,
      canViewCost,
    });
    const filtered = filterPoints(points, period);
    return {
      product,
      balance,
      minQty,
      margin,
      pct,
      recent,
      lastBuy,
      lastSell,
      points: filtered,
      price: priceSummary(filtered),
      firstSeen: firstSeenAt(product, data.movements.map((m) => m.at)),
      status: stockBadge(balance, minQty),
    };
  }, [data, period, canViewCost]);

  if (loading && !data) {
    return (
      <View style={styles.root}>
        <AppBar title="المنتج" onBack={onBack} />
        <LoadingState label="جارٍ تحميل المنتج..." />
      </View>
    );
  }

  if (error && !data) {
    return (
      <View style={styles.root}>
        <AppBar title="المنتج" onBack={onBack} />
        <View style={styles.pad}>
          <ErrorBanner message={error} onPress={() => setVersion((v) => v + 1)} />
        </View>
      </View>
    );
  }

  if (!summary) return null;
  const { product, status } = summary;

  return (
    <View style={styles.root}>
      <AppBar
        title={product.name}
        subtitle={[productTypeLabel(product.type), product.category_name, product.sku].filter(Boolean).join(" · ")}
        onBack={onBack}
      />
      <ScrollView
        style={styles.scroll}
        contentContainerStyle={[styles.content, { paddingBottom: contentBottomPadding({ bottomInset: insets.bottom }) }]}
        showsVerticalScrollIndicator={false}
      >
        {error ? <ErrorBanner message={error} onPress={() => setVersion((v) => v + 1)} /> : null}

        <View style={styles.headerCard}>
          <View style={styles.headerTop}>
            <View style={styles.headerText}>
              <AppText style={styles.productName}>{product.name}</AppText>
              <AppText style={styles.productMeta}>
                {[productTypeLabel(product.type), product.category_name, product.sku ? `SKU: ${product.sku}` : null]
                  .filter(Boolean)
                  .join(" · ")}
              </AppText>
            </View>
            <StatusChip tone={status.tone} label={status.label} />
          </View>
        </View>

        <View style={styles.grid}>
          <StatCard label="الرصيد الحالي" value={String(summary.balance)} note={`الحد الأدنى: ${summary.minQty}`} icon="package" tone="blue" />
          <StatCard label="سعر البيع الحالي" value={moneyLabel(product.sale_price)} icon="tag" tone="green" />
          {canViewCost ? <StatCard label="التكلفة الحالية" value={moneyLabel(product.cost_price)} icon="banknote" tone="neutral" /> : null}
          {canViewCost ? (
            <StatCard
              label="هامش الربح"
              value={formatEGP(summary.margin)}
              note={summary.pct === null ? "بدون نسبة" : `${summary.pct}%`}
              icon="trending-up"
              tone={summary.margin < 0 ? "red" : "blue"}
            />
          ) : null}
          <StatCard label="المباع آخر 30 يوم" value={String(summary.recent.qty)} note={`الإيراد: ${moneyLabel(summary.recent.revenue)}`} icon="shopping-cart" tone="amber" />
        </View>

        <View style={styles.card}>
          <AppText style={styles.cardTitle}>ملخص سريع</AppText>
          <InfoRow
            label="آخر شراء"
            value={
              summary.lastBuy
                ? canViewCost
                  ? `${summary.lastBuy.name} · ${moneyLabel(summary.lastBuy.unitCost)}`
                  : summary.lastBuy.name
                : "—"
            }
          />
          <InfoRow label="آخر بيع" value={summary.lastSell ? `فاتورة #${summary.lastSell.number} · ${moneyLabel(summary.lastSell.unitPrice)}` : "—"} />
          <InfoRow label="أول ظهور" value={formatShortDate(summary.firstSeen)} />
        </View>

        <View style={styles.card}>
          <View style={styles.cardHead}>
            <AppText style={styles.cardTitle}>رحلة الأسعار</AppText>
          </View>
          <FilterChips items={PERIODS} selected={period} onSelect={(k) => setPeriod(k as Period)} />
          {summary.price ? (
            <>
              <View style={styles.priceGrid}>
                <PriceBox label="أعلى سعر" value={moneyLabel(summary.price.highest)} />
                <PriceBox label="أقل سعر" value={moneyLabel(summary.price.lowest)} />
                <PriceBox label="آخر سعر" value={moneyLabel(summary.price.latest)} />
              </View>
              <PriceBars points={summary.points} />
            </>
          ) : (
            <AppText style={styles.emptyInline}>لا توجد بيانات أسعار كافية.</AppText>
          )}
        </View>

        <FilterChips items={tabs.map((t) => ({ key: t.key, label: t.label, icon: t.icon }))} selected={activeTab} onSelect={(k) => setTab(k as ProfileTab)} />

        {activeTab === "movements" ? (
          <MovementsTab
            data={data}
            page={movementPage}
            loading={loading}
            onPage={setMovementPage}
            canViewCost={canViewCost}
          />
        ) : null}
        {activeTab === "sales" ? <SalesTab rows={data?.sales ?? []} /> : null}
        {activeTab === "purchases" && canViewCost ? <PurchasesTab rows={data?.purchases ?? []} /> : null}
        {activeTab === "prices" ? <PricesTab rows={data?.price_changes ?? []} /> : null}
      </ScrollView>
    </View>
  );
}

function InfoRow({ label, value }: { label: string; value: string }) {
  return (
    <View style={styles.infoRow}>
      <AppText style={styles.infoLabel}>{label}</AppText>
      <AppText style={styles.infoValue}>{value}</AppText>
    </View>
  );
}

function PriceBox({ label, value }: { label: string; value: string }) {
  return (
    <View style={styles.priceBox}>
      <AppText style={styles.infoLabel}>{label}</AppText>
      <AppText style={styles.priceValue} numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.7}>{value}</AppText>
    </View>
  );
}

function PriceBars({ points }: { points: Array<{ at: string; value: number; kind: "cost" | "listed" | "actual" }> }) {
  const recent = points.slice(-12);
  if (recent.length === 0) return <AppText style={styles.emptyInline}>لا توجد نقاط في هذه الفترة.</AppText>;
  const max = Math.max(...recent.map((p) => p.value), 1);
  const labelFor: Record<string, string> = { cost: "شراء", listed: "سعر معروض", actual: "بيع فعلي" };
  const colorFor: Record<string, string> = { cost: colors.amber, listed: colors.brand, actual: colors.green };
  return (
    <View style={styles.barsWrap}>
      {recent.map((p, i) => (
        <View key={`${p.at}-${p.kind}-${i}`} style={styles.barRow}>
          <View style={styles.barMeta}>
            <AppText style={styles.barKind}>{labelFor[p.kind]}</AppText>
            <AppText style={styles.barDate}>{formatShortDate(p.at)}</AppText>
          </View>
          <View style={styles.barTrack}>
            <View style={[styles.barFill, { width: `${Math.max(8, (p.value / max) * 100)}%`, backgroundColor: colorFor[p.kind] }]} />
          </View>
          <AppText style={styles.barValue}>{moneyLabel(p.value)}</AppText>
        </View>
      ))}
    </View>
  );
}

function MovementsTab({
  data,
  page,
  loading,
  onPage,
  canViewCost,
}: {
  data: ProductProfileResponse | null;
  page: number;
  loading: boolean;
  onPage: (p: number) => void;
  canViewCost: boolean;
}) {
  const rows = data?.movements ?? [];
  const total = data?.movements_total ?? 0;
  const pageCount = Math.max(1, Math.ceil(total / MOVEMENT_PAGE_SIZE));
  if (!loading && rows.length === 0) return <EmptyState message="لا توجد حركات لهذا المنتج" />;
  return (
    <View style={styles.card}>
      <AppText style={styles.cardTitle}>الحركات</AppText>
      {rows.map((m) => {
        const doc = movementDocLabel(m);
        const original = movementOriginalLabel(m);
        const positive = signedQty(m.qty_change).startsWith("+");
        return (
          <View key={m.id} style={styles.rowCard}>
            <View style={styles.rowTop}>
              <AppText style={styles.rowTitle}>{movementReasonLabel(m.reason)}</AppText>
              <AppText style={[styles.qty, { color: positive ? colors.green : colors.red }]}>{signedQty(m.qty_change)}</AppText>
            </View>
            <AppText style={styles.rowMeta}>{formatDateTime(m.at)}</AppText>
            {doc ? <AppText style={styles.rowDoc}>{doc}</AppText> : null}
            {original ? <AppText style={styles.rowMeta}>{original}</AppText> : null}
            <View style={styles.rowMetrics}>
              <Metric label="الرصيد بعد الحركة" value={String(m.balance_after)} />
              {canViewCost ? <Metric label="تكلفة الوحدة" value={moneyLabel(m.unit_cost)} /> : null}
            </View>
          </View>
        );
      })}
      <Pager page={page} pageCount={pageCount} onPage={onPage} />
    </View>
  );
}

function SalesTab({ rows }: { rows: ProductProfileResponse["sales"] }) {
  const items = [...rows].reverse();
  if (items.length === 0) return <EmptyState message="لا توجد مبيعات لهذا المنتج" />;
  return (
    <View style={styles.card}>
      <AppText style={styles.cardTitle}>المبيعات</AppText>
      {items.map((s) => (
        <View key={s.id} style={styles.rowCard}>
          <View style={styles.rowTop}>
            <AppText style={styles.rowTitle}>فاتورة بيع #{s.number}</AppText>
            <StatusChip tone={s.status === "void" ? "canceled" : "available"} label={s.status === "void" ? "ملغاة" : "مكتملة"} />
          </View>
          <AppText style={styles.rowMeta}>{formatShortDate(s.invoice_date)}</AppText>
          <View style={styles.rowMetrics}>
            <Metric label="الكمية" value={String(s.qty)} />
            <Metric label="سعر البيع" value={moneyLabel(s.unit_price)} />
          </View>
        </View>
      ))}
    </View>
  );
}

function PurchasesTab({ rows }: { rows: ProductProfileResponse["purchases"] }) {
  const items = [...rows].reverse();
  if (items.length === 0) return <EmptyState message="لا توجد مشتريات لهذا المنتج" />;
  return (
    <View style={styles.card}>
      <AppText style={styles.cardTitle}>المشتريات</AppText>
      {items.map((p) => (
        <View key={p.id} style={styles.rowCard}>
          <View style={styles.rowTop}>
            <AppText style={styles.rowTitle}>فاتورة شراء #{p.number}</AppText>
            <StatusChip tone={p.status === "void" ? "canceled" : "available"} label={p.status === "void" ? "ملغاة" : "مكتملة"} />
          </View>
          <AppText style={styles.rowMeta}>{formatShortDate(p.invoice_date)} · {p.supplier_name?.trim() || "مورد"}</AppText>
          <View style={styles.rowMetrics}>
            <Metric label="الكمية" value={String(p.qty)} />
            <Metric label="تكلفة الوحدة" value={moneyLabel(p.unit_cost)} />
          </View>
        </View>
      ))}
    </View>
  );
}

function PricesTab({ rows }: { rows: ProductProfileResponse["price_changes"] }) {
  const items = [...rows].reverse();
  if (items.length === 0) return <EmptyState message="لا توجد تغييرات سعر مسجلة" />;
  return (
    <View style={styles.card}>
      <AppText style={styles.cardTitle}>تغيرات السعر</AppText>
      {items.map((c) => {
        const beforeSale = typeof c.before?.sale_price === "number" ? c.before.sale_price : null;
        const afterSale = typeof c.after?.sale_price === "number" ? c.after.sale_price : null;
        return (
          <View key={c.id} style={styles.rowCard}>
            <AppText style={styles.rowTitle}>{c.action === "product.price_set" ? "تسجيل سعر" : "تعديل سعر"}</AppText>
            <AppText style={styles.rowMeta}>{formatDateTime(c.at)}</AppText>
            <View style={styles.rowMetrics}>
              <Metric label="سعر البيع قبل" value={moneyLabel(beforeSale)} />
              <Metric label="سعر البيع بعد" value={moneyLabel(afterSale)} />
            </View>
          </View>
        );
      })}
    </View>
  );
}

function Pager({ page, pageCount, onPage }: { page: number; pageCount: number; onPage: (p: number) => void }) {
  if (pageCount <= 1) return null;
  return (
    <View style={styles.pager}>
      <Pressable disabled={page <= 1} onPress={() => onPage(page - 1)} style={[styles.pagerBtn, page <= 1 ? styles.pagerBtnDisabled : null]}>
        <AppText style={styles.pagerText}>السابق</AppText>
      </Pressable>
      <AppText style={styles.pagerMeta}>{page} / {pageCount}</AppText>
      <Pressable disabled={page >= pageCount} onPress={() => onPage(page + 1)} style={[styles.pagerBtn, page >= pageCount ? styles.pagerBtnDisabled : null]}>
        <AppText style={styles.pagerText}>التالي</AppText>
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: colors.surface },
  scroll: { flex: 1 },
  content: { padding: layout.screenPaddingHorizontal, gap: spacing.md },
  pad: { padding: layout.screenPaddingHorizontal },
  headerCard: { backgroundColor: colors.white, borderRadius: 16, borderWidth: 1, borderColor: colors.lineSoft, padding: spacing.lg },
  headerTop: { flexDirection: "row", alignItems: "flex-start", justifyContent: "space-between", gap: spacing.md },
  headerText: { flex: 1, gap: 4 },
  productName: { color: colors.navy, ...typeScale.title },
  productMeta: { color: colors.muted, ...typeScale.secondary },
  grid: { flexDirection: "row", flexWrap: "wrap", gap: spacing.sm },
  card: { backgroundColor: colors.white, borderRadius: 16, borderWidth: 1, borderColor: colors.lineSoft, padding: spacing.lg, gap: spacing.md },
  cardHead: { flexDirection: "row", justifyContent: "space-between", alignItems: "center" },
  cardTitle: { color: colors.navy, ...typeScale.section },
  infoRow: { flexDirection: "row", justifyContent: "space-between", gap: spacing.md },
  infoLabel: { color: colors.muted, ...typeScale.secondary },
  infoValue: { color: colors.navy, ...typeScale.label, flexShrink: 1, textAlign: "left" },
  priceGrid: { flexDirection: "row", gap: spacing.sm },
  priceBox: { flex: 1, backgroundColor: colors.surface, borderRadius: 12, padding: spacing.md, gap: 4, minWidth: 0 },
  priceValue: { color: colors.navy, ...typeScale.label, fontWeight: "800" },
  barsWrap: { gap: spacing.sm },
  barRow: { gap: 4 },
  barMeta: { flexDirection: "row", justifyContent: "space-between" },
  barKind: { color: colors.navy, ...typeScale.caption, fontWeight: "700" },
  barDate: { color: colors.muted, ...typeScale.caption },
  barTrack: { height: 8, backgroundColor: colors.graySoft, borderRadius: 999, overflow: "hidden" },
  barFill: { height: 8, borderRadius: 999 },
  barValue: { color: colors.muted, ...typeScale.caption },
  emptyInline: { color: colors.muted, ...typeScale.body },
  rowCard: { borderWidth: 1, borderColor: colors.lineSoft, borderRadius: 12, padding: spacing.md, gap: spacing.xs },
  rowTop: { flexDirection: "row", justifyContent: "space-between", alignItems: "center", gap: spacing.md },
  rowTitle: { color: colors.navy, ...typeScale.label, flex: 1 },
  rowMeta: { color: colors.muted, ...typeScale.caption },
  rowDoc: { color: colors.brandDark, ...typeScale.secondary, fontWeight: "600" },
  rowMetrics: { flexDirection: "row", flexWrap: "wrap", rowGap: spacing.md, marginTop: spacing.xs },
  qty: { ...typeScale.section, fontWeight: "800" },
  pager: { flexDirection: "row", justifyContent: "space-between", alignItems: "center", gap: spacing.md },
  pagerBtn: { minHeight: 40, paddingHorizontal: spacing.lg, borderRadius: 10, backgroundColor: colors.brandSoft, alignItems: "center", justifyContent: "center" },
  pagerBtnDisabled: { opacity: 0.45 },
  pagerText: { color: colors.brandDark, ...typeScale.label },
  pagerMeta: { color: colors.muted, ...typeScale.secondary },
});
