import { formatEGP } from "@cashier/shared";
import { useCallback, useEffect, useRef, useState } from "react";
import { FlatList, Pressable, RefreshControl, StyleSheet, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { Icon } from "../components/Icon";
import {
  AppText,
  EmptyState,
  ErrorBanner,
  FilterChips,
  LoadingState,
  SearchBar,
} from "../components/ui";
import { api, type SaleListItem } from "../lib/api";
import { cacheAgeLabel } from "../lib/memoryCache";
import { useAuth } from "../state/AuthProvider";
import { colors, contentBottomPadding, layout, radii, spacing, typeScale } from "../theme";
import { toLatinDigits } from "../repairs/logic";
import { FAB_OVERHANG, InventoryRow, ListCount, SummaryStrip } from "../inventory/parts";
import {
  SALE_FILTERS,
  customerLabel,
  hasMorePages,
  invoiceChips,
  invoiceDay,
  type SaleReturnFilter,
} from "./invoices";
import { useSalesCart } from "./SalesCartContext";
import { FadeIn } from "../components/FadeIn";

const PAGE_SIZE = 20;

function useDebounced(value: string, ms: number): string {
  const [debounced, setDebounced] = useState(value);
  useEffect(() => {
    const timer = setTimeout(() => setDebounced(value), ms);
    return () => clearTimeout(timer);
  }, [value, ms]);
  return debounced;
}

function invoiceCountLabel(total: number, loading: boolean): string {
  if (loading && total === 0) return "—";
  if (total === 1) return "فاتورة واحدة";
  if (total === 2) return "فاتورتان";
  return `${total} فاتورة`;
}

export function SalesList({
  onOpen,
  onResume,
}: {
  onOpen: (id: number) => void;
  onResume: () => void;
}) {
  const { handleError } = useAuth();
  const cart = useSalesCart();
  const insets = useSafeAreaInsets();
  const [search, setSearch] = useState("");
  const debounced = useDebounced(toLatinDigits(search.trim()), 300);
  const [filter, setFilter] = useState<SaleReturnFilter>("all");
  const [items, setItems] = useState<SaleListItem[]>([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [version, setVersion] = useState(0);
  const pageRef = useRef(1);
  const busy = useRef(false);
  // A newer search or filter makes older answers irrelevant.
  const seq = useRef(0);

  const load = useCallback(
    async (page: number) => {
      if (page > 1 && busy.current) return;
      busy.current = true;
      const mine = (seq.current += 1);
      setLoading(true);
      setError(null);
      try {
        const result = await api.listSales({
          search: debounced,
          return_filter: filter,
          page,
          page_size: PAGE_SIZE,
        });
        if (mine !== seq.current) return;
        pageRef.current = page;
        setTotal(result.total);
        setItems((current) => (page === 1 ? result.items : [...current, ...result.items]));
      } catch (apiError) {
        const view = await handleError(apiError);
        if (mine !== seq.current) return;
        if (view.action === "pairing" || view.action === "reenterKey" || view.action === "clearSession")
          return;
        setError(view.message);
      } finally {
        if (mine === seq.current) {
          busy.current = false;
          setLoading(false);
          setRefreshing(false);
        }
      }
    },
    [debounced, filter, handleError],
  );

  useEffect(() => {
    void load(1);
  }, [load, version]);

  const renderItem = ({ item, index }: { item: SaleListItem; index: number }) => {
    const chips = invoiceChips(item);
    const status = chips[0];
    return (
      <FadeIn delayMs={index < 6 ? index * 30 : 0}>
      <InventoryRow
        first={index === 0}
        leading={
          <View style={styles.iconTile}>
            <Icon name="receipt" size={20} color={colors.brand} />
          </View>
        }
        title={`فاتورة #${item.number}`}
        subtitle={`${customerLabel(item.customer_name)} · ${invoiceDay(item.invoice_date)}`}
        value={formatEGP(item.total)}
        status={status ? { tone: status.tone, label: status.label } : null}
        inactive={item.status === "void"}
        onPress={() => onOpen(item.id)}
        accessibilityLabel={`فاتورة رقم ${item.number}`}
      />
      </FadeIn>
    );
  };

  const initialLoading = loading && items.length === 0;
  const revalidating = loading && items.length > 0;
  const header = (
    <View style={styles.headerWrap}>
      <SummaryStrip
        cells={[
          {
            key: "count",
            label: "فواتير",
            value: initialLoading ? "…" : String(total),
            count: total,
            tone: colors.brand,
          },
        ]}
      />
      {initialLoading ? null : (
        <ListCount text={invoiceCountLabel(total, loading)} />
      )}
    </View>
  );

  const emptyMessage = debounced
    ? "مفيش فاتورة بالرقم ده"
    : filter !== "all"
      ? "مفيش فواتير بالفلتر ده"
      : "لا توجد فواتير بعد";

  return (
    <View style={styles.root}>
      <View style={styles.top}>
        <SearchBar value={search} onChangeText={setSearch} placeholder="ابحث برقم الفاتورة" />
        <FilterChips
          items={SALE_FILTERS}
          selected={filter}
          onSelect={(key) => setFilter(key as SaleReturnFilter)}
        />
        {!cart.isEmpty ? (
          <Pressable
            onPress={onResume}
            accessibilityRole="button"
            accessibilityLabel="متابعة فاتورة غير مكتملة"
            style={styles.draft}
          >
            <View style={styles.draftBody}>
              <AppText style={styles.draftTitle}>فاتورة غير مكتملة</AppText>
              <AppText style={styles.draftSub}>
                {cart.count} صنف · {formatEGP(cart.totals.total)}
              </AppText>
            </View>
            <AppText style={styles.draftAction}>متابعة</AppText>
          </Pressable>
        ) : null}
        {error ? (
          <ErrorBanner
            message={error}
            onPress={() => {
              setRefreshing(true);
              setVersion((current) => current + 1);
            }}
          />
        ) : null}
      </View>
      <FlatList
        data={items}
        keyExtractor={(item) => String(item.id)}
        renderItem={renderItem}
        style={styles.list}
        contentContainerStyle={{
          paddingBottom: contentBottomPadding({ bottomInset: insets.bottom, fabHeight: FAB_OVERHANG }),
        }}
        ListHeaderComponent={header}
        showsVerticalScrollIndicator={false}
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode="on-drag"
        onEndReachedThreshold={0.4}
        onEndReached={() => {
          if (!loading && hasMorePages(items.length, total)) void load(pageRef.current + 1);
        }}
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            onRefresh={() => {
              setRefreshing(true);
              setVersion((current) => current + 1);
            }}
            colors={[colors.brand]}
          />
        }
        ListEmptyComponent={
          loading ? (
            <LoadingState label="جارٍ تحميل الفواتير..." />
          ) : error ? (
            <View />
          ) : (
            <EmptyState message={emptyMessage} />
          )
        }
        ListFooterComponent={loading && items.length > 0 ? <LoadingState label="جارٍ التحميل..." /> : undefined}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, width: "100%", maxWidth: 720, alignSelf: "center" },
  top: {
    gap: spacing.sm,
    paddingBottom: spacing.sm,
    paddingHorizontal: layout.screenPaddingHorizontal,
    paddingTop: layout.screenPaddingTop,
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
  draft: {
    flexDirection: "row",
    alignItems: "center",
    gap: spacing.md,
    backgroundColor: colors.brandSoft,
    borderRadius: radii.input,
    paddingHorizontal: spacing.lg,
    paddingVertical: spacing.md,
    minHeight: 44,
  },
  draftBody: { flex: 1, gap: 2 },
  draftTitle: { color: colors.brandDark, ...typeScale.label },
  draftSub: { color: colors.muted, ...typeScale.secondary },
  draftAction: { color: colors.brand, ...typeScale.label },
});
