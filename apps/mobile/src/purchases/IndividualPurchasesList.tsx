import { useCallback, useEffect, useState } from "react";
import { FlatList, Pressable, RefreshControl, StyleSheet, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { Icon } from "../components/Icon";
import { AppText, EmptyState, ErrorBanner, LoadingState, SearchBar, StatusChip } from "../components/ui";
import { api, type IndividualPurchaseListItem } from "../lib/api";
import { cacheAgeLabel } from "../lib/memoryCache";
import { colors, contentBottomPadding, layout, spacing, typeScale } from "../theme";
import { usePagedList } from "../inventory/usePagedList";
import { FAB_OVERHANG, ListCount } from "../inventory/parts";
import { useDebounced } from "../inventory/useDebounced";
import { buildIndividualListParams, moneyOrDash, paymentStatusLabel, paymentStatusTone } from "./logic";

const PAGE_SIZE = 20;

export function IndividualPurchasesList({
  onOpen,
  refreshSignal = 0,
}: {
  onOpen: (row: IndividualPurchaseListItem) => void;
  refreshSignal?: number;
}) {
  const insets = useSafeAreaInsets();
  const [search, setSearch] = useState("");
  const debounced = useDebounced(search, 300);

  const fetchPage = useCallback(
    (page: number) => api.listIndividualPurchases(buildIndividualListParams(debounced, page, PAGE_SIZE)),
    [debounced],
  );
  const list = usePagedList<IndividualPurchaseListItem>(fetchPage, { cacheKey: `individual-purchases:${debounced}` });
  useEffect(() => {
    if (refreshSignal > 0) list.refresh();
  }, [refreshSignal, list.refresh]);

  const emptyMessage = debounced.trim()
    ? "لا توجد نتائج مطابقة للبحث"
    : "لا توجد مشتريات من أفراد بعد";

  const renderItem = ({ item, index }: { item: IndividualPurchaseListItem; index: number }) => {
    const isVoid = item.status === "void";
    const remaining = typeof item.remaining === "number" ? item.remaining : null;
    const showRemaining = !isVoid && remaining !== null && remaining > 0;
    const name = item.seller_name?.trim() || "فرد";
    return (
      <Pressable
        onPress={() => onOpen(item)}
        accessibilityRole="button"
        accessibilityLabel={`فتح فاتورة فرد ${name}`}
        style={({ pressed }) => (pressed ? styles.rowPressed : null)}
      >
        <View style={[styles.row, index === 0 ? styles.rowFirst : null, isVoid ? styles.rowInactive : null]}>
          <View style={styles.iconTile}>
            <Icon name="user" size={20} color={isVoid ? colors.gray : colors.brand} />
          </View>
          <View style={styles.rowBody}>
            <View style={styles.titleLine}>
              <AppText style={styles.rowTitle} numberOfLines={1}>{name}</AppText>
              {isVoid ? <StatusChip tone="canceled" label="ملغية" /> : null}
            </View>
            <AppText style={styles.rowSecondary} numberOfLines={1}>
              {[item.seller_phone, item.national_id_masked].filter(Boolean).join(" · ") || "—"}
            </AppText>
            <AppText style={styles.rowSecondary} numberOfLines={1}>
              {item.devices?.trim() || `فاتورة #${item.number} · ${item.invoice_date ?? ""}`}
            </AppText>
          </View>
          <View style={styles.rowSide}>
            <AppText style={styles.rowValue} numberOfLines={1}>{moneyOrDash(item.total)}</AppText>
            {showRemaining ? <AppText style={styles.remainingValue} numberOfLines={1}>{`الباقي ${moneyOrDash(remaining)}`}</AppText> : null}
            {!isVoid ? <StatusChip tone={paymentStatusTone(item.payment_status)} label={paymentStatusLabel(item.payment_status)} /> : null}
          </View>
        </View>
      </Pressable>
    );
  };

  return (
    <View style={styles.root}>
      <View style={styles.top}>
        <SearchBar
          value={search}
          onChangeText={(v) => setSearch(v.slice(0, 60))}
          placeholder="ابحث بالاسم أو التليفون أو الرقم القومي أو IMEI"
        />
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

function countLabel(total: number): string {
  if (total === 1) return "فاتورة واحدة";
  if (total === 2) return "فاتورتان";
  if (total >= 3 && total <= 10) return `${total} فواتير`;
  return `${total} فاتورة`;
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
  rowInactive: { backgroundColor: colors.graySoft },
  rowBody: { flex: 1, gap: 2 },
  titleLine: { flexDirection: "row", alignItems: "center", gap: spacing.sm },
  rowTitle: { flexShrink: 1, color: colors.text, ...typeScale.section },
  rowSecondary: { color: colors.muted, ...typeScale.secondary },
  rowSide: { alignItems: "flex-end", gap: spacing.xs, maxWidth: "42%" },
  rowValue: { color: colors.navy, ...typeScale.label, fontWeight: "800" },
  remainingValue: { color: colors.red, ...typeScale.caption },
});
