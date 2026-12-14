import { useCallback, useEffect, useState } from "react";
import { FlatList, Pressable, RefreshControl, StyleSheet, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import {
  AppText,
  BottomSheet,
  Button,
  EmptyState,
  ErrorBanner,
  Field,
  LoadingState,
  SearchBar,
  StatusChip,
} from "../components/ui";
import { Icon } from "../components/Icon";
import { api, type PurchaseListItem } from "../lib/api";
import { cacheAgeLabel } from "../lib/memoryCache";
import { useAuth } from "../state/AuthProvider";
import { colors, contentBottomPadding, layout, radii, spacing, typeScale } from "../theme";
import { usePagedList } from "../inventory/usePagedList";
import { ActiveTags, ChipWrap, FAB_OVERHANG, ListCount, SummaryStrip } from "../inventory/parts";
import { useDebounced } from "../inventory/useDebounced";
import {
  PURCHASE_KIND_OPTIONS,
  PURCHASE_PAYMENT_OPTIONS,
  buildPurchaseListParams,
  hasActivePurchaseFilters,
  moneyOrDash,
  paymentStatusLabel,
  paymentStatusTone,
  purchaseKindLabel,
  purchasePartyLabel,
  purchaseStatusLabel,
  summaryCells,
  type PurchaseKind,
  type PurchaseListFilters,
  type PurchasePaymentStatus,
} from "./logic";
import { normalizeSupplierListResponse, toSupplierOption, type SupplierOption } from "../suppliers/logic";

const PAGE_SIZE = 20;

// SupplierOption imported from ../suppliers/logic

export function PurchasesList({ onOpen, refreshSignal = 0 }: { onOpen: (row: PurchaseListItem) => void; refreshSignal?: number }) {
  const insets = useSafeAreaInsets();
  const { handleError } = useAuth();
  const [search, setSearch] = useState("");
  const debounced = useDebounced(search, 300);
  const [kind, setKind] = useState<PurchaseKind | "">("");
  const [paymentStatus, setPaymentStatus] = useState<PurchasePaymentStatus | "">("");
  const [supplierId, setSupplierId] = useState<number | null>(null);
  const [dateFrom, setDateFrom] = useState("");
  const [dateTo, setDateTo] = useState("");
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [suppliers, setSuppliers] = useState<SupplierOption[]>([]);
  const [summary, setSummary] = useState<{ month_purchases: number; payable: number; overdue_amount: number } | null>(null);
  const [summaryHidden, setSummaryHidden] = useState(false);

  useEffect(() => {
    let alive = true;
    void api
      .listSuppliers({ status: "active" })
      .then((res) => {
        if (!alive) return;
        const rows = normalizeSupplierListResponse(res);
        setSuppliers(rows.map(toSupplierOption));
      })
      .catch(() => {
        if (alive) setSuppliers([]);
      });
    return () => {
      alive = false;
    };
  }, []);

  const loadSummary = useCallback(async () => {
    if (summaryHidden) return;
    try {
      const res = await api.getPurchaseSummary();
      setSummary({
        month_purchases: Number(res.month_purchases ?? 0),
        payable: Number(res.payable ?? 0),
        overdue_amount: Number(res.overdue_amount ?? 0),
      });
    } catch (error) {
      const status = (error as { status?: number } | null)?.status;
      if (status === 403) {
        setSummaryHidden(true);
        return;
      }
      const view = await handleError(error);
      if (view.action === "pairing" || view.action === "reenterKey" || view.action === "clearSession") return;
      setSummaryHidden(true);
    }
  }, [handleError, summaryHidden]);

  useEffect(() => {
    void loadSummary();
  }, [loadSummary]);

  const filters: PurchaseListFilters = {
    search: debounced,
    kind,
    payment_status: paymentStatus,
    supplier_id: supplierId,
    date_from: dateFrom,
    date_to: dateTo,
  };

  const fetchPage = useCallback(
    (page: number) => api.listPurchases(buildPurchaseListParams(filters, page, PAGE_SIZE)),
    [debounced, kind, paymentStatus, supplierId, dateFrom, dateTo],
  );
  const list = usePagedList<PurchaseListItem>(fetchPage, { cacheKey: `purchases:${debounced}:${kind}:${paymentStatus}:${supplierId ?? ""}:${dateFrom ?? ""}:${dateTo ?? ""}` });
  useEffect(() => {
    if (refreshSignal > 0) list.refresh();
  }, [refreshSignal, list.refresh]);

  const activeTags: Array<{ key: string; label: string }> = [];
  if (kind) activeTags.push({ key: "kind", label: purchaseKindLabel(kind) });
  if (paymentStatus) activeTags.push({ key: "payment_status", label: paymentStatusLabel(paymentStatus) });
  if (supplierId) {
    const name = suppliers.find((s) => s.id === supplierId)?.name ?? "مورد";
    activeTags.push({ key: "supplier", label: name });
  }
  if (dateFrom.trim()) activeTags.push({ key: "date_from", label: `من ${dateFrom.trim()}` });
  if (dateTo.trim()) activeTags.push({ key: "date_to", label: `إلى ${dateTo.trim()}` });

  const clearTag = (key: string) => {
    if (key === "kind") setKind("");
    if (key === "payment_status") setPaymentStatus("");
    if (key === "supplier") setSupplierId(null);
    if (key === "date_from") setDateFrom("");
    if (key === "date_to") setDateTo("");
  };

  const clearAll = () => {
    setKind("");
    setPaymentStatus("");
    setSupplierId(null);
    setDateFrom("");
    setDateTo("");
  };

  const emptyMessage = debounced.trim() || hasActivePurchaseFilters(filters)
    ? "لا توجد نتائج مطابقة للبحث أو الفلاتر"
    : "لا توجد مشتريات بعد";

  const cells = summaryCells(summary);

  const renderItem = ({ item, index }: { item: PurchaseListItem; index: number }) => {
    const isVoid = item.status === "void";
    const remaining = typeof item.remaining === "number" ? item.remaining : null;
    const showRemaining = !isVoid && remaining !== null && remaining > 0;
    const returned = typeof item.returned === "number" ? item.returned : 0;
    return (
      <Pressable
        onPress={() => onOpen(item)}
        accessibilityRole="button"
        accessibilityLabel={`فتح فاتورة شراء رقم ${item.number}`}
        style={({ pressed }) => (pressed ? styles.rowPressed : null)}
      >
        <View style={[styles.row, index === 0 ? styles.rowFirst : null, isVoid ? styles.rowInactive : null]}>
          <View style={styles.iconTile}>
            <Icon name="truck" size={20} color={isVoid ? colors.gray : colors.brand} />
          </View>
          <View style={styles.rowBody}>
            <View style={styles.titleLine}>
              <AppText style={styles.rowTitle} numberOfLines={1}>{`فاتورة #${item.number}`}</AppText>
              {isVoid ? <StatusChip tone="canceled" label={purchaseStatusLabel(item.status)} /> : null}
            </View>
            <AppText style={styles.rowSecondary} numberOfLines={1}>
              {`${purchasePartyLabel(item)} · ${item.invoice_date ?? ""}`}
            </AppText>
            <AppText style={styles.rowSecondary} numberOfLines={1}>
              {`${purchaseKindLabel(item.kind)}${returned > 0 ? " · عليها مرتجع" : ""}`}
            </AppText>
          </View>
          <View style={styles.rowSide}>
            <AppText style={styles.rowValue} numberOfLines={1}>{moneyOrDash(item.total)}</AppText>
            {showRemaining ? (
              <AppText style={styles.remainingValue} numberOfLines={1}>{`الباقي ${moneyOrDash(remaining)}`}</AppText>
            ) : null}
            {!isVoid ? <StatusChip tone={paymentStatusTone(item.payment_status)} label={paymentStatusLabel(item.payment_status)} /> : null}
          </View>
        </View>
      </Pressable>
    );
  };

  const header = (
    <View style={styles.headerWrap}>
      {!summaryHidden ? (
        <SummaryStrip
          cells={[
            { key: "month", label: "مشتريات الشهر", value: cells.monthPurchases, count: summary?.month_purchases, tone: colors.brand },
            { key: "payable", label: "المستحق للموردين", value: cells.payable, count: summary?.payable, tone: colors.amber },
            { key: "overdue", label: "المتأخر", value: cells.overdue, count: summary?.overdue_amount, tone: colors.red },
          ]}
        />
      ) : null}
      {list.initialLoading ? null : <ListCount text={purchaseCountLabel(list.total)} />}
    </View>
  );

  return (
    <View style={styles.root}>
      <View style={styles.top}>
        <SearchBar
          value={search}
          onChangeText={(v) => setSearch(v.slice(0, 40))}
          placeholder="ابحث برقم الفاتورة أو اسم المورد"
          onFilterPress={() => setFiltersOpen(true)}
        />
        <ActiveTags items={activeTags} onRemove={clearTag} />
        {list.error ? <ErrorBanner message={list.error} onPress={list.refresh} /> : null}
      </View>
      {list.revalidating ? <View style={styles.revalidateRow}><AppText style={styles.revalidateText}>{list.lastUpdatedAt ? `جارٍ التحديث... · ${cacheAgeLabel(list.lastUpdatedAt)}` : "جارٍ التحديث..."}</AppText></View> : null}
      <FlatList
        data={list.items}
        keyExtractor={(item) => String(item.id)}
        renderItem={renderItem}
        style={[styles.list, list.revalidating ? styles.listStale : null]}
        contentContainerStyle={{ paddingBottom: contentBottomPadding({ bottomInset: insets.bottom, fabHeight: FAB_OVERHANG }) }}
        ListHeaderComponent={header}
        showsVerticalScrollIndicator={false}
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode="on-drag"
        onEndReachedThreshold={0.4}
        onEndReached={list.loadMore}
        refreshControl={<RefreshControl refreshing={list.refreshing} onRefresh={list.refresh} colors={[colors.brand]} />}
        ListEmptyComponent={list.initialLoading ? <LoadingState variant="list" /> : list.error ? <View /> : <EmptyState message={emptyMessage} />}
        ListFooterComponent={list.loading && list.items.length > 0 && !list.revalidating ? <LoadingState label="جارٍ التحميل..." /> : undefined}
      />

      <BottomSheet visible={filtersOpen} onClose={() => setFiltersOpen(false)} title="فلترة المشتريات">
        <View style={styles.sheetBlock}>
          <AppText style={styles.sheetLabel}>النوع</AppText>
          <ChipWrap
            items={[{ key: "", label: "الكل" }, ...PURCHASE_KIND_OPTIONS]}
            selected={kind}
            onSelect={(key) => setKind((key as PurchaseKind | "") ?? "")}
          />
        </View>
        <View style={styles.sheetBlock}>
          <AppText style={styles.sheetLabel}>حالة السداد</AppText>
          <ChipWrap
            items={[{ key: "", label: "الكل" }, ...PURCHASE_PAYMENT_OPTIONS]}
            selected={paymentStatus}
            onSelect={(key) => setPaymentStatus((key as PurchasePaymentStatus | "") ?? "")}
          />
        </View>
        {suppliers.length > 0 ? (
          <View style={styles.sheetBlock}>
            <AppText style={styles.sheetLabel}>المورد</AppText>
            <ChipWrap
              items={[{ key: "", label: "الكل" }, ...suppliers.map((s) => ({ key: String(s.id), label: s.name }))]}
              selected={supplierId ? String(supplierId) : ""}
              onSelect={(key) => setSupplierId(key ? Number(key) : null)}
            />
          </View>
        ) : null}
        <Field label="من تاريخ" value={dateFrom} onChangeText={setDateFrom} placeholder="YYYY-MM-DD" />
        <Field label="إلى تاريخ" value={dateTo} onChangeText={setDateTo} placeholder="YYYY-MM-DD" />
        <View style={styles.sheetActions}>
          <Button label="مسح الفلاتر" tone="secondary" onPress={clearAll} />
          <Button label="تم" onPress={() => setFiltersOpen(false)} />
        </View>
      </BottomSheet>
    </View>
  );
}

function purchaseCountLabel(total: number): string {
  if (total === 1) return "فاتورة شراء واحدة";
  if (total === 2) return "فاتورتان";
  if (total >= 3 && total <= 10) return `${total} فواتير`;
  return `${total} فاتورة`;
}


const styles = StyleSheet.create({
  root: { flex: 1, width: "100%", maxWidth: 720, alignSelf: "center" },
  top: {
    gap: spacing.sm,
    paddingBottom: spacing.sm,
    paddingHorizontal: layout.screenPaddingHorizontal,
  },
  list: { flex: 1 },
  listStale: { opacity: 0.55 },
  revalidateRow: { paddingHorizontal: layout.screenPaddingHorizontal, paddingBottom: spacing.xs },
  revalidateText: { color: colors.muted, ...typeScale.caption },
  headerWrap: { gap: spacing.sm, paddingBottom: spacing.sm },
  iconTile: {
    width: 40,
    height: 40,
    borderRadius: 12,
    backgroundColor: colors.brandSoft,
    alignItems: "center",
    justifyContent: "center",
  },
  row: {
    flexDirection: "row",
    alignItems: "center",
    gap: spacing.md,
    backgroundColor: colors.white,
    paddingHorizontal: layout.screenPaddingHorizontal,
    paddingVertical: spacing.md,
    borderBottomWidth: 1,
    borderBottomColor: colors.lineSoft,
  },
  rowFirst: { borderTopWidth: 1, borderTopColor: colors.lineSoft },
  rowPressed: { backgroundColor: colors.brandSoft },
  rowInactive: { backgroundColor: colors.graySoft },
  rowBody: { flex: 1, gap: 2 },
  titleLine: { flexDirection: "row", alignItems: "center", gap: spacing.sm },
  rowTitle: { flexShrink: 1, color: colors.text, ...typeScale.section },
  rowSecondary: { color: colors.muted, ...typeScale.secondary },
  rowSide: { alignItems: "flex-end", gap: spacing.xs, maxWidth: "42%" },
  rowValue: { color: colors.navy, ...typeScale.label, fontWeight: "800" },
  remainingValue: { color: colors.red, ...typeScale.caption },
  sheetBlock: { gap: spacing.sm },
  sheetLabel: { color: colors.text, ...typeScale.label },
  sheetActions: { flexDirection: "row", gap: spacing.sm },
});
