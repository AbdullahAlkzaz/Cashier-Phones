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
  StatCard,
  StatusChip,
} from "../components/ui";
import { api, type InventorySummary, type PhoneListItem } from "../lib/api";
import { toLatinDigits } from "../repairs/logic";
import { colors, contentBottomPadding, layout, spacing } from "../theme";
import {
  PHONE_FILTERS,
  countLabel,
  moneyLabel,
  phoneStatus,
  phoneSubtitle,
  phoneTitle,
  type PhoneStatusFilter,
} from "./logic";
import { Metric, cardStyles } from "./parts";
import { ProductThumb } from "./ProductThumb";
import { useDebounced } from "./useDebounced";
import { usePagedList } from "./usePagedList";

const PAGE_SIZE = 20;

export function PhonesList({
  summary,
  summaryLoading,
  summaryError,
  canViewCost,
  onReloadSummary,
}: {
  summary: InventorySummary | null;
  summaryLoading: boolean;
  summaryError: string | null;
  canViewCost: boolean;
  onReloadSummary: () => void;
}) {
  const insets = useSafeAreaInsets();
  const [search, setSearch] = useState("");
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
  const list = usePagedList<PhoneListItem>(fetchPage);
  const failed = summaryError !== null;

  const renderItem = ({ item }: { item: PhoneListItem }) => {
    const chip = phoneStatus(item.status);
    const showCost = canViewCost && item.cost_price !== undefined && item.cost_price !== null;
    const days = item.status === "in_stock" ? item.days_in_stock : null;
    return (
      <View style={cardStyles.card}>
        <View style={cardStyles.topLine}>
          <ProductThumb ctx={null} productId={null} hasImage={false} icon="smartphone" />
          <View style={cardStyles.titleBox}>
            <AppText style={cardStyles.name} numberOfLines={2}>
              {phoneTitle(item)}
            </AppText>
            <AppText style={cardStyles.sub} numberOfLines={1}>
              {phoneSubtitle(item)}
            </AppText>
          </View>
          <StatusChip tone={chip.tone} label={chip.label} />
        </View>
        <View style={cardStyles.divider} />
        <View style={cardStyles.metrics}>
          <Metric label="سعر البيع" value={moneyLabel(item.sale_price)} />
          {showCost ? <Metric label="التكلفة" value={moneyLabel(item.cost_price)} /> : null}
          {days != null ? <Metric label="في المخزون منذ" value={`${days} يوم`} /> : null}
        </View>
      </View>
    );
  };

  const header = (
    <View style={styles.listHeader}>
      <View style={styles.grid}>
        <StatCard
          label="الهواتف المتاحة"
          value={countLabel(summary?.phones_available, summaryLoading, failed)}
          note="جاهزة للبيع"
          icon="smartphone"
          tone="blue"
          selected={status === "in_stock"}
          onPress={() => setStatus((current) => (current === "in_stock" ? "all" : "in_stock"))}
        />
        <StatCard
          label="مباع هذا الشهر"
          value={countLabel(summary?.phones_sold_this_month, summaryLoading, failed)}
          note="هواتف خرجت من المخزون"
          icon="trending-up"
          tone="green"
        />
        <StatCard
          label="إجمالي الهواتف"
          value={countLabel(summary?.phones_total, summaryLoading, failed)}
          note="كل الحالات"
          icon="boxes"
          tone="neutral"
        />
        {canViewCost ? (
          <StatCard
            label="تكلفة الهواتف المتاحة"
            value={failed ? "—" : moneyLabel(summary?.phones_available_cost)}
            note="إجمالي تكلفة المتاح"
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
        <SearchBar value={search} onChangeText={setSearch} placeholder="بحث بالموديل أو IMEI" />
        <FilterChips
          items={PHONE_FILTERS}
          selected={status}
          onSelect={(key) => setStatus(key as PhoneStatusFilter)}
        />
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
            <LoadingState label="جارٍ تحميل الهواتف..." />
          ) : list.error ? (
            <View />
          ) : (
            <EmptyState message={debounced ? "لا يوجد هاتف بهذا البحث" : "لا توجد الهواتف"} />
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
});
