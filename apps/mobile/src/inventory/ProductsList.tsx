import { useCallback, useState } from "react";
import { FlatList, Pressable, RefreshControl, StyleSheet, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import {
  AppText,
  EmptyState,
  ErrorBanner,
  FilterChips,
  LoadingState,
  SearchBar,
  StatCard,
  StatusChip,
} from "../components/ui";
import { api, type InventorySummary, type ProductListItem } from "../lib/api";
import { toLatinDigits } from "../repairs/logic";
import { colors, contentBottomPadding, layout, spacing } from "../theme";
import {
  STOCK_FILTERS,
  countLabel,
  marginLabel,
  moneyLabel,
  productSubtitle,
  stockTone,
  toggleStock,
  type StockFilter,
} from "./logic";
import { Metric, cardStyles } from "./parts";
import { ProductThumb, useImageContext } from "./ProductThumb";
import { useDebounced } from "./useDebounced";
import { usePagedList } from "./usePagedList";

const PAGE_SIZE = 20;

export function ProductsList({
  summary,
  summaryLoading,
  summaryError,
  canViewCost,
  onReloadSummary,
  onOpen,
}: {
  summary: InventorySummary | null;
  summaryLoading: boolean;
  summaryError: string | null;
  canViewCost: boolean;
  onReloadSummary: () => void;
  onOpen?: (id: number) => void;
}) {
  const insets = useSafeAreaInsets();
  const imageCtx = useImageContext();
  const [search, setSearch] = useState("");
  const [stock, setStock] = useState<StockFilter>("all");
  const debounced = useDebounced(toLatinDigits(search.trim()), 300);

  const fetchPage = useCallback(
    (page: number) =>
      api.listProducts({
        search: debounced,
        page,
        page_size: PAGE_SIZE,
        active: "1",
        ...(stock !== "all" ? { stock } : {}),
      }),
    [debounced, stock],
  );
  const list = usePagedList<ProductListItem>(fetchPage);

  const failed = summaryError !== null;
  const low = summary?.low_stock_products;
  const out = summary?.out_of_stock_products;

  const renderItem = ({ item }: { item: ProductListItem }) => {
    const margin = marginLabel(item);
    const showCost = canViewCost && item.cost_price !== undefined && item.cost_price !== null;
    return (
      <Pressable
        onPress={onOpen ? () => onOpen(item.id) : undefined}
        disabled={!onOpen}
        accessibilityRole={onOpen ? "button" : undefined}
        accessibilityLabel={onOpen ? `فتح المنتج ${item.name}` : undefined}
        style={({ pressed }) => [cardStyles.card, onOpen && pressed ? styles.cardPressed : null]}
      >
        <View style={cardStyles.topLine}>
          <ProductThumb
            ctx={imageCtx}
            productId={item.id}
            hasImage={Boolean(item.thumb_path || item.image_path)}
            icon="package"
          />
          <View style={cardStyles.titleBox}>
            <AppText style={cardStyles.name} numberOfLines={2}>
              {item.name}
            </AppText>
            <AppText style={cardStyles.sub} numberOfLines={1}>
              {productSubtitle(item)}
            </AppText>
          </View>
          <StatusChip tone={stockTone(item.stock_status)} />
        </View>
        <View style={cardStyles.divider} />
        <View style={cardStyles.metrics}>
          <Metric label="الرصيد" value={String(item.current_qty)} />
          <Metric label="سعر البيع" value={moneyLabel(item.sale_price)} />
          {showCost ? <Metric label="التكلفة" value={moneyLabel(item.cost_price)} /> : null}
          {showCost && margin ? <Metric label="هامش الربح" value={margin} /> : null}
        </View>
      </Pressable>
    );
  };

  const header = (
    <View style={styles.listHeader}>
      <View style={styles.grid}>
        <StatCard
          label="المنتجات النشطة"
          value={countLabel(summary?.active_products, summaryLoading, failed)}
          note="منتجات مفعّلة في المخزون"
          icon="package"
          tone="blue"
        />
        <StatCard
          label="منخفض المخزون"
          value={countLabel(low, summaryLoading, failed)}
          note="تحتاج إعادة طلب"
          icon="triangle-alert"
          tone={low === 0 ? "neutral" : "amber"}
          selected={stock === "low"}
          onPress={() => setStock((current) => toggleStock(current, "low"))}
        />
        <StatCard
          label="نفد المخزون"
          value={countLabel(out, summaryLoading, failed)}
          note="لا يوجد رصيد حالياً"
          icon="package-x"
          tone={out === 0 ? "neutral" : "red"}
          selected={stock === "out"}
          onPress={() => setStock((current) => toggleStock(current, "out"))}
        />
        {canViewCost ? (
          <StatCard
            label="قيمة المخزون بالتكلفة"
            value={failed ? "—" : moneyLabel(summary?.stock_value)}
            note="إجمالي تكلفة الرصيد الحالي"
            icon="banknote"
            tone="blue"
          />
        ) : null}
      </View>
      {summaryError ? <ErrorBanner message={summaryError} onPress={onReloadSummary} /> : null}
    </View>
  );

  return (
    <View style={styles.root}>
      <View style={styles.top}>
        <SearchBar value={search} onChangeText={setSearch} placeholder="بحث بالاسم أو SKU أو الباركود" />
        <FilterChips items={STOCK_FILTERS} selected={stock} onSelect={(key) => setStock(key as StockFilter)} />
        {list.error ? <ErrorBanner message={list.error} /> : null}
      </View>
      <FlatList
        data={list.items}
        keyExtractor={(item) => String(item.id)}
        renderItem={renderItem}
        ListHeaderComponent={header}
        style={styles.list}
        contentContainerStyle={[
          styles.content,
          { paddingBottom: contentBottomPadding({ bottomInset: insets.bottom }) },
        ]}
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode="on-drag"
        showsVerticalScrollIndicator={false}
        onEndReachedThreshold={0.4}
        onEndReached={list.loadMore}
        refreshControl={
          <RefreshControl
            refreshing={list.refreshing}
            onRefresh={() => {
              list.refresh();
              onReloadSummary();
            }}
            colors={[colors.brand]}
          />
        }
        ListEmptyComponent={
          list.loading ? (
            <LoadingState label="جارٍ تحميل المنتجات..." />
          ) : list.error ? (
            <View />
          ) : (
            <EmptyState message={debounced ? "لا يوجد منتج بهذا البحث" : "لا توجد منتجات"} />
          )
        }
        ListFooterComponent={list.loading && list.items.length > 0 ? <LoadingState label="جارٍ التحميل..." /> : undefined}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1 },
  list: { flex: 1 },
  content: { paddingHorizontal: layout.screenPaddingHorizontal, gap: spacing.sm },
  top: { gap: spacing.sm, paddingBottom: spacing.sm, paddingHorizontal: layout.screenPaddingHorizontal },
  listHeader: { gap: spacing.sm, paddingBottom: spacing.xs },
  grid: { flexDirection: "row", flexWrap: "wrap", gap: spacing.sm },
  cardPressed: { backgroundColor: colors.brandSoft },
});
