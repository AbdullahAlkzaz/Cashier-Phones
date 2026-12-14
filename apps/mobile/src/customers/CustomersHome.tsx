import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { FlatList, RefreshControl, StyleSheet, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { Icon } from "../components/Icon";
import { AppText, EmptyState, ErrorBanner, FilterChips, LoadingState, SearchBar } from "../components/ui";
import { FAB_OVERHANG, InventoryRow, ListCount, SummaryStrip } from "../inventory/parts";
import { usePagedList } from "../inventory/usePagedList";
import { api } from "../lib/api";
import { cacheAgeLabel } from "../lib/memoryCache";
import { colors, contentBottomPadding, layout, spacing, typeScale } from "../theme";
import { FadeIn } from "../components/FadeIn";
import { usePermissions } from "../state/PermissionsProvider";
import { consumeAddCustomer, onAddCustomerRequest } from "./intent";
import {
  buildCustomerListQuery,
  canShowCustomerManageActions,
  countLabel,
  CUSTOMER_FILTER_OPTIONS,
  customerBalanceChip,
  formatCustomerSecondary,
  formatMoney,
  normalizeCustomerListResponse,
  normalizeCustomerSearch,
  type CustomerFilter,
  type CustomerListRow,
} from "./logic";
import { CustomerDetailsScreen } from "./CustomerDetails";
import { CustomerFormScreen } from "./CustomerFormScreen";

export function CustomersHome() {
  const insets = useSafeAreaInsets();
  const { can } = usePermissions();
  const canManage = canShowCustomerManageActions(can("action.customer.manage"));
  const canCollect = can("action.customer.collect");

  const [searchInput, setSearchInput] = useState("");
  const [search, setSearch] = useState("");
  const [filter, setFilter] = useState<CustomerFilter>("active");
  const [selected, setSelected] = useState<CustomerListRow | null>(null);
  const [formMode, setFormMode] = useState<{ kind: "add" } | { kind: "edit"; row: CustomerListRow } | null>(
    () => (consumeAddCustomer() && canManage ? { kind: "add" } : null),
  );
  const selectedIdRef = useRef<number | null>(null);

  useEffect(() => {
    const t = setTimeout(() => setSearch(normalizeCustomerSearch(searchInput, 120)), 300);
    return () => clearTimeout(t);
  }, [searchInput]);

  const fetchPage = useCallback(async (page: number) => {
    const q = buildCustomerListQuery({ search, filter, page, pageSize: 20 });
    const raw = await api.listCustomers(q);
    return normalizeCustomerListResponse(raw);
  }, [search, filter]);

  const list = usePagedList<CustomerListRow>(fetchPage, {
    cacheKey: `customers:${filter}:${normalizeCustomerSearch(search, 120)}`,
  });

  useEffect(
    () =>
      onAddCustomerRequest(() => {
        if (consumeAddCustomer() && canManage) {
          setSelected(null);
          setFormMode({ kind: "add" });
        }
      }),
    [canManage],
  );

  const emptyMessage = useMemo(() => {
    if (search.trim()) return "لا توجد نتائج مطابقة. جرّب اسم أو رقم تليفون مختلف.";
    if (filter === "inactive") return "لا يوجد عملاء غير نشطين.";
    if (filter === "due") return "لا يوجد عملاء عليهم باقي.";
    return "لا يوجد عملاء بعد.";
  }, [search, filter]);

  // Keep selected row in sync after refresh (no stale balance/status).
  useEffect(() => {
    const id = selectedIdRef.current;
    if (id == null) return;
    const fresh = list.items.find((r) => r.id === id);
    if (fresh) setSelected(fresh);
  }, [list.items]);

  const onOpen = (row: CustomerListRow) => {
    selectedIdRef.current = row.id;
    setSelected(row);
  };
  const onBack = () => {
    selectedIdRef.current = null;
    setSelected(null);
    list.reload();
  };

  const onSaved = (saved: { id: number; name: string } & Partial<CustomerListRow>) => {
    const prev = selectedIdRef.current === saved.id ? selected : null;
    const row: CustomerListRow = {
      id: saved.id,
      name: saved.name ?? prev?.name ?? "",
      phone: (saved.phone as string | null | undefined) ?? prev?.phone ?? null,
      notes: (saved.notes as string | null | undefined) ?? prev?.notes ?? null,
      is_active: (saved.is_active as number | boolean | undefined) ?? prev?.is_active ?? 1,
      credit_limit: (saved.credit_limit as number | null | undefined) !== undefined ? ((saved.credit_limit as number | null | undefined) ?? null) : (prev?.credit_limit ?? null),
      created_at: (saved.created_at as string | null | undefined) ?? prev?.created_at ?? null,
      remaining: typeof saved.remaining === "number" ? saved.remaining : (prev?.remaining ?? 0),
      oldest_doc_date: (saved.oldest_doc_date as string | null | undefined) ?? prev?.oldest_doc_date ?? null,
      document_count: typeof saved.document_count === "number" ? saved.document_count : (prev?.document_count ?? 0),
    };
    setFormMode(null);
    selectedIdRef.current = row.id;
    setSelected(row);
    list.reload(); // refresh list but keep search/filter state
  };

  if (formMode) {
    return (
      <CustomerFormScreen
        customer={formMode.kind === "edit" ? formMode.row : null}
        onCancel={() => setFormMode(null)}
        onSaved={onSaved}
      />
    );
  }

  if (selected) {
    return (
      <CustomerDetailsScreen
        customer={selected}
        canCollect={canCollect}
        canManage={canManage}
        onBack={onBack}
        onEdit={() => { setFormMode({ kind: "edit", row: selected }); }}
        onChanged={() => { list.reload(); }}
        onRowUpdated={(patch) => {
          setSelected((cur) => (cur && cur.id === patch.id ? { ...cur, ...patch } : cur));
        }}
      />
    );
  }

  // Summary: paginated list => do NOT sum from loaded rows (AGENTS/task). Show only server total for current filter.
  // "إجمالي الباقي" across all matching customers has no server single-number source without summing:
  // /customers/debts returns a paged list ({items,page,page_size,total}) with no aggregate sum and requires action.customer.collect.
  // Desktop computes totals from the loaded page (CustomersPage.tsx:280-281) — intentionally not copied.
  const summaryCells = [
    { key: "count", label: "العملاء", value: String(list.total), tone: colors.brand },
  ];

  const renderItem = ({ item, index }: { item: CustomerListRow; index: number }) => {
    const bal = customerBalanceChip(item.remaining);
    const inactive = item.is_active !== 1 && item.is_active !== true;
    return (
      <FadeIn delayMs={index < 6 ? index * 30 : 0}>
        <InventoryRow
          leading={
            <View style={styles.iconTile}>
              <Icon name="contact" size={20} color={inactive ? colors.gray : colors.muted} />
            </View>
          }
          title={item.name}
          subtitle={formatCustomerSecondary(item)}
          value={formatMoney(bal.amount)}
          valueColor={bal.amount === 0 ? colors.muted : bal.tone === "debt" ? colors.red : bal.tone === "credit" ? colors.green : colors.muted}
          status={
            inactive
              ? { tone: "canceled", label: "معطل" }
              : bal.tone === "debt"
                ? { tone: "out", label: bal.label }
                : bal.tone === "credit"
                  ? { tone: "available", label: bal.label }
                  : { tone: "canceled", label: bal.label }
          }
          inactive={inactive}
          first={index === 0}
          onPress={() => onOpen(item)}
          accessibilityLabel={`فتح العميل ${item.name}`}
        />
      </FadeIn>
    );
  };

  const initialLoading = list.initialLoading;
  const revalidating = list.revalidating;
  const header = (
    <View style={styles.headerWrap}>
      <SummaryStrip cells={summaryCells} />
      {initialLoading ? null : <ListCount text={countLabel(list.total)} />}
    </View>
  );

  return (
    <View style={styles.root}>
      <View style={styles.top}>
        <SearchBar
          value={searchInput}
          onChangeText={(t) => setSearchInput(normalizeCustomerSearch(t, 120))}
          placeholder="ابحث باسم العميل أو رقم التليفون"
        />
        <FilterChips
          items={CUSTOMER_FILTER_OPTIONS.map((o) => ({ key: o.key, label: o.label }))}
          selected={filter}
          onSelect={(key) => setFilter(key as CustomerFilter)}
        />
        {list.error ? <ErrorBanner message={list.error} onPress={() => void list.refresh()} /> : null}
      </View>
      {revalidating ? (
        <View style={styles.revalidateRow}>
          <AppText style={styles.revalidateText}>
            {list.lastUpdatedAt ? `جارٍ التحديث... · ${cacheAgeLabel(list.lastUpdatedAt)}` : "جارٍ التحديث..."}
          </AppText>
        </View>
      ) : null}
      <FlatList
        data={list.items}
        keyExtractor={(item) => String(item.id)}
        renderItem={renderItem}
        ListHeaderComponent={header}
        style={[styles.list, revalidating ? styles.listStale : null]}
        contentContainerStyle={{ paddingBottom: contentBottomPadding({ bottomInset: insets.bottom, fabHeight: FAB_OVERHANG }) }}
        refreshControl={<RefreshControl refreshing={list.refreshing} onRefresh={() => void list.refresh()} tintColor={colors.brand} />}
        onEndReachedThreshold={0.4}
        onEndReached={list.loadMore}
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode="on-drag"
        ListEmptyComponent={
          initialLoading ? <LoadingState variant="list" /> : list.error ? <View /> : <EmptyState message={emptyMessage} />
        }
        ListFooterComponent={list.loading && list.items.length > 0 && !revalidating ? <LoadingState label="جارٍ التحميل..." /> : undefined}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: "transparent" },
  top: { paddingHorizontal: layout.screenPaddingHorizontal, paddingTop: spacing.sm, gap: spacing.md },
  revalidateRow: { paddingHorizontal: layout.screenPaddingHorizontal, paddingTop: spacing.xs },
  revalidateText: { ...typeScale.secondary, color: colors.muted },
  list: { flex: 1 },
  listStale: { opacity: 0.78 },
  headerWrap: { gap: 0 },
  iconTile: {
    width: 44,
    height: 44,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: colors.lineSoft,
    backgroundColor: colors.white,
    alignItems: "center",
    justifyContent: "center",
  },
});
