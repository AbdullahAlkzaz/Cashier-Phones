import { formatEGP } from "@cashier/shared";
import { useCallback, useEffect, useRef, useState } from "react";
import { FlatList, Pressable, RefreshControl, StyleSheet, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import {
  AppText,
  EmptyState,
  ErrorBanner,
  FilterChips,
  LoadingState,
  ScreenHeader,
  SearchBar,
  StatusChip,
} from "../components/ui";
import { api, type SaleListItem } from "../lib/api";
import { useAuth } from "../state/AuthProvider";
import { colors, contentBottomPadding, layout, radii, spacing, typeScale } from "../theme";
import { toLatinDigits } from "../repairs/logic";
import {
  SALE_FILTERS,
  customerLabel,
  hasMorePages,
  invoiceChips,
  invoiceDay,
  type SaleReturnFilter,
} from "./invoices";
import { useSalesCart } from "./SalesCartContext";

const PAGE_SIZE = 20;

function useDebounced(value: string, ms: number): string {
  const [debounced, setDebounced] = useState(value);
  useEffect(() => {
    const timer = setTimeout(() => setDebounced(value), ms);
    return () => clearTimeout(timer);
  }, [value, ms]);
  return debounced;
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

  const renderItem = ({ item }: { item: SaleListItem }) => {
    const chips = invoiceChips(item);
    return (
      <Pressable
        onPress={() => onOpen(item.id)}
        accessibilityRole="button"
        accessibilityLabel={`فاتورة رقم ${item.number}`}
        style={({ pressed }) => [styles.card, pressed ? styles.cardPressed : null]}
      >
        <View style={styles.line}>
          <AppText style={styles.number}>فاتورة #{item.number}</AppText>
          <AppText style={[styles.total, item.status === "void" ? styles.voided : null]}>
            {formatEGP(item.total)}
          </AppText>
        </View>
        <View style={styles.line}>
          <AppText style={styles.sub} numberOfLines={1}>
            {customerLabel(item.customer_name)} · {invoiceDay(item.invoice_date)}
          </AppText>
          <View style={styles.chips}>
            {chips.map((chip) => (
              <StatusChip key={chip.label} tone={chip.tone} label={chip.label} />
            ))}
          </View>
        </View>
      </Pressable>
    );
  };

  return (
    <View style={styles.root}>
      <View style={styles.top}>
        <ScreenHeader
          icon="shopping-cart"
          title="المبيعات"
          subtitle={total > 0 ? `${total} فاتورة` : "فواتير البيع السابقة"}
        />
        <SearchBar value={search} onChangeText={setSearch} placeholder="ابحث برقم الفاتورة" />
        <FilterChips
          items={SALE_FILTERS}
          selected={filter}
          onSelect={(key) => setFilter(key as SaleReturnFilter)}
        />
        {!cart.isEmpty ? (
          <Pressable onPress={onResume} accessibilityRole="button" style={styles.draft}>
            <View style={styles.draftBody}>
              <AppText style={styles.draftTitle}>فاتورة غير مكتملة</AppText>
              <AppText style={styles.draftSub}>
                {cart.count} صنف · {formatEGP(cart.totals.total)}
              </AppText>
            </View>
            <AppText style={styles.draftAction}>متابعة</AppText>
          </Pressable>
        ) : null}
        {error ? <ErrorBanner message={error} /> : null}
      </View>
      <FlatList
        data={items}
        keyExtractor={(item) => String(item.id)}
        renderItem={renderItem}
        style={styles.list}
        contentContainerStyle={[
          styles.listContent,
          { paddingBottom: contentBottomPadding({ bottomInset: insets.bottom }) },
        ]}
        showsVerticalScrollIndicator={false}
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
            <EmptyState message={debounced ? "مفيش فاتورة بالرقم ده" : "لا توجد فواتير بعد"} />
          )
        }
        ListFooterComponent={loading && items.length > 0 ? <LoadingState label="جارٍ التحميل..." /> : undefined}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: colors.surface },
  top: {
    paddingHorizontal: layout.screenPaddingHorizontal,
    paddingTop: layout.screenPaddingTop,
    paddingBottom: spacing.sm,
    gap: spacing.sm,
  },
  list: { flex: 1 },
  listContent: { paddingHorizontal: layout.screenPaddingHorizontal, gap: spacing.sm },
  card: {
    backgroundColor: colors.white,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: colors.lineSoft,
    paddingHorizontal: spacing.lg,
    paddingVertical: spacing.md,
    gap: spacing.xs,
  },
  cardPressed: { backgroundColor: colors.brandSoft },
  line: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: spacing.md },
  number: { color: colors.navy, ...typeScale.section },
  total: { color: colors.navy, ...typeScale.section },
  voided: { color: colors.muted, textDecorationLine: "line-through" },
  sub: { flex: 1, color: colors.muted, ...typeScale.secondary },
  chips: { flexDirection: "row", gap: spacing.xs },
  draft: {
    flexDirection: "row",
    alignItems: "center",
    gap: spacing.md,
    backgroundColor: colors.brandSoft,
    borderRadius: radii.input,
    paddingHorizontal: spacing.lg,
    paddingVertical: spacing.md,
  },
  draftBody: { flex: 1, gap: 2 },
  draftTitle: { color: colors.brandDark, ...typeScale.label },
  draftSub: { color: colors.muted, ...typeScale.secondary },
  draftAction: { color: colors.brand, ...typeScale.label },
});
