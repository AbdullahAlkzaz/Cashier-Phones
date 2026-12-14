import { formatEGP } from "@cashier/shared";
import { useCallback, useEffect, useRef, useState } from "react";
import { BackHandler, FlatList, Pressable, RefreshControl, StyleSheet, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { Icon } from "../components/Icon";
import {
  AppBar,
  AppText,
  EmptyState,
  ErrorBanner,
  LoadingState,
  Screen,
  SearchBar,
  SectionHeader,
  StatusChip,
} from "../components/ui";
import { api, type PurchaseReturnDetail, type PurchaseReturnListItem } from "../lib/api";
import { cacheAgeLabel } from "../lib/memoryCache";
import { useAuth } from "../state/AuthProvider";
import { colors, contentBottomPadding, layout, spacing, typeScale } from "../theme";
import { usePagedList } from "../inventory/usePagedList";
import { FAB_OVERHANG, ListCount } from "../inventory/parts";
import { useDebounced } from "../inventory/useDebounced";
import { moneyOrDash, normalizePurchaseSearch } from "./logic";

const PAGE_SIZE = 20;

export function PurchaseReturnsList({
  onOpen,
  refreshSignal = 0,
}: {
  onOpen: (row: PurchaseReturnListItem) => void;
  refreshSignal?: number;
}) {
  const insets = useSafeAreaInsets();
  const [search, setSearch] = useState("");
  const debounced = useDebounced(search, 300);

  const fetchPage = useCallback((page: number) => {
    const normalized = normalizePurchaseSearch(debounced, 40);
    return api.listPurchaseReturns({
      ...(normalized ? { search: normalized } : {}),
      page,
      page_size: PAGE_SIZE,
    });
  }, [debounced]);
  const list = usePagedList<PurchaseReturnListItem>(fetchPage, { cacheKey: `purchase-returns:${debounced}` });
  useEffect(() => {
    if (refreshSignal > 0) list.refresh();
  }, [refreshSignal, list.refresh]);

  const emptyMessage = debounced.trim()
    ? "لا توجد نتائج لرقم المرتجع ده"
    : "لا توجد مرتجعات شراء بعد";

  const renderItem = ({ item, index }: { item: PurchaseReturnListItem; index: number }) => (
    <Pressable
      onPress={() => onOpen(item)}
      accessibilityRole="button"
      accessibilityLabel={`فتح مرتجع شراء رقم ${item.number}`}
      style={({ pressed }) => (pressed ? styles.rowPressed : null)}
    >
      <View style={[styles.row, index === 0 ? styles.rowFirst : null]}>
        <View style={styles.iconTile}>
          <Icon name="rotate-ccw" size={20} color={colors.brand} />
        </View>
        <View style={styles.rowBody}>
          <AppText style={styles.rowTitle} numberOfLines={1}>{`مرتجع #${item.number}`}</AppText>
          <AppText style={styles.rowSecondary} numberOfLines={1}>
            {`فاتورة #${item.invoice_number ?? "—"}${item.supplier_name ? ` · ${item.supplier_name}` : ""}`}
          </AppText>
          <AppText style={styles.rowSecondary} numberOfLines={1}>{item.return_date ?? ""}</AppText>
        </View>
        <View style={styles.rowSide}>
          <AppText style={styles.rowValue} numberOfLines={1}>{moneyOrDash(item.total_refund)}</AppText>
          <StatusChip tone="in_progress" label="مرتجع شراء" />
        </View>
      </View>
    </Pressable>
  );

  return (
    <View style={styles.root}>
      <View style={styles.top}>
        <SearchBar value={search} onChangeText={(v) => setSearch(v.slice(0, 40))} placeholder="رقم المرتجع" />
        {list.error ? <ErrorBanner message={list.error} onPress={list.refresh} /> : null}
      </View>
      {list.revalidating ? <View style={styles.revalidateRow}><AppText style={styles.revalidateText}>{list.lastUpdatedAt ? `جارٍ التحديث... · ${cacheAgeLabel(list.lastUpdatedAt)}` : "جارٍ التحديث..."}</AppText></View> : null}
      <FlatList
        data={list.items}
        keyExtractor={(item) => String(item.id)}
        renderItem={renderItem}
        style={[styles.list, list.revalidating ? styles.listStale : null]}
        contentContainerStyle={{ paddingBottom: contentBottomPadding({ bottomInset: insets.bottom, fabHeight: FAB_OVERHANG }) }}
        ListHeaderComponent={list.initialLoading ? undefined : <ListCount text={countLabel(list.total)} />}
        showsVerticalScrollIndicator={false}
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode="on-drag"
        onEndReachedThreshold={0.4}
        onEndReached={list.loadMore}
        refreshControl={<RefreshControl refreshing={list.refreshing} onRefresh={list.refresh} colors={[colors.brand]} />}
        ListEmptyComponent={list.initialLoading ? <LoadingState variant="list" /> : list.error ? <View /> : <EmptyState message={emptyMessage} />}
        ListFooterComponent={list.loading && list.items.length > 0 && !list.revalidating ? <LoadingState label="جارٍ التحميل..." /> : undefined}
      />
    </View>
  );
}

export function PurchaseReturnDetails({
  id,
  initialRow,
  onBack,
}: {
  id: number;
  initialRow: PurchaseReturnListItem | null;
  onBack: () => void;
}) {
  const { handleError } = useAuth();
  const [detail, setDetail] = useState<PurchaseReturnDetail | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const alive = useRef(true);

  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);

  useEffect(() => {
    const sub = BackHandler.addEventListener("hardwareBackPress", () => {
      onBack();
      return true;
    });
    return () => sub.remove();
  }, [onBack]);

  const load = useCallback(async () => {
    try {
      const result = await api.getPurchaseReturn(id);
      if (!alive.current) return;
      setDetail(result);
      setError(null);
    } catch (apiError) {
      const view = await handleError(apiError);
      if (!alive.current) return;
      if (view.action === "pairing" || view.action === "reenterKey" || view.action === "clearSession") return;
      setError(view.message);
    }
  }, [handleError, id]);

  useEffect(() => {
    void load();
  }, [load]);

  const onRefresh = useCallback(async () => {
    setRefreshing(true);
    await load();
    if (alive.current) setRefreshing(false);
  }, [load]);

  if (!detail) {
    return (
      <Screen header={<AppBar title="مرتجع شراء" onBack={onBack} />}>
        {error ? <ErrorBanner message={error} /> : <LoadingState variant="details" />}
      </Screen>
    );
  }

  const cashRefund = initialRow ? initialRow.cash_refund : Math.max(0, detail.total_refund - detail.debt_reduction);
  const items = detail.items ?? [];

  return (
    <Screen
      header={<AppBar title={`مرتجع شراء #${detail.number}`} onBack={onBack} />}
      refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => void onRefresh()} colors={[colors.brand]} />}
    >
      {error ? <ErrorBanner message={error} /> : null}

      <View style={styles.hero}>
        <View style={styles.heroTop}>
          <AppText style={styles.heroLabel}>إجمالي المرتجع</AppText>
          <AppText style={styles.heroDate}>{detail.return_date ?? ""}</AppText>
        </View>
        <AppText style={styles.heroTotal} numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.65}>
          {formatEGP(detail.total_refund)}
        </AppText>
        <View style={styles.heroBottom}>
          <AppText style={styles.heroPartyName} numberOfLines={1}>
            {`فاتورة #${detail.invoice_number ?? "—"}${detail.supplier_name ? ` · ${detail.supplier_name}` : ""}`}
          </AppText>
        </View>
      </View>

      <View style={styles.section}>
        <SectionHeader title="التفاصيل" />
        <Line label="التاريخ" value={detail.return_date ?? "—"} />
        <Line label="الفاتورة الأصلية" value={detail.invoice_number ? `#${detail.invoice_number}` : "—"} />
        <Line label="المورد" value={detail.supplier_name?.trim() || "—"} />
        <Line label="السبب" value={detail.reason?.trim() || "—"} last />
      </View>

      <View style={styles.section}>
        <SectionHeader title={`الأصناف (${items.length})`} />
        {items.length === 0 ? (
          <AppText style={styles.muted}>لا توجد أصناف</AppText>
        ) : (
          items.map((item, index) => {
            const name = item.product_name || [item.phone_brand, item.phone_model].filter(Boolean).join(" ") || "صنف";
            return (
              <View key={item.id} style={[styles.itemRow, index === items.length - 1 ? styles.rowLast : null]}>
                <View style={styles.itemBody}>
                  <AppText style={styles.itemName} numberOfLines={2}>{name}</AppText>
                  <AppText style={styles.itemMeta} numberOfLines={1}>
                    {item.qty} × {formatEGP(item.unit_cost)}
                    {item.imei ? ` · IMEI ${item.imei}` : ""}
                  </AppText>
                </View>
                <AppText style={styles.itemTotal}>{formatEGP(item.line_total)}</AppText>
              </View>
            );
          })
        )}
      </View>

      <View style={styles.section}>
        <SectionHeader title="المبالغ" />
        <Line label="إجمالي المرتجع" value={formatEGP(detail.total_refund)} />
        <Line label="المخصوم من الباقي على المحل" value={formatEGP(detail.debt_reduction)} />
        <Line label="المسترد نقدًا" value={formatEGP(cashRefund)} last />
      </View>
    </Screen>
  );
}

function Line({ label, value, last = false }: { label: string; value: string; last?: boolean }) {
  return (
    <View style={[styles.lineRow, last ? styles.rowLast : null]}>
      <AppText style={styles.lineLabel}>{label}</AppText>
      <AppText style={styles.lineValue} numberOfLines={2}>{value}</AppText>
    </View>
  );
}

function countLabel(total: number): string {
  if (total === 1) return "مرتجع واحد";
  if (total === 2) return "مرتجعان";
  if (total >= 3 && total <= 10) return `${total} مرتجعات`;
  return `${total} مرتجع`;
}

const styles = StyleSheet.create({
  root: { flex: 1, width: "100%", maxWidth: 720, alignSelf: "center" },
  top: { gap: spacing.sm, paddingBottom: spacing.sm, paddingHorizontal: layout.screenPaddingHorizontal },
  list: { flex: 1 },
  listStale: { opacity: 0.55 },
  revalidateRow: { paddingHorizontal: layout.screenPaddingHorizontal, paddingBottom: spacing.xs },
  revalidateText: { color: colors.muted, ...typeScale.caption },
  iconTile: { width: 40, height: 40, borderRadius: 12, backgroundColor: colors.brandSoft, alignItems: "center", justifyContent: "center" },
  row: { flexDirection: "row", alignItems: "center", gap: spacing.md, backgroundColor: colors.white, paddingHorizontal: layout.screenPaddingHorizontal, paddingVertical: spacing.md, borderBottomWidth: 1, borderBottomColor: colors.lineSoft },
  rowFirst: { borderTopWidth: 1, borderTopColor: colors.lineSoft },
  rowPressed: { backgroundColor: colors.brandSoft },
  rowBody: { flex: 1, gap: 2 },
  rowTitle: { color: colors.text, ...typeScale.section },
  rowSecondary: { color: colors.muted, ...typeScale.secondary },
  rowSide: { alignItems: "flex-end", gap: spacing.xs, maxWidth: "42%" },
  rowValue: { color: colors.navy, ...typeScale.label, fontWeight: "800" },
  hero: { backgroundColor: colors.white, borderWidth: 1, borderColor: colors.lineSoft, borderRadius: 16, padding: spacing.lg, gap: spacing.sm },
  heroTop: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: spacing.md },
  heroLabel: { color: colors.muted, ...typeScale.label },
  heroDate: { color: colors.muted, ...typeScale.caption },
  heroTotal: { color: colors.navy, ...typeScale.header, fontSize: 28, lineHeight: 36 },
  heroBottom: { borderTopWidth: 1, borderTopColor: colors.lineSoft, paddingTop: spacing.sm },
  heroPartyName: { color: colors.text, ...typeScale.section },
  section: { gap: spacing.xs, backgroundColor: colors.white },
  lineRow: { flexDirection: "row", alignItems: "flex-start", justifyContent: "space-between", gap: spacing.md, paddingVertical: spacing.sm, borderBottomWidth: 1, borderBottomColor: colors.lineSoft },
  rowLast: { borderBottomWidth: 0 },
  lineLabel: { color: colors.muted, ...typeScale.secondary },
  lineValue: { flexShrink: 1, color: colors.text, ...typeScale.label },
  itemRow: { flexDirection: "row", alignItems: "flex-start", justifyContent: "space-between", gap: spacing.md, paddingVertical: spacing.sm, borderBottomWidth: 1, borderBottomColor: colors.lineSoft },
  itemBody: { flex: 1, gap: 2 },
  itemName: { color: colors.text, ...typeScale.label },
  itemMeta: { color: colors.muted, ...typeScale.secondary },
  itemTotal: { color: colors.navy, ...typeScale.label, fontWeight: "700" },
  muted: { color: colors.muted, ...typeScale.secondary, paddingVertical: spacing.sm },
});
