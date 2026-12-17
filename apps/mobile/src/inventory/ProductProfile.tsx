import { useCallback, useEffect, useMemo, useState } from "react";
import { Image, Pressable, ScrollView, StyleSheet, TextInput, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import {
  AppText,
  AppBar,
  BottomSheet,
  Button,
  EmptyState,
  ErrorBanner,
  FilterChips,
  IconButton,
  LoadingState,
  StatusChip,
} from "../components/ui";
import { Icon } from "../components/Icon";
import { api, type ProductProfileProduct, type ProductProfileResponse } from "../lib/api";
import { useAuth } from "../state/AuthProvider";
import {
  chartPalette,
  colors,
  contentBottomPadding,
  layout,
  spacing,
  typeScale,
} from "../theme";
import { useHideTabBar } from "../navigation/TabBarVisibility";
import { useImageContext } from "./ProductThumb";
import { buildShortageUpsertBody } from "./shortageLogic";
import { normalizeSupplierListResponse, type SupplierListRow } from "../suppliers/logic";
import { FORBIDDEN_SCREEN_MESSAGE } from "../lib/errors";
import { useFeedback } from "../ui/FeedbackProvider";
import {
  CHART_HEIGHT,
  CHART_LABEL_WIDTH,
  buildChartGeometry,
  buildPricePoints,
  filterPoints,
  firstSeenAt,
  formatAxisValue,
  formatProfileDate,
  formatProfileDateTime,
  formatProfileMoney,
  lastPointTime,
  lastPurchaseLabel,
  lastSaleLabel,
  marginPercent,
  marginPiasters,
  monthSales,
  movementDocLabel,
  movementOriginalLabel,
  movementReasonLabel,
  priceChangeKind,
  priceChangeText,
  priceSummary,
  productTypeLabel,
  purchaseComparison,
  purchaseRowsWithDiff,
  signedQty,
  stockBadge,
  visibleProfileTabs,
  type ChartGeometry,
  type PricePoint,
  type ProfileTab,
} from "./profileLogic";

type Period = "week" | "month" | "all";

const PERIODS: Array<{ key: Period; label: string }> = [
  { key: "week", label: "أسبوع" },
  { key: "month", label: "شهر" },
  { key: "all", label: "الكل" },
];

const MOVEMENT_PAGE_SIZE = 20;
const LRM = "\u200E";

export function ProductProfile({
  id,
  canViewCost,
  canManage,
  canManageShortages = false,
  onBack,
  onEdit,
  onChanged,
}: {
  id: number;
  canViewCost: boolean;
  canManage: boolean;
  canManageShortages?: boolean;
  onBack: () => void;
  onEdit: (product: ProductProfileProduct) => void;
  onChanged?: () => void;
}) {
  useHideTabBar(true);
  const insets = useSafeAreaInsets();
  const { handleError } = useAuth();
  const feedback = useFeedback();
  const [data, setData] = useState<ProductProfileResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [movementPage, setMovementPage] = useState(1);
  const [tab, setTab] = useState<ProfileTab>("movements");
  const [period, setPeriod] = useState<Period>("all");
  const [version, setVersion] = useState(0);
  const [confirmToggle, setConfirmToggle] = useState(false);
  const [toggling, setToggling] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);
  const [shortageOpen, setShortageOpen] = useState(false);
  const [shortageQty, setShortageQty] = useState(1);
  const [shortageSupplierId, setShortageSupplierId] = useState<number | null>(null);
  const [shortageNote, setShortageNote] = useState("");
  const [shortageSaving, setShortageSaving] = useState(false);
  const [shortageError, setShortageError] = useState<string | null>(null);
  const [suppliers, setSuppliers] = useState<SupplierListRow[]>([]);
  const [suppliersLoading, setSuppliersLoading] = useState(false);
  const [suppliersError, setSuppliersError] = useState<string | null>(null);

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
  const activeTab = tabs.some((item) => item.key === tab) ? tab : "movements";
  const currentProduct = data?.product ?? null;
  const isActive = currentProduct ? currentProduct.is_active === 1 || currentProduct.is_active === true : true;

  const toggleActive = useCallback(async () => {
    if (!currentProduct || toggling) return;
    setToggling(true);
    setActionError(null);
    try {
      await api.setProductActive(currentProduct.id, !isActive);
      setConfirmToggle(false);
      setVersion((value) => value + 1);
      onChanged?.();
    } catch (error) {
      const view = await handleError(error);
      setActionError(view.message);
    } finally {
      setToggling(false);
    }
  }, [currentProduct, handleError, isActive, onChanged, toggling]);

  const loadSuppliers = useCallback(async (force = false) => {
    if (suppliersLoading) return;
    if (!force && (suppliers.length > 0 || suppliersError)) return;
    setSuppliersLoading(true);
    setSuppliersError(null);
    try {
      const raw = await api.listSuppliers({ status: "active" });
      setSuppliers(normalizeSupplierListResponse(raw));
    } catch (err) {
      const view = await handleError(err);
      if (view.action === "pairing" || view.action === "reenterKey" || view.action === "clearSession") return;
      if (view.message !== FORBIDDEN_SCREEN_MESSAGE) setSuppliersError("تعذر تحميل الموردين");
    } finally {
      setSuppliersLoading(false);
    }
  }, [handleError, suppliers.length, suppliersError, suppliersLoading]);

  const openShortageSheet = useCallback(() => {
    if (!currentProduct) return;
    setShortageError(null);
    setShortageQty(1);
    setShortageSupplierId(null);
    setShortageNote("");
    setShortageOpen(true);
    void loadSuppliers();
  }, [currentProduct, loadSuppliers]);

  const saveShortage = useCallback(async () => {
    if (!currentProduct || shortageSaving) return;
    setShortageSaving(true);
    setShortageError(null);
    try {
      await api.upsertShortageItem(
        buildShortageUpsertBody({
          productId: currentProduct.id,
          qtyNeeded: shortageQty,
          supplierId: shortageSupplierId,
          note: shortageNote,
        }),
      );
      setShortageOpen(false);
      feedback.toast({ message: "تمت إضافة الصنف للنواقص", tone: "success" });
    } catch (err) {
      const view = await handleError(err);
      if (view.action === "pairing" || view.action === "reenterKey" || view.action === "clearSession") return;
      if (view.message !== FORBIDDEN_SCREEN_MESSAGE) setShortageError(view.message);
    } finally {
      setShortageSaving(false);
    }
  }, [currentProduct, feedback, handleError, shortageNote, shortageQty, shortageSaving, shortageSupplierId]);

  const summary = useMemo(() => {
    if (!data) return null;
    const product = data.product;
    const minQty = Number(product.min_qty ?? 0);
    const allPoints = buildPricePoints({
      purchases: data.purchases,
      sales: data.sales,
      price_changes: data.price_changes,
      canViewCost,
    });
    const points = filterPoints(allPoints, period);
    const recent = monthSales(data.sales, lastPointTime(allPoints) ?? Date.now());
    return {
      product,
      minQty,
      margin: marginPiasters(product),
      pct: marginPercent(product),
      recent,
      lastBuy: lastPurchaseLabel(data.purchases),
      lastSell: lastSaleLabel(data.sales),
      points,
      price: priceSummary(points),
      firstSeen: firstSeenAt(product, data.movements.map((move) => move.at)),
      status: stockBadge(data.balance, minQty),
    };
  }, [data, period, canViewCost]);

  if (loading && !data) {
    return (
      <View style={styles.root}>
        <AppBar title="تفاصيل المنتج" onBack={onBack} />
        <LoadingState label="جارٍ تحميل المنتج..." />
      </View>
    );
  }

  if (error && !data) {
    return (
      <View style={styles.root}>
        <AppBar title="تفاصيل المنتج" onBack={onBack} />
        <View style={styles.pad}>
          <ErrorBanner message={error} onPress={() => setVersion((value) => value + 1)} />
        </View>
      </View>
    );
  }

  if (!summary) return null;
  const { product, status } = summary;

  const meta = [
    productTypeLabel(product.type),
    product.category_name || "بدون تصنيف",
    product.sku ? `${LRM}${product.sku}` : null,
    product.barcode ? `${LRM}${product.barcode}` : null,
  ]
    .filter(Boolean)
    .join(" · ");

  const marginText =
    summary.pct === null
      ? formatProfileMoney(summary.margin)
      : `${formatProfileMoney(summary.margin)} (${summary.pct}%)`;

  return (
    <View style={styles.root}>
      <AppBar
        title="تفاصيل المنتج"
        onBack={onBack}
        actions={
          canManage ? (
            <IconButton icon="pencil" label="تعديل المنتج" onPress={() => onEdit(product)} />
          ) : undefined
        }
      />
      <ScrollView
        style={styles.scroll}
        contentContainerStyle={[styles.content, { paddingBottom: contentBottomPadding({ bottomInset: insets.bottom }) }]}
        showsVerticalScrollIndicator={false}
      >
        {error ? <ErrorBanner message={error} onPress={() => setVersion((value) => value + 1)} /> : null}

        <View style={styles.headerCard}>
          <HeaderThumb productId={product.id} version={product.image_path ?? product.thumb_path} />
          <View style={styles.headerText}>
            <AppText style={styles.productName}>{product.name}</AppText>
            <AppText style={styles.productMeta}>{meta}</AppText>
          </View>
          <View style={styles.headerChips}>
            <StatusChip tone={status.tone} label={status.label} />
            {!isActive ? <StatusChip tone="canceled" label="غير نشط" /> : null}
          </View>
        </View>

        {actionError ? <ErrorBanner message={actionError} /> : null}
        {canManage ? (
          <Button
            label={isActive ? "تعطيل المنتج" : "تفعيل المنتج"}
            icon={isActive ? "ban" : "package-check"}
            tone={isActive ? "destructive" : "secondary"}
            onPress={() => {
              setActionError(null);
              setConfirmToggle(true);
            }}
          />
        ) : null}
        {canManageShortages ? (
          <Button
            label="أضف للنواقص"
            icon="package-plus"
            tone="secondary"
            onPress={() => void openShortageSheet()}
          />
        ) : null}

        <View style={styles.statsGrid}>
          <ProfileStat
            label="الرصيد الحالي"
            value={String(data?.balance ?? 0)}
            note={`الحد الأدنى ${summary.minQty}`}
          />
          <ProfileStat
            label="سعر البيع الحالي"
            value={formatProfileMoney(product.sale_price)}
            note="السعر المعروض"
          />
          {canViewCost ? (
            <ProfileStat
              label="التكلفة الحالية"
              value={formatProfileMoney(product.cost_price)}
              note="آخر تكلفة معروفة"
            />
          ) : null}
          {canViewCost ? (
            <ProfileStat
              label="هامش الربح"
              value={marginText}
              note="الفرق بين البيع والتكلفة"
              negative={summary.margin < 0}
            />
          ) : null}
          <ProfileStat
            label="إجمالي المباع"
            value={String(summary.recent.qty)}
            note={`آخر 30 يوم · إيراد ${formatProfileMoney(summary.recent.revenue)}`}
            full
          />
        </View>

        <View style={styles.card}>
          <View style={styles.cardHead}>
            <AppText style={styles.cardTitle}>رحلة الأسعار</AppText>
          </View>
          <FilterChips items={PERIODS} selected={period} onSelect={(key) => setPeriod(key as Period)} />
          {summary.price ? (
            <View style={styles.priceSummaryRow}>
              <PriceSummaryItem label="أعلى سعر" value={formatProfileMoney(summary.price.highest)} />
              <PriceSummaryItem label="أقل سعر" value={formatProfileMoney(summary.price.lowest)} />
              <PriceSummaryItem label="آخر سعر" value={formatProfileMoney(summary.price.latest)} />
            </View>
          ) : null}
          <PriceChart points={summary.points} canViewCost={canViewCost} />
        </View>

        <View style={styles.card}>
          <AppText style={styles.cardTitle}>ملخص سريع</AppText>
          {canViewCost && summary.lastBuy ? (
            <AppText style={styles.summaryLine}>
              آخر شراء من {summary.lastBuy.name} بـ {formatProfileMoney(summary.lastBuy.unitCost)}
            </AppText>
          ) : null}
          {summary.lastSell ? (
            <AppText style={styles.summaryLine}>
              آخر بيع {formatProfileDateTime(summary.lastSell.invoiceDate)} · {formatProfileMoney(summary.lastSell.unitPrice)}
            </AppText>
          ) : null}
          {summary.firstSeen ? (
            <AppText style={styles.summaryLine}>أول ظهور {formatProfileDate(summary.firstSeen)}</AppText>
          ) : null}
          {!summary.lastBuy && !summary.lastSell && !summary.firstSeen ? (
            <AppText style={styles.emptyInline}>لا توجد حركات كافية</AppText>
          ) : null}
        </View>

        <ProfileTabs tabs={tabs} active={activeTab} onChange={(key) => setTab(key as ProfileTab)} />

        {activeTab === "movements" ? (
          <MovementsTab
            data={data}
            page={movementPage}
            loading={loading}
            onPage={setMovementPage}
            canViewCost={canViewCost}
          />
        ) : null}
        {activeTab === "sales" ? <SalesTab rows={data?.sales ?? []} canViewCost={canViewCost} /> : null}
        {activeTab === "purchases" && canViewCost ? <PurchasesTab rows={data?.purchases ?? []} /> : null}
        {activeTab === "prices" ? (
          <PricesTab rows={data?.price_changes ?? []} canViewCost={canViewCost} />
        ) : null}
      </ScrollView>

      <BottomSheet
        visible={confirmToggle}
        onClose={() => {
          if (!toggling) setConfirmToggle(false);
        }}
        title={isActive ? "تعطيل المنتج" : "تفعيل المنتج"}
      >
        <AppText style={styles.sheetProduct}>{product.name}</AppText>
        <AppText style={styles.sheetText}>
          المنتج المعطل لا يظهر في فواتير البيع الجديدة، وتظهر حركاته السابقة كما هي.
        </AppText>
        <Button
          label={
            toggling
              ? "جارٍ الحفظ…"
              : isActive
                ? "تأكيد التعطيل"
                : "تأكيد التفعيل"
          }
          tone="confirm"
          loading={toggling}
          onPress={() => void toggleActive()}
        />
        <Button
          label="إلغاء"
          tone="quiet"
          onPress={() => setConfirmToggle(false)}
          disabled={toggling}
        />
      </BottomSheet>

      <BottomSheet
        visible={shortageOpen}
        onClose={() => {
          if (!shortageSaving) setShortageOpen(false);
        }}
        title="إضافة للنواقص"
      >
        <AppText style={styles.sheetProduct}>{product.name}</AppText>
        {shortageError ? <ErrorBanner message={shortageError} onPress={() => setShortageError(null)} /> : null}

        <View style={styles.fieldBlock}>
          <AppText style={styles.fieldLabel}>الكمية المطلوبة</AppText>
          <View style={styles.shortageStepper}>
            <Pressable
              onPress={() => setShortageQty((q) => Math.max(1, q - 1))}
              accessibilityRole="button"
              accessibilityLabel="تقليل الكمية"
              style={styles.shortageStepBtn}
            >
              <Icon name="minus" size={18} color={colors.navy} />
            </Pressable>
            <AppText style={styles.shortageQtyValue}>{shortageQty}</AppText>
            <Pressable
              onPress={() => setShortageQty((q) => q + 1)}
              accessibilityRole="button"
              accessibilityLabel="زيادة الكمية"
              style={styles.shortageStepBtn}
            >
              <Icon name="plus" size={18} color={colors.navy} />
            </Pressable>
          </View>
        </View>

        <View style={styles.fieldBlock}>
          <AppText style={styles.fieldLabel}>المورد (اختياري)</AppText>
          {suppliersLoading ? (
            <AppText style={styles.sheetText}>جارٍ تحميل الموردين...</AppText>
          ) : (
            <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.supplierChips}>
              <Pressable
                onPress={() => setShortageSupplierId(null)}
                style={[styles.supplierChip, shortageSupplierId === null ? styles.supplierChipOn : null]}
                accessibilityRole="button"
                accessibilityState={{ selected: shortageSupplierId === null }}
              >
                <AppText style={[styles.supplierChipText, shortageSupplierId === null ? styles.supplierChipTextOn : null]}>بدون مورد</AppText>
              </Pressable>
              {suppliers.map((s) => {
                const selected = shortageSupplierId === s.id;
                return (
                  <Pressable
                    key={s.id}
                    onPress={() => setShortageSupplierId(s.id)}
                    style={[styles.supplierChip, selected ? styles.supplierChipOn : null]}
                    accessibilityRole="button"
                    accessibilityState={{ selected }}
                  >
                    <AppText style={[styles.supplierChipText, selected ? styles.supplierChipTextOn : null]} numberOfLines={1}>{s.name}</AppText>
                  </Pressable>
                );
              })}
            </ScrollView>
          )}
          {suppliersError ? (
            <View style={styles.inlineErrorRow}>
              <AppText style={styles.inlineErrorText}>{suppliersError}</AppText>
              <Pressable onPress={() => void loadSuppliers(true)} accessibilityRole="button" accessibilityLabel="إعادة محاولة تحميل الموردين">
                <AppText style={styles.retryLink}>إعادة المحاولة</AppText>
              </Pressable>
            </View>
          ) : null}
        </View>

        <View style={styles.fieldBlock}>
          <AppText style={styles.fieldLabel}>ملاحظة</AppText>
          <TextInput
            value={shortageNote}
            onChangeText={setShortageNote}
            placeholder="ملاحظة (اختياري)"
            placeholderTextColor={colors.muted}
            style={styles.noteInput}
            multiline
          />
        </View>

        <Button
          label={shortageSaving ? "جارٍ الحفظ..." : "حفظ في النواقص"}
          tone="primary"
          icon="check"
          onPress={() => void saveShortage()}
          loading={shortageSaving}
          disabled={shortageSaving}
        />
        <Button
          label="إلغاء"
          tone="quiet"
          onPress={() => setShortageOpen(false)}
          disabled={shortageSaving}
        />
      </BottomSheet>
    </View>
  );
}

function HeaderThumb({ productId, version }: { productId: number; version?: string | null }) {
  const ctx = useImageContext();
  const [failed, setFailed] = useState(false);
  if (ctx && !failed) {
    const suffix = version ? `&v=${encodeURIComponent(version)}` : "";
    return (
      <Image
        source={{
          uri: `${ctx.baseUrl}/api/v1/products/${productId}/image?variant=thumb${suffix}`,
          headers: ctx.headers,
        }}
        style={styles.headerThumb}
        onError={() => setFailed(true)}
      />
    );
  }
  return (
    <View style={[styles.headerThumb, styles.headerThumbFallback]}>
      <Icon name="package" size={24} color={colors.muted} />
    </View>
  );
}

function ProfileStat({
  label,
  value,
  note,
  full = false,
  negative = false,
}: {
  label: string;
  value: string;
  note?: string;
  full?: boolean;
  negative?: boolean;
}) {
  return (
    <View style={[styles.stat, full ? styles.statFull : null]}>
      <AppText style={styles.statLabel} numberOfLines={1}>
        {label}
      </AppText>
      <AppText
        style={[styles.statValue, negative ? styles.statValueNegative : null]}
        numberOfLines={1}
        adjustsFontSizeToFit
        minimumFontScale={0.65}
      >
        {value}
      </AppText>
      {note ? (
        <AppText style={styles.statNote} numberOfLines={1}>
          {note}
        </AppText>
      ) : null}
    </View>
  );
}

function PriceSummaryItem({ label, value }: { label: string; value: string }) {
  return (
    <View style={styles.priceSummaryItem}>
      <AppText style={styles.priceSummaryLabel} numberOfLines={1}>
        {label}
      </AppText>
      <AppText style={styles.priceSummaryValue} numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.7}>
        {value}
      </AppText>
    </View>
  );
}

function PriceChart({ points, canViewCost }: { points: PricePoint[]; canViewCost: boolean }) {
  const [width, setWidth] = useState(0);
  const geometry = useMemo(() => buildChartGeometry(points, width), [points, width]);

  return (
    <View style={styles.chartWrap}>
      <View
        style={styles.chartBox}
        onLayout={(event) => setWidth(event.nativeEvent.layout.width)}
      >
        {geometry ? <ChartPlot geometry={geometry} /> : null}
      </View>
      {width > 0 && !geometry ? (
        <AppText style={styles.chartEmpty}>لا توجد نقاط كافية لرحلة الأسعار في هذه الفترة بعد</AppText>
      ) : null}
      <View style={styles.legend}>
        <LegendItem kind="line" color={chartPalette.listed} label="سعر البيع المعروض" />
        {canViewCost ? (
          <LegendItem kind="dot" color={chartPalette.cost} size={8} label="سعر الشراء في كل فاتورة" />
        ) : null}
        <LegendItem kind="dot" color={chartPalette.actual} size={6} label="سعر البيع الفعلي" />
      </View>
    </View>
  );
}

/**
 * The plot is a plain View tree with physical `left`/`top` coordinates, so RTL can never
 * mirror it: the oldest point is always on the left. `direction` is set as well for iOS.
 */
function ChartPlot({ geometry }: { geometry: ChartGeometry }) {
  return (
    <View style={styles.plot}>
      {geometry.yTicks.map((tick) => (
        <View key={`tick-${tick.value}`} pointerEvents="none">
          <View
            style={[
              styles.gridLine,
              { left: geometry.plot.left, top: tick.y, width: geometry.plot.width },
            ]}
          />
          <View style={[styles.yAxisLabel, { top: tick.y - 8, width: geometry.plot.left - 6 }]}>
            <AppText style={styles.axisText} numberOfLines={1}>
              {formatAxisValue(tick.value)}
            </AppText>
          </View>
        </View>
      ))}

      {geometry.listedSegments.map((segment, index) => (
        <View
          key={`segment-${index}`}
          style={[
            styles.stepSegment,
            { left: segment.x, top: segment.y, width: segment.width, height: segment.height },
          ]}
        />
      ))}

      {geometry.costDots.map((dot, index) => (
        <View
          key={`cost-${index}`}
          style={[
            styles.chartDot,
            {
              left: dot.x - dot.size / 2,
              top: dot.y - dot.size / 2,
              width: dot.size,
              height: dot.size,
              borderRadius: dot.size / 2,
              backgroundColor: chartPalette.cost,
            },
          ]}
        />
      ))}

      {geometry.actualDots.map((dot, index) => (
        <View
          key={`actual-${index}`}
          style={[
            styles.chartDot,
            {
              left: dot.x - dot.size / 2,
              top: dot.y - dot.size / 2,
              width: dot.size,
              height: dot.size,
              borderRadius: dot.size / 2,
              backgroundColor: chartPalette.actual,
            },
          ]}
        />
      ))}

      {geometry.xLabels.map((label, index) => (
        <View
          key={`x-label-${index}`}
          style={[styles.xAxisLabel, { left: label.x, width: CHART_LABEL_WIDTH }]}
          pointerEvents="none"
        >
          <AppText style={styles.axisText} numberOfLines={1}>
            {label.label}
          </AppText>
        </View>
      ))}
    </View>
  );
}

function LegendItem({
  kind,
  color,
  size = 8,
  label,
}: {
  kind: "line" | "dot";
  color: string;
  size?: number;
  label: string;
}) {
  return (
    <View style={styles.legendItem}>
      {kind === "line" ? (
        <View style={[styles.legendLine, { backgroundColor: color }]} />
      ) : (
        <View
          style={[styles.legendDot, { width: size, height: size, borderRadius: size / 2, backgroundColor: color }]}
        />
      )}
      <AppText style={styles.legendText}>{label}</AppText>
    </View>
  );
}

function ProfileTabs({
  tabs,
  active,
  onChange,
}: {
  tabs: Array<{ key: ProfileTab; label: string }>;
  active: ProfileTab;
  onChange: (key: ProfileTab) => void;
}) {
  return (
    <View style={styles.tabBar}>
      {tabs.map((item) => {
        const selected = item.key === active;
        return (
          <Pressable
            key={item.key}
            style={styles.tabItem}
            onPress={() => onChange(item.key)}
            accessibilityRole="button"
            accessibilityState={{ selected }}
          >
            <AppText
              style={[styles.tabText, selected ? styles.tabTextActive : null]}
              numberOfLines={1}
              adjustsFontSizeToFit
              minimumFontScale={0.8}
            >
              {item.label}
            </AppText>
            <View style={[styles.tabUnderline, selected ? styles.tabUnderlineActive : null]} />
          </Pressable>
        );
      })}
    </View>
  );
}

function RowMetric({
  label,
  value,
  tone,
  struck = false,
}: {
  label: string;
  value: string;
  tone?: string;
  struck?: boolean;
}) {
  return (
    <View style={styles.rowMetric}>
      <AppText style={styles.rowMetricLabel} numberOfLines={1}>
        {label}
      </AppText>
      <AppText
        style={[styles.rowMetricValue, tone ? { color: tone } : null, struck ? styles.strike : null]}
        numberOfLines={1}
        adjustsFontSizeToFit
        minimumFontScale={0.75}
      >
        {value}
      </AppText>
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
  onPage: (page: number) => void;
  canViewCost: boolean;
}) {
  const rows = data?.movements ?? [];
  const total = data?.movements_total ?? 0;
  const pageCount = Math.max(1, Math.ceil(total / MOVEMENT_PAGE_SIZE));
  if (!loading && rows.length === 0) return <EmptyState message="لا توجد حركات لهذا المنتج" />;
  return (
    <View style={styles.list}>
      {rows.map((move) => {
        const doc = movementDocLabel(move);
        const original = movementOriginalLabel(move);
        const positive = move.qty_change > 0;
        return (
          <View key={move.id} style={styles.rowCard}>
            <View style={styles.rowHead}>
              <AppText style={styles.rowTitle}>{movementReasonLabel(move.reason)}</AppText>
              <AppText
                style={[
                  styles.rowQty,
                  { color: positive ? colors.green : move.qty_change < 0 ? colors.red : colors.muted },
                ]}
              >
                {signedQty(move.qty_change)}
              </AppText>
            </View>
            <AppText style={styles.rowMeta}>{formatProfileDateTime(move.at)}</AppText>
            {doc ? <AppText style={styles.rowDoc}>{doc}</AppText> : null}
            {original ? <AppText style={styles.rowMeta}>{original}</AppText> : null}
            <View style={styles.metricsRow}>
              <RowMetric label="الرصيد بعدها" value={String(move.balance_after)} />
              {canViewCost ? (
                <RowMetric
                  label="تكلفة الوحدة"
                  value={move.unit_cost ? formatProfileMoney(move.unit_cost) : "—"}
                />
              ) : null}
            </View>
          </View>
        );
      })}
      <Pager page={page} pageCount={pageCount} onPage={onPage} />
    </View>
  );
}

function SalesTab({
  rows,
  canViewCost,
}: {
  rows: ProductProfileResponse["sales"];
  canViewCost: boolean;
}) {
  const items = [...rows].reverse();
  if (items.length === 0) return <EmptyState message="لا توجد مبيعات لهذا المنتج" />;
  return (
    <View style={styles.list}>
      {items.map((sale) => {
        const struck = sale.status === "void";
        const cost = sale.unit_cost ?? null;
        const profit = cost === null ? null : sale.unit_price - cost;
        return (
          <View key={sale.id} style={[styles.rowCard, struck ? styles.voidCard : null]}>
            <View style={styles.rowHead}>
              <AppText style={[styles.rowTitle, struck ? styles.strike : null]}>
                فاتورة بيع #{sale.number}
              </AppText>
              {struck ? <AppText style={styles.voidBadge}>ملغاة</AppText> : null}
            </View>
            <AppText style={[styles.rowMeta, struck ? styles.strike : null]}>
              {formatProfileDateTime(sale.invoice_date)}
            </AppText>
            <View style={styles.metricsRow}>
              <RowMetric
                label="الكمية"
                value={`${LRM}-${sale.qty}`}
                tone={colors.red}
                struck={struck}
              />
              <RowMetric label="سعر البيع" value={formatProfileMoney(sale.unit_price)} struck={struck} />
              {canViewCost ? (
                <RowMetric label="التكلفة وقتها" value={formatProfileMoney(cost)} struck={struck} />
              ) : null}
              {canViewCost ? (
                <RowMetric
                  label="ربح الوحدة"
                  value={formatProfileMoney(profit)}
                  tone={profit !== null && profit < 0 ? colors.red : colors.green}
                  struck={struck}
                />
              ) : null}
            </View>
          </View>
        );
      })}
    </View>
  );
}

function PurchasesTab({ rows }: { rows: ProductProfileResponse["purchases"] }) {
  const items = purchaseRowsWithDiff(rows);
  if (items.length === 0) return <EmptyState message="لا توجد مشتريات لهذا المنتج" />;
  return (
    <View style={styles.list}>
      {items.map((purchase) => {
        const struck = purchase.status === "void";
        const comparison = purchaseComparison(purchase.diff);
        const tone =
          comparison.tone === "up"
            ? colors.red
            : comparison.tone === "down"
              ? colors.green
              : colors.muted;
        return (
          <View key={purchase.id} style={[styles.rowCard, struck ? styles.voidCard : null]}>
            <View style={styles.rowHead}>
              <AppText style={[styles.rowTitle, struck ? styles.strike : null]}>
                فاتورة شراء #{purchase.number}
              </AppText>
              {struck ? <AppText style={styles.voidBadge}>ملغاة</AppText> : null}
            </View>
            <AppText style={[styles.rowMeta, struck ? styles.strike : null]}>
              {formatProfileDateTime(purchase.invoice_date)} · {purchase.supplier_name?.trim() || "—"}
            </AppText>
            <View style={styles.metricsRow}>
              <RowMetric
                label="الكمية"
                value={`${LRM}+${purchase.qty}`}
                tone={colors.green}
                struck={struck}
              />
              <RowMetric label="سعر الوحدة" value={formatProfileMoney(purchase.unit_cost)} struck={struck} />
              <RowMetric
                label="مقارنة بآخر شراء"
                value={comparison.text}
                tone={tone}
                struck={struck}
              />
            </View>
          </View>
        );
      })}
    </View>
  );
}

function PricesTab({
  rows,
  canViewCost,
}: {
  rows: ProductProfileResponse["price_changes"];
  canViewCost: boolean;
}) {
  const items = [...rows].reverse();
  if (items.length === 0) return <EmptyState message="لا توجد تغييرات مسجلة على سعر هذا المنتج" />;
  return (
    <View style={styles.list}>
      {items.map((change) => (
        <View key={change.id} style={styles.rowCard}>
          <View style={styles.rowHead}>
            <AppText style={styles.rowTitle}>{priceChangeKind(change.action)}</AppText>
          </View>
          <AppText style={styles.rowMeta}>{formatProfileDateTime(change.at)}</AppText>
          <View style={styles.metricsRow}>
            <RowMetric
              label="سعر البيع"
              value={priceChangeText(change.before?.sale_price, change.after?.sale_price)}
            />
            {canViewCost ? (
              <RowMetric
                label="التكلفة"
                value={priceChangeText(change.before?.cost_price, change.after?.cost_price)}
              />
            ) : null}
          </View>
        </View>
      ))}
    </View>
  );
}

function Pager({
  page,
  pageCount,
  onPage,
}: {
  page: number;
  pageCount: number;
  onPage: (page: number) => void;
}) {
  if (pageCount <= 1) return null;
  return (
    <View style={styles.pager}>
      <Pressable
        disabled={page <= 1}
        onPress={() => onPage(page - 1)}
        style={[styles.pagerBtn, page <= 1 ? styles.pagerBtnDisabled : null]}
        accessibilityRole="button"
      >
        <AppText style={styles.pagerText}>السابق</AppText>
      </Pressable>
      <AppText style={styles.pagerMeta}>
        {page} / {pageCount}
      </AppText>
      <Pressable
        disabled={page >= pageCount}
        onPress={() => onPage(page + 1)}
        style={[styles.pagerBtn, page >= pageCount ? styles.pagerBtnDisabled : null]}
        accessibilityRole="button"
      >
        <AppText style={styles.pagerText}>التالي</AppText>
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: "transparent" },
  scroll: { flex: 1 },
  content: {
    width: "100%",
    maxWidth: 720,
    alignSelf: "center",
    padding: layout.screenPaddingHorizontal,
    gap: spacing.md,
  },
  pad: { padding: layout.screenPaddingHorizontal },

  headerCard: {
    backgroundColor: colors.white,
    borderRadius: 16,
    borderWidth: 1,
    borderColor: colors.lineSoft,
    padding: layout.cardPadding,
    flexDirection: "row",
    alignItems: "flex-start",
    gap: spacing.md,
  },
  headerThumb: { width: 60, height: 60, borderRadius: 14 },
  headerThumbFallback: {
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: colors.graySoft,
    borderWidth: 1,
    borderColor: colors.lineSoft,
  },
  headerText: { flex: 1, gap: 4, minWidth: 0 },
  productName: { color: colors.navy, ...typeScale.title },
  productMeta: { color: colors.muted, ...typeScale.secondary },
  headerChips: { alignItems: "flex-end", gap: spacing.xs },
  sheetProduct: { color: colors.navy, ...typeScale.section },
  sheetText: { color: colors.text, ...typeScale.body },
  fieldBlock: { gap: 6 },
  fieldLabel: { color: colors.text, ...typeScale.label, fontWeight: "700" },
  inlineErrorRow: { flexDirection: "row", alignItems: "center", gap: spacing.sm, flexWrap: "wrap" },
  inlineErrorText: { color: colors.red, ...typeScale.secondary },
  retryLink: { color: colors.brand, ...typeScale.label, fontWeight: "700", textDecorationLine: "underline" },
  shortageStepper: { flexDirection: "row", alignItems: "center", gap: spacing.md },
  shortageStepBtn: {
    width: 44,
    height: 44,
    borderRadius: 22,
    borderWidth: 1,
    borderColor: colors.line,
    backgroundColor: colors.white,
    alignItems: "center",
    justifyContent: "center",
  },
  shortageQtyValue: { minWidth: 40, textAlign: "center", color: colors.navy, ...typeScale.title },
  supplierChips: { gap: spacing.sm, paddingVertical: 4 },
  supplierChip: {
    minHeight: 36,
    paddingHorizontal: spacing.md,
    borderRadius: 18,
    borderWidth: 1,
    borderColor: colors.line,
    backgroundColor: colors.white,
    alignItems: "center",
    justifyContent: "center",
  },
  supplierChipOn: { backgroundColor: colors.brandSoft, borderColor: colors.brand },
  supplierChipText: { color: colors.text, ...typeScale.label },
  supplierChipTextOn: { color: colors.brandDark, fontWeight: "800" },
  noteInput: {
    minHeight: 44,
    borderWidth: 1,
    borderColor: colors.line,
    borderRadius: 12,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
    color: colors.text,
    backgroundColor: colors.white,
    textAlignVertical: "top",
  },

  statsGrid: { flexDirection: "row", flexWrap: "wrap", gap: spacing.sm },
  stat: {
    flexGrow: 1,
    flexBasis: "47%",
    minWidth: 0,
    minHeight: 88,
    backgroundColor: colors.white,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: colors.lineSoft,
    padding: spacing.md,
    gap: 2,
    justifyContent: "center",
  },
  statFull: { flexBasis: "100%" },
  statLabel: { color: colors.muted, ...typeScale.label },
  statValue: { color: colors.navy, fontSize: 20, lineHeight: 28, fontWeight: "800" },
  statValueNegative: { color: colors.red },
  statNote: { color: colors.muted, ...typeScale.caption },

  card: {
    backgroundColor: colors.white,
    borderRadius: 16,
    borderWidth: 1,
    borderColor: colors.lineSoft,
    padding: layout.cardPadding,
    gap: spacing.sm,
  },
  cardHead: { flexDirection: "row", justifyContent: "space-between", alignItems: "center" },
  cardTitle: { color: colors.navy, ...typeScale.section },
  summaryLine: { color: colors.text, ...typeScale.body },
  emptyInline: { color: colors.muted, ...typeScale.body },

  priceSummaryRow: { flexDirection: "row", gap: spacing.sm },
  priceSummaryItem: { flex: 1, gap: 1, minWidth: 0 },
  priceSummaryLabel: { color: colors.muted, ...typeScale.caption },
  priceSummaryValue: { color: colors.navy, ...typeScale.label, fontWeight: "800" },

  chartWrap: { gap: spacing.sm },
  chartBox: { height: CHART_HEIGHT, width: "100%" },
  plot: { width: "100%", height: CHART_HEIGHT, direction: "ltr", position: "relative" },
  gridLine: { position: "absolute", height: 1, backgroundColor: chartPalette.grid },
  yAxisLabel: { position: "absolute", left: 0, height: 16, justifyContent: "center", alignItems: "center" },
  axisText: { color: chartPalette.label, fontSize: 10, lineHeight: 14, fontWeight: "600" },
  stepSegment: { position: "absolute", backgroundColor: chartPalette.listed, borderRadius: 1 },
  chartDot: { position: "absolute", borderWidth: 1, borderColor: colors.white },
  xAxisLabel: {
    position: "absolute",
    top: CHART_HEIGHT - 20,
    height: 16,
    justifyContent: "center",
    alignItems: "center",
  },
  chartEmpty: { color: colors.muted, ...typeScale.secondary, textAlign: "center", paddingVertical: spacing.sm },
  legend: { flexDirection: "row", flexWrap: "wrap", columnGap: spacing.md, rowGap: spacing.xs },
  legendItem: { flexDirection: "row", alignItems: "center", gap: spacing.xs },
  legendLine: { width: 22, height: 3, borderRadius: 2 },
  legendDot: { marginHorizontal: 1 },
  legendText: { color: colors.muted, ...typeScale.caption, fontWeight: "500" },

  tabBar: {
    flexDirection: "row",
    backgroundColor: colors.white,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: colors.lineSoft,
    overflow: "hidden",
  },
  tabItem: { flex: 1, alignItems: "center", justifyContent: "center", paddingTop: spacing.sm + 2 },
  tabText: { color: colors.muted, fontSize: 12, fontWeight: "600", paddingHorizontal: 2 },
  tabTextActive: { color: colors.brandDark, fontWeight: "800" },
  tabUnderline: { height: 2, width: "100%", backgroundColor: "transparent", marginTop: spacing.sm },
  tabUnderlineActive: { backgroundColor: colors.brand },

  list: { gap: spacing.sm },
  rowCard: {
    backgroundColor: colors.white,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: colors.lineSoft,
    padding: spacing.md,
    gap: 3,
  },
  voidCard: { opacity: 0.75 },
  rowHead: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: spacing.sm },
  rowTitle: { color: colors.navy, ...typeScale.label, flexShrink: 1 },
  rowQty: { ...typeScale.section, fontWeight: "800" },
  rowMeta: { color: colors.muted, ...typeScale.caption, fontWeight: "500" },
  rowDoc: { color: colors.brandDark, ...typeScale.secondary, fontWeight: "600" },
  metricsRow: { flexDirection: "row", flexWrap: "wrap", gap: spacing.md, marginTop: spacing.xs },
  rowMetric: { flexGrow: 1, flexBasis: "45%", minWidth: 0, gap: 1 },
  rowMetricLabel: { color: colors.muted, ...typeScale.caption, fontWeight: "500" },
  rowMetricValue: { color: colors.navy, ...typeScale.label, fontWeight: "700" },
  strike: { textDecorationLine: "line-through" },
  voidBadge: { color: colors.red, ...typeScale.caption, fontWeight: "700" },

  pager: { flexDirection: "row", justifyContent: "space-between", alignItems: "center", gap: spacing.md },
  pagerBtn: {
    minHeight: 40,
    paddingHorizontal: spacing.lg,
    borderRadius: 10,
    backgroundColor: colors.brandSoft,
    alignItems: "center",
    justifyContent: "center",
  },
  pagerBtnDisabled: { opacity: 0.45 },
  pagerText: { color: colors.brandDark, ...typeScale.label },
  pagerMeta: { color: colors.muted, ...typeScale.secondary },
});
