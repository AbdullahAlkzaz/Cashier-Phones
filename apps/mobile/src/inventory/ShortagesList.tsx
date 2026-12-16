import { useCallback, useMemo, useState } from "react";
import { FlatList, Pressable, RefreshControl, Share, StyleSheet, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import {
  AppText,
  BottomSheet,
  Button,
  EmptyState,
  ErrorBanner,
  FilterChips,
  LoadingState,
  SearchBar,
  StatusChip,
} from "../components/ui";
import { Icon } from "../components/Icon";
import { api, type InventorySummary, type ShortageRow } from "../lib/api";
import { cacheAgeLabel } from "../lib/memoryCache";
import { FORBIDDEN_SCREEN_MESSAGE } from "../lib/errors";
import { useAuth } from "../state/AuthProvider";
import { toLatinDigits } from "../repairs/logic";
import { colors, contentBottomPadding, layout, radii, spacing, typeScale } from "../theme";
import { countLabel } from "./logic";
import { FAB_OVERHANG, ListCount, SummaryStrip } from "./parts";
import { useDebounced } from "./useDebounced";
import { usePagedList } from "./usePagedList";
import { FadeIn } from "../components/FadeIn";
import {
  buildWhatsAppShortageText,
  clampQty,
  clearShortageSelection,
  emptyShortageSelection,
  groupSelectedBySupplier,
  isShortageSelected,
  selectedQtyFor,
  selectedShortageCount,
  setShortageQty,
  shortageExportItems,
  toggleShortagePage,
  toggleShortageRow,
  type ShortageStatusFilter,
} from "./shortageLogic";
import { saveAndShareXlsx } from "../lib/download";
import { useFeedback } from "../ui/FeedbackProvider";

const PAGE_SIZE = 50;

const STATUS_FILTERS: Array<{ key: ShortageStatusFilter; label: string }> = [
  { key: "all", label: "الكل" },
  { key: "out", label: "نفد" },
  { key: "low", label: "منخفض" },
];

export function ShortagesList({
  summary,
  summaryLoading,
  summaryError,
  canViewCost,
  canExport,
  shopName,
  onReloadSummary,
}: {
  summary: InventorySummary | null;
  summaryLoading: boolean;
  summaryError: string | null;
  canViewCost: boolean;
  canExport: boolean;
  shopName?: string | null;
  onReloadSummary: () => void;
}) {
  const insets = useSafeAreaInsets();
  const { handleError } = useAuth();
  const feedback = useFeedback();
  const [search, setSearch] = useState("");
  const [status, setStatus] = useState<ShortageStatusFilter>("all");
  const [selection, setSelection] = useState(emptyShortageSelection());
  const [groupsOpen, setGroupsOpen] = useState(false);
  const [busyExport, setBusyExport] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);
  const debounced = useDebounced(toLatinDigits(search.trim()), 300);

  const [serverCounts, setServerCounts] = useState<{ out: number; low: number }>({ out: 0, low: 0 });

  const fetchPage = useCallback(
    async (page: number) => {
      const res = await api.listShortages({ search: debounced, status, page, page_size: PAGE_SIZE });
      setServerCounts({ out: res.out_count ?? 0, low: res.low_count ?? 0 });
      return { items: res.items, total: res.total };
    },
    [debounced, status],
  );
  const paged = usePagedList<ShortageRow>(fetchPage, {
    cacheKey: `shortages:${debounced}:${status}`,
  });

  const selectedCount = selectedShortageCount(selection);
  const groups = useMemo(() => groupSelectedBySupplier(selection), [selection]);

  const onShareWhatsApp = useCallback(async () => {
    if (selectedCount === 0) {
      setActionError("حدد صنفًا واحدًا على الأقل");
      return;
    }
    setActionError(null);
    const text = buildWhatsAppShortageText({ shopName, selection });
    try {
      await Share.share({ message: text });
    } catch (err) {
      const view = await handleError(err);
      if (view.action === "pairing" || view.action === "reenterKey" || view.action === "clearSession") return;
      if (view.message !== FORBIDDEN_SCREEN_MESSAGE) setActionError(view.message);
    }
  }, [handleError, selectedCount, selection, shopName]);

  const onExport = useCallback(async () => {
    if (!canExport) return;
    if (selectedCount === 0) {
      setActionError("حدد صنفًا واحدًا على الأقل");
      return;
    }
    setActionError(null);
    setBusyExport(true);
    try {
      const result = await api.exportShortages({
        items: shortageExportItems(selection),
        include_last_cost: canViewCost,
      });
      await saveAndShareXlsx({
        bytes: result.bytes,
        filename: result.filename ?? "النواقص.xlsx",
        dialogTitle: "مشاركة النواقص",
      });
      feedback.toast({ message: "تم تجهيز ملف النواقص", tone: "success" });
    } catch (err) {
      const view = await handleError(err);
      if (view.action === "pairing" || view.action === "reenterKey" || view.action === "clearSession") return;
      if (view.message !== FORBIDDEN_SCREEN_MESSAGE) setActionError(view.message);
    } finally {
      setBusyExport(false);
    }
  }, [canExport, canViewCost, feedback, handleError, selectedCount, selection]);

  const failedSummary = summaryError !== null;
  const outCount = serverCounts.out || (summary?.out_of_stock_products ?? 0);
  const lowCount = serverCounts.low || (summary?.low_stock_products ?? 0);

  const renderItem = ({ item, index }: { item: ShortageRow; index: number }) => {
    const selected = isShortageSelected(selection, item.product_id);
    const qty = selectedQtyFor(selection, item);
    const supplier = (item.saved_supplier_name ?? item.last_supplier_name)?.trim() || "بدون مورد";
    const statusChip = item.status === "out"
      ? { tone: "out" as const, label: "نفد" }
      : item.status === "manual"
        ? { tone: "in_progress" as const, label: "محفوظ" }
        : { tone: "low" as const, label: "منخفض" };
    return (
      <Pressable
        onPress={() => {
          setActionError(null);
          setSelection((cur) => toggleShortageRow(cur, item, !selected));
        }}
        accessibilityRole="checkbox"
        accessibilityState={{ checked: selected }}
        style={[styles.row, index === 0 ? styles.rowFirst : null, selected ? styles.rowSelected : null]}
      >
        <View style={styles.checkCol}>
          <View style={[styles.check, selected ? styles.checkOn : null]}>
            {selected ? <Icon name="check" size={14} color={colors.white} /> : null}
          </View>
        </View>
        <View style={styles.rowBody}>
          <View style={styles.titleLine}>
            <AppText style={styles.rowTitle} numberOfLines={1}>{item.name}</AppText>
            <StatusChip tone={statusChip.tone} label={statusChip.label} />
          </View>
          <AppText style={styles.meta} numberOfLines={1}>
            الرصيد: {item.current_qty} · الحد: {item.min_qty}
          </AppText>
          <AppText style={styles.meta} numberOfLines={1}>آخر مورد: {supplier}</AppText>
        </View>
        <View style={styles.qtyCol}>
          <AppText style={styles.qtyLabel}>الكمية</AppText>
          <View style={styles.stepper}>
            <Pressable
              onPress={() => {
                if (!selected) setSelection((cur) => toggleShortageRow(cur, item, true));
                setSelection((cur) => setShortageQty(cur, item, clampQty(qty - 1)));
              }}
              accessibilityRole="button"
              accessibilityLabel={`تقليل كمية ${item.name}`}
              style={styles.stepBtn}
            >
              <Icon name="minus" size={16} color={colors.navy} />
            </Pressable>
            <AppText style={styles.qtyValue}>{qty}</AppText>
            <Pressable
              onPress={() => {
                if (!selected) setSelection((cur) => toggleShortageRow(cur, item, true));
                setSelection((cur) => setShortageQty(cur, item, clampQty(qty + 1)));
              }}
              accessibilityRole="button"
              accessibilityLabel={`زيادة كمية ${item.name}`}
              style={styles.stepBtn}
            >
              <Icon name="plus" size={16} color={colors.navy} />
            </Pressable>
          </View>
        </View>
      </Pressable>
    );
  };

  const header = (
    <View style={styles.listHeader}>
      <SummaryStrip
        cells={[
          {
            key: "out",
            label: "منتهي",
            value: countLabel(outCount, summaryLoading && outCount === 0, failedSummary),
            count: outCount,
            tone: colors.red,
            selected: status === "out",
            onPress: () => setStatus((cur) => (cur === "out" ? "all" : "out")),
          },
          {
            key: "low",
            label: "قارب يخلص",
            value: countLabel(lowCount, summaryLoading && lowCount === 0, failedSummary),
            count: lowCount,
            tone: colors.amber,
            selected: status === "low",
            onPress: () => setStatus((cur) => (cur === "low" ? "all" : "low")),
          },
          {
            key: "selected",
            label: "محدد",
            value: String(selectedCount),
            count: selectedCount,
            tone: colors.brand,
          },
        ]}
        error={summaryError}
        onRetry={onReloadSummary}
      />
      {paged.error ? <ErrorBanner message={paged.error} onPress={() => paged.setError(null)} /> : null}
      {actionError ? <ErrorBanner message={actionError} onPress={() => setActionError(null)} /> : null}
      <View style={styles.actionsRow}>
        <View style={styles.actionBtn}>
          <Button
            label="حسب المورد"
            tone="secondary"
            icon="users"
            onPress={() => setGroupsOpen(true)}
            disabled={selectedCount === 0}
          />
        </View>
        <View style={styles.actionBtn}>
          <Button
            label="واتساب"
            tone="secondary"
            icon="share-2"
            onPress={() => void onShareWhatsApp()}
            disabled={selectedCount === 0}
          />
        </View>
      </View>
      <View style={styles.actionsRow}>
        {canExport ? (
          <View style={styles.actionBtnWide}>
            <Button
              label={busyExport ? "جارٍ التصدير..." : "تصدير Excel ومشاركته"}
              tone="primary"
              icon="download"
              onPress={() => void onExport()}
              disabled={selectedCount === 0 || busyExport}
              loading={busyExport}
            />
          </View>
        ) : null}
        {selectedCount > 0 ? (
          <View style={styles.actionBtn}>
            <Button
              label="مسح التحديد"
              tone="quiet"
              onPress={() => setSelection(clearShortageSelection())}
            />
          </View>
        ) : null}
      </View>
      {paged.lastUpdatedAt ? (
        <AppText style={styles.updated}>آخر تحديث: {cacheAgeLabel(paged.lastUpdatedAt, Date.now())}</AppText>
      ) : null}
      {paged.revalidating ? <AppText style={styles.updated}>جارٍ تحديث القائمة...</AppText> : null}
      <ListCount text={`${paged.total} صنف ناقص`} />
    </View>
  );

  return (
    <View style={styles.root}>
      <View style={styles.top}>
        <SearchBar value={search} onChangeText={setSearch} placeholder="بحث باسم الصنف أو الباركود" />
        <FilterChips
          items={STATUS_FILTERS}
          selected={status}
          onSelect={(key) => setStatus(key as ShortageStatusFilter)}
        />
      </View>

      {paged.initialLoading ? <LoadingState variant="list" /> : null}

      {!paged.initialLoading ? (
        <FlatList
          data={paged.items}
          keyExtractor={(item) => String(item.product_id)}
          renderItem={({ item, index }) => <FadeIn delayMs={Math.min(index, 6) * 20}>{renderItem({ item, index })}</FadeIn>}
          ListHeaderComponent={header}
          ListEmptyComponent={<EmptyState message={search.trim() || status !== "all" ? "لا توجد نتائج مطابقة" : "لا توجد نواقص حالياً"} />}
          refreshControl={<RefreshControl refreshing={paged.refreshing} onRefresh={() => { void paged.refresh(); onReloadSummary(); }} />}
          onEndReached={paged.loadMore}
          onEndReachedThreshold={0.4}
          contentContainerStyle={{ paddingBottom: contentBottomPadding({ bottomInset: insets.bottom, fabHeight: FAB_OVERHANG }) }}
          style={paged.revalidating ? styles.dimmed : undefined}
        />
      ) : null}

      <BottomSheet visible={groupsOpen} onClose={() => setGroupsOpen(false)} title="النواقص حسب المورد">
        {groups.length === 0 ? <EmptyState message="لم تحدد أي أصناف بعد" /> : null}
        {groups.map((group) => (
          <View key={group.key} style={styles.groupCard}>
            <View style={styles.groupHeader}>
              <AppText style={styles.groupTitle}>{group.label}</AppText>
              <StatusChip tone="in_progress" label={`${group.items.length} صنف`} />
            </View>
            {group.items.map((item) => (
              <View key={item.product_id} style={styles.groupRow}>
                <AppText style={styles.groupItem} numberOfLines={1}>{item.name}</AppText>
                <AppText style={styles.groupQty}>× {item.qty_requested}</AppText>
              </View>
            ))}
          </View>
        ))}
      </BottomSheet>
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: "transparent" },
  top: { paddingHorizontal: layout.screenPaddingHorizontal, gap: spacing.sm, paddingBottom: spacing.sm },
  listHeader: { paddingTop: spacing.xs, paddingBottom: spacing.sm, gap: spacing.sm },
  actionsRow: {
    flexDirection: "row",
    gap: spacing.sm,
    paddingHorizontal: layout.screenPaddingHorizontal,
  },
  actionBtn: { flex: 1 },
  actionBtnWide: { flex: 2 },
  updated: { color: colors.muted, ...typeScale.caption, paddingHorizontal: layout.screenPaddingHorizontal },
  dimmed: { opacity: 0.75 },
  row: {
    flexDirection: "row",
    alignItems: "center",
    gap: spacing.sm,
    backgroundColor: colors.white,
    paddingHorizontal: layout.screenPaddingHorizontal,
    paddingVertical: spacing.md,
    borderBottomWidth: 1,
    borderBottomColor: colors.lineSoft,
  },
  rowFirst: { borderTopWidth: 1, borderTopColor: colors.lineSoft },
  rowSelected: { backgroundColor: colors.brandSoft },
  checkCol: { width: 28, alignItems: "center" },
  check: {
    width: 22,
    height: 22,
    borderRadius: 6,
    borderWidth: 1.5,
    borderColor: colors.line,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: colors.white,
  },
  checkOn: { backgroundColor: colors.brand, borderColor: colors.brand },
  rowBody: { flex: 1, gap: 2 },
  titleLine: { flexDirection: "row", alignItems: "center", gap: spacing.sm },
  rowTitle: { flex: 1, color: colors.text, ...typeScale.section },
  meta: { color: colors.muted, ...typeScale.secondary },
  qtyCol: { alignItems: "center", gap: 4, minWidth: 112 },
  qtyLabel: { color: colors.muted, ...typeScale.caption },
  stepper: { flexDirection: "row", alignItems: "center", gap: spacing.xs },
  qtyValue: { minWidth: 28, textAlign: "center", color: colors.navy, ...typeScale.label, fontWeight: "800" },
  stepBtn: {
    width: 44,
    height: 44,
    borderRadius: radii.pill,
    borderWidth: 1,
    borderColor: colors.line,
    backgroundColor: colors.white,
    alignItems: "center",
    justifyContent: "center",
  },
  groupCard: {
    backgroundColor: colors.graySoft,
    borderRadius: radii.card,
    padding: spacing.md,
    gap: spacing.sm,
    borderWidth: 1,
    borderColor: colors.lineSoft,
  },
  groupHeader: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: spacing.sm },
  groupTitle: { color: colors.text, ...typeScale.section, fontWeight: "800" },
  groupRow: { flexDirection: "row", alignItems: "center", gap: spacing.sm },
  groupItem: { flex: 1, color: colors.text, ...typeScale.body },
  groupQty: { color: colors.navy, ...typeScale.label, fontWeight: "800" },
});
