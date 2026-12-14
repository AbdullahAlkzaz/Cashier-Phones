import { useCallback, useState } from "react";
import { FlatList, RefreshControl, StyleSheet, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import {
  AppText,
  EmptyState,
  ErrorBanner,
  FilterChips,
  LoadingState,
  SearchBar,
  StatusChip,
} from "../components/ui";
import { api, type InventorySummary, type PhoneListItem } from "../lib/api";
import { cacheAgeLabel } from "../lib/memoryCache";
import { toLatinDigits } from "../repairs/logic";
import { colors, contentBottomPadding, layout, spacing, typeScale } from "../theme";
import {
  PHONE_FILTERS,
  countLabel,
  listCountLabel,
  moneyLabel,
  phoneDaysLabel,
  phoneStatus,
  phoneSubtitle,
  phoneTitle,
  togglePhoneStatus,
  type PhoneStatusFilter,
} from "./logic";
import { FAB_OVERHANG, InventoryRow, ListCount, SummaryStrip } from "./parts";
import { ProductThumb } from "./ProductThumb";
import { useDebounced } from "./useDebounced";
import { usePagedList } from "./usePagedList";
import { FadeIn } from "../components/FadeIn";

const PAGE_SIZE = 20;

export function PhonesList({
  summary,
  summaryLoading,
  summaryError,
  canViewCost,
  onReloadSummary,
  initialSearch = "",
}: {
  summary: InventorySummary | null;
  summaryLoading: boolean;
  summaryError: string | null;
  canViewCost: boolean;
  onReloadSummary: () => void;
  initialSearch?: string;
}) {
  const insets = useSafeAreaInsets();
  const [search, setSearch] = useState(initialSearch);
  const [status, setStatus] = useState<PhoneStatusFilter>("in_stock");
  const debounced = useDebounced(toLatinDigits(search.trim()), 300);

  const fetchPage = useCallback(
    (page: number) =>
      api.listPhones({
        search: debounced,
        page,
        page_size: PAGE_SIZE,
        ...(status !== "all" ? { status } : {}),
      }),
    [debounced, status],
  );
  const list = usePagedList<PhoneListItem>(fetchPage, { cacheKey: `phones:${debounced}:${status}` });
  const failed = summaryError !== null;

  const renderItem = ({ item, index }: { item: PhoneListItem; index: number }) => {
    const chip = phoneStatus(item.status);
    const showCost = canViewCost && item.cost_price !== undefined && item.cost_price !== null;
    const days = item.status === "in_stock" ? phoneDaysLabel(item.days_in_stock) : null;
    const secondary = [
      days,
      showCost ? `التكلفة ${moneyLabel(item.cost_price)}` : null,
    ]
      .filter(Boolean)
      .join(" · ");
    return (
      <InventoryRow
        first={index === 0}
        leading={<ProductThumb ctx={null} productId={null} hasImage={false} icon="smartphone" />}
        title={phoneTitle(item)}
        subtitle={phoneSubtitle(item)}
        secondary={secondary || undefined}
        value={moneyLabel(item.sale_price)}
        status={{ tone: chip.tone, label: chip.label }}
        inactive={item.status !== "in_stock"}
      />
    );
  };

  const header = (
    <View style={styles.listHeader}>
      <SummaryStrip
        cells={[
          {
            key: "available",
            label: "الهواتف المتاحة",
            value: countLabel(summary?.phones_available, summaryLoading, failed),
            count: summary?.phones_available,
            tone: colors.brand,
            selected: status === "in_stock",
            onPress: () => setStatus((current) => togglePhoneStatus(current, "in_stock")),
          },
          {
            key: "sold",
            label: "مباع هذا الشهر",
            value: countLabel(summary?.phones_sold_this_month, summaryLoading, failed),
            count: summary?.phones_sold_this_month,
            tone: colors.green,
          },
          {
            key: "total",
            label: "إجمالي الهواتف",
            value: countLabel(summary?.phones_total, summaryLoading, failed),
            count: summary?.phones_total,
            tone: colors.navy,
            selected: status === "all",
            onPress: () => setStatus("all"),
          },
        ]}
        footer={
          canViewCost
            ? {
                label: "تكلفة الهواتف المتاحة",
                value: failed ? "—" : moneyLabel(summary?.phones_available_cost),
              }
            : undefined
        }
        error={summaryError}
        onRetry={onReloadSummary}
      />
      {list.initialLoading ? null : (
        <ListCount text={listCountLabel(list.total, "phone")} />
      )}
    </View>
  );

  return (
    <View style={styles.root}>
      <View style={styles.top}>
        <SearchBar value={search} onChangeText={setSearch} placeholder="بحث بالموديل أو IMEI" />
        <FilterChips
          items={PHONE_FILTERS}
          selected={status}
          onSelect={(key) => setStatus(key as PhoneStatusFilter)}
        />
        {list.error ? <ErrorBanner message={list.error} /> : null}
      </View>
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
                debounced || status !== "in_stock"
                  ? "لا يوجد هاتف بهذا البحث أو الفلتر"
                  : "لا توجد هواتف"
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
  listHeader: { gap: spacing.sm, paddingBottom: spacing.sm },
});
