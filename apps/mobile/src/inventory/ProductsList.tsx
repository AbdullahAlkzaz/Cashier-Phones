import { useCallback, useEffect, useRef, useState } from "react";
import { FlatList, Pressable, RefreshControl, ScrollView, StyleSheet, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { BarcodeScannerModal, useBarcodeScanner } from "../components/BarcodeScanner";
import {
  AppText,
  BottomSheet,
  Button,
  EmptyState,
  ErrorBanner,
  LoadingState,
  SearchBar,
  StatusChip,
} from "../components/ui";
import { api, type CategoryListItem, type InventorySummary, type ProductListItem } from "../lib/api";
import { cacheAgeLabel } from "../lib/memoryCache";
import { FORBIDDEN_SCREEN_MESSAGE } from "../lib/errors";
import { useAuth } from "../state/AuthProvider";
import { toLatinDigits } from "../repairs/logic";
import { normalizeCode } from "../sales/scanMatch";
import { colors, contentBottomPadding, layout, radii, spacing, typeScale } from "../theme";
import {
  PRODUCT_STATUS_FILTERS,
  STOCK_FILTERS,
  activeParam,
  countLabel,
  isProductActive,
  listCountLabel,
  marginLabel,
  moneyLabel,
  productSubtitle,
  stockChipLabel,
  stockTone,
  toggleStock,
  type ProductStatusFilter,
  type StockFilter,
} from "./logic";
import {
  ActiveTags,
  ChipWrap,
  FAB_OVERHANG,
  InventoryRow,
  ListCount,
  SummaryStrip,
} from "./parts";
import { ProductThumb, useImageContext } from "./ProductThumb";
import { findSingleBarcodeMatch } from "./scanSearch";
import { useDebounced } from "./useDebounced";
import { usePagedList } from "./usePagedList";
import { FadeIn } from "../components/FadeIn";

const PAGE_SIZE = 20;

type FilterKey = "status" | "stock" | "category";


export function ProductsList({
  summary,
  summaryLoading,
  summaryError,
  canViewCost,
  onReloadSummary,
  onOpen,
  initialSearch = "",
}: {
  summary: InventorySummary | null;
  summaryLoading: boolean;
  summaryError: string | null;
  canViewCost: boolean;
  onReloadSummary: () => void;
  onOpen?: (id: number) => void;
  initialSearch?: string;
}) {
  const insets = useSafeAreaInsets();
  const imageCtx = useImageContext();
  const { handleError } = useAuth();
  const [search, setSearch] = useState(initialSearch);
  const [stock, setStock] = useState<StockFilter>("all");
  const [status, setStatus] = useState<ProductStatusFilter>("all");
  const [categoryId, setCategoryId] = useState("");
  const [categories, setCategories] = useState<CategoryListItem[]>([]);
  const [categoriesError, setCategoriesError] = useState<string | null>(null);
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [scanError, setScanError] = useState<string | null>(null);
  const scanBusy = useRef(false);
  const { open: scanOpen, setOpen: setScanOpen, permission, openScanner } = useBarcodeScanner();
  const debounced = useDebounced(toLatinDigits(search.trim()), 300);

  useEffect(() => {
    let alive = true;
    void api
      .listCategories()
      .then((rows) => {
        if (alive) setCategories(rows.filter((row) => row.is_active === 1 || row.is_active === true));
      })
      .catch(async (error) => {
        const view = await handleError(error);
        if (alive && view.message !== FORBIDDEN_SCREEN_MESSAGE) setCategoriesError(view.message);
      });
    return () => {
      alive = false;
    };
  }, [handleError]);

  const fetchPage = useCallback(
    (page: number) => {
      const active = activeParam(status);
      return api.listProducts({
        search: debounced,
        page,
        page_size: PAGE_SIZE,
        ...(active ? { active } : {}),
        ...(stock !== "all" ? { stock } : {}),
        ...(categoryId ? { category_id: Number(categoryId) } : {}),
      });
    },
    [debounced, stock, status, categoryId],
  );
  const list = usePagedList<ProductListItem>(fetchPage, { cacheKey: `products:${debounced}:${status}:${stock}:${categoryId}` });

  const scanned = useCallback(
    async (raw: string) => {
      if (scanBusy.current) return;
      const code = normalizeCode(raw);
      if (!code) return;
      scanBusy.current = true;
      setScanError(null);
      setScanOpen(false);
      setSearch(code);
      try {
        const result = await api.listProducts({ search: code, page: 1, page_size: 20 });
        const match = findSingleBarcodeMatch(result.items, code);
        if (match && onOpen) onOpen(match.id);
      } catch (error) {
        const view = await handleError(error);
        if (view.message !== FORBIDDEN_SCREEN_MESSAGE) setScanError(view.message);
      } finally {
        scanBusy.current = false;
      }
    },
    [handleError, onOpen, setScanOpen],
  );

  const failed = summaryError !== null;
  const low = summary?.low_stock_products;
  const out = summary?.out_of_stock_products;

  const activeFilters: Array<{ key: FilterKey; label: string }> = [];
  if (status !== "all")
    activeFilters.push({ key: "status", label: PRODUCT_STATUS_FILTERS.find((i) => i.key === status)?.label ?? "" });
  if (stock !== "all")
    activeFilters.push({ key: "stock", label: STOCK_FILTERS.find((i) => i.key === stock)?.label ?? "" });
  if (categoryId)
    activeFilters.push({
      key: "category",
      label: categories.find((c) => String(c.id) === categoryId)?.name ?? "تصنيف",
    });

  const clearFilter = (key: FilterKey) => {
    if (key === "status") setStatus("all");
    else if (key === "stock") setStock("all");
    else setCategoryId("");
  };
  const clearAll = () => {
    setStatus("all");
    setStock("all");
    setCategoryId("");
  };

  const renderItem = ({ item, index }: { item: ProductListItem; index: number }) => {
    const margin = marginLabel(item);
    const showCost = canViewCost && item.cost_price !== undefined && item.cost_price !== null;
    const activeProduct = isProductActive(item);
    return (
      <FadeIn delayMs={index < 6 ? index * 30 : 0}>
      <InventoryRow
        first={index === 0}
        leading={
          <ProductThumb
            ctx={imageCtx}
            productId={item.id}
            hasImage={Boolean(item.thumb_path || item.image_path)}
            icon="package"
            version={item.thumb_path ?? item.image_path}
          />
        }
        title={item.name}
        badge={!activeProduct ? <StatusChip tone="canceled" label="معطل" /> : undefined}
        subtitle={productSubtitle(item)}
        secondary={
          showCost
            ? `التكلفة ${moneyLabel(item.cost_price)}${margin ? ` · هامش ${margin}` : ""}`
            : undefined
        }
        value={moneyLabel(item.sale_price)}
        status={{ tone: stockTone(item.stock_status), label: stockChipLabel(item) }}
        inactive={!activeProduct}
        onPress={onOpen ? () => onOpen(item.id) : undefined}
        accessibilityLabel={onOpen ? `فتح المنتج ${item.name}` : undefined}
      />
      </FadeIn>
    );
  };

  const header = (
    <View style={styles.headerWrap}>
      <SummaryStrip
        cells={[
          {
            key: "active",
            label: "منتجات نشطة",
            value: countLabel(summary?.active_products, summaryLoading, failed),
            count: summary?.active_products,
            tone: colors.brand,
            selected: status === "active",
            onPress: () => setStatus((current) => (current === "active" ? "all" : "active")),
          },
          {
            key: "low",
            label: "منخفض",
            value: countLabel(low, summaryLoading, failed),
            count: low,
            tone: colors.amber,
            selected: stock === "low",
            onPress: () => setStock((current) => toggleStock(current, "low")),
          },
          {
            key: "out",
            label: "نفد",
            value: countLabel(out, summaryLoading, failed),
            count: out,
            tone: colors.red,
            selected: stock === "out",
            onPress: () => setStock((current) => toggleStock(current, "out")),
          },
        ]}
        footer={
          canViewCost
            ? { label: "قيمة المخزون بالتكلفة", value: failed ? "—" : moneyLabel(summary?.stock_value), valuePiasters: !failed && summary?.stock_value != null ? summary.stock_value : null }
            : undefined
        }
        error={summaryError}
        onRetry={onReloadSummary}
      />
      {list.initialLoading ? null : (
        <ListCount text={listCountLabel(list.total, "product")} />
      )}
    </View>
  );

  return (
    <View style={styles.root}>
      <View style={styles.top}>
        <SearchBar
          value={search}
          onChangeText={setSearch}
          placeholder="بحث بالاسم أو SKU أو الباركود"
          onFilterPress={() => setFiltersOpen(true)}
          onScanPress={() => {
            setScanError(null);
            void openScanner().then((opened) => {
              if (!opened) setScanError("يلزم السماح بالكاميرا لمسح الباركود");
            });
          }}
        />
        <ActiveTags items={activeFilters} onRemove={(key) => clearFilter(key as FilterKey)} />
        {scanError ? <ErrorBanner message={scanError} /> : null}
        {categoriesError ? <ErrorBanner message={categoriesError} /> : null}
        {list.error ? <ErrorBanner message={list.error} /> : null}
      </View>
      <BarcodeScannerModal
        visible={scanOpen}
        permissionGranted={permission?.granted === true}
        onClose={() => setScanOpen(false)}
        onScan={(code) => void scanned(code)}
        error={scanError}
        hint="امسح باركود المنتج لفتحه"
      />
      <BottomSheet visible={filtersOpen} onClose={() => setFiltersOpen(false)} title="تصفية المنتجات">
        <ScrollView style={styles.sheetBody} keyboardShouldPersistTaps="handled">
          <View style={styles.sheetSection}>
            <AppText style={styles.sheetLabel}>الحالة</AppText>
            <ChipWrap
              items={PRODUCT_STATUS_FILTERS}
              selected={status}
              onSelect={(key) => setStatus(key as ProductStatusFilter)}
            />
          </View>
          <View style={styles.sheetSection}>
            <AppText style={styles.sheetLabel}>الرصيد</AppText>
            <ChipWrap items={STOCK_FILTERS} selected={stock} onSelect={(key) => setStock(key as StockFilter)} />
          </View>
          <View style={styles.sheetSection}>
            <AppText style={styles.sheetLabel}>التصنيف</AppText>
            <ChipWrap
              items={[
                { key: "", label: "كل التصنيفات" },
                ...categories.map((category) => ({ key: String(category.id), label: category.name })),
              ]}
              selected={categoryId}
              onSelect={setCategoryId}
            />
          </View>
        </ScrollView>
        <View style={styles.sheetActions}>
          <View style={styles.sheetAction}>
            <Button label="مسح الفلاتر" icon="x" tone="quiet" onPress={clearAll} disabled={activeFilters.length === 0} />
          </View>
          <View style={styles.sheetAction}>
            <Button label="تم" icon="check" onPress={() => setFiltersOpen(false)} />
          </View>
        </View>
      </BottomSheet>
      {list.revalidating ? <View style={styles.revalidateRow}><AppText style={styles.revalidateText}>{list.lastUpdatedAt ? `جارٍ التحديث... · ${cacheAgeLabel(list.lastUpdatedAt)}` : "جارٍ التحديث..."}</AppText></View> : null}
      <FlatList
        data={list.items}
        keyExtractor={(item) => String(item.id)}
        renderItem={renderItem}
        ListHeaderComponent={header}
        style={[styles.list, list.revalidating ? styles.listStale : null]}
        contentContainerStyle={{
          paddingBottom: contentBottomPadding({ bottomInset: insets.bottom, fabHeight: FAB_OVERHANG }),
        }}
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
          list.initialLoading ? (
            <LoadingState variant="list" />
          ) : list.error ? (
            <View />
          ) : (
            <EmptyState
              message={
                debounced || activeFilters.length > 0 ? "لا يوجد منتج بهذا البحث أو الفلاتر" : "لا توجد منتجات"
              }
            />
          )
        }
        ListFooterComponent={list.loading && list.items.length > 0 && !list.revalidating ? <LoadingState label="جارٍ التحميل..." /> : undefined}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, width: "100%", maxWidth: 720, alignSelf: "center" },
  list: { flex: 1 },
  listStale: { opacity: 0.55 },
  revalidateRow: { paddingHorizontal: layout.screenPaddingHorizontal, paddingBottom: spacing.xs },
  revalidateText: { color: colors.muted, ...typeScale.caption },
  top: { gap: spacing.sm, paddingBottom: spacing.sm, paddingHorizontal: layout.screenPaddingHorizontal },
  tags: { flexDirection: "row", flexWrap: "wrap", gap: spacing.sm },
  tag: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
    minHeight: 30,
    paddingHorizontal: spacing.md,
    borderRadius: radii.pill,
    backgroundColor: colors.brandSoft,
  },
  tagText: { color: colors.brandDark, ...typeScale.caption },
  headerWrap: { gap: spacing.sm, paddingBottom: spacing.sm },
  summary: {
    marginHorizontal: layout.screenPaddingHorizontal,
    backgroundColor: colors.white,
    borderRadius: 16,
    borderWidth: 1,
    borderColor: colors.lineSoft,
    padding: spacing.sm,
    gap: spacing.sm,
  },
  summaryRow: { flexDirection: "row", alignItems: "stretch" },
  cellWrap: { flex: 1 },
  cell: { alignItems: "center", gap: 2, paddingVertical: spacing.sm, borderRadius: 12 },
  cellSelected: { backgroundColor: colors.brandSoft },
  cellValue: { ...typeScale.title },
  cellLabel: { color: colors.muted, ...typeScale.caption },
  vDivider: { width: 1, backgroundColor: colors.lineSoft, marginVertical: spacing.sm },
  valueRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: spacing.md,
    borderTopWidth: 1,
    borderTopColor: colors.lineSoft,
    paddingTop: spacing.sm,
    paddingHorizontal: spacing.sm,
  },
  valueLabel: { color: colors.muted, ...typeScale.secondary },
  valueText: { flexShrink: 1, color: colors.navy, ...typeScale.label, fontWeight: "800" },
  count: { color: colors.muted, ...typeScale.caption, paddingHorizontal: layout.screenPaddingHorizontal },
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
  nameLine: { flexDirection: "row", alignItems: "center", gap: spacing.sm },
  name: { flexShrink: 1, color: colors.text, ...typeScale.section },
  sub: { color: colors.muted, ...typeScale.secondary },
  rowSide: { alignItems: "flex-end", gap: spacing.xs, maxWidth: "38%" },
  price: { color: colors.navy, ...typeScale.label, fontWeight: "800" },
  sheetBody: { maxHeight: 380 },
  sheetSection: { gap: spacing.sm, marginBottom: spacing.lg },
  sheetLabel: { color: colors.muted, ...typeScale.label },
  chipWrap: { flexDirection: "row", flexWrap: "wrap", gap: spacing.sm },
  chip: {
    minHeight: 36,
    paddingHorizontal: spacing.md,
    borderRadius: radii.pill,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: colors.white,
    borderWidth: 1,
    borderColor: colors.line,
  },
  chipActive: { backgroundColor: colors.brand, borderColor: colors.brand },
  chipText: { color: colors.text, ...typeScale.label },
  chipTextActive: { color: colors.white },
  sheetActions: { flexDirection: "row", gap: spacing.sm, marginTop: spacing.md },
  sheetAction: { flex: 1 },
});
