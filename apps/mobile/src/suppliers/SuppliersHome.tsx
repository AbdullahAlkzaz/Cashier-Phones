import { formatEGP } from "@cashier/shared";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { FlatList, RefreshControl, StyleSheet, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { Icon } from "../components/Icon";
import {
  AppText,
  Button,
  EmptyState,
  ErrorBanner,
  FilterChips,
  LoadingState,
  SearchBar
} from "../components/ui";
import { FAB_OVERHANG, InventoryRow, ListCount, SummaryStrip } from "../inventory/parts";
import { api, ApiError } from "../lib/api";
import { cacheAgeLabel, cacheKey, getCache, setCache } from "../lib/memoryCache";
import { useAuth } from "../state/AuthProvider";
import { usePermissions } from "../state/PermissionsProvider";
import { colors, contentBottomPadding, layout, radii, spacing, typeScale } from "../theme";
import { consumeAddSupplier, onAddSupplierRequest } from "./intent";
import {
  canSeeSupplierBalance,
  normalizeSupplierListResponse,
  normalizeSupplierSearch,
  parseSupplierCategories,
  shouldShowLoadedSupplierOwedTotal,
  SUPPLIER_CATEGORY_OPTIONS,
  supplierBalanceLabel,
  type SupplierListRow,
} from "./logic";
import { SupplierDetailsScreen } from "./SupplierDetails";
import { SupplierFormScreen } from "./SupplierFormScreen";
import { FadeIn } from "../components/FadeIn";

type StatusFilter = "active" | "inactive" | "all";

function errorMsg(error: unknown): string {
  const e = error as ApiError | null;
  if (e?.code === "FORBIDDEN") return "ليس لديك صلاحية الموردين";
  return e?.messageAr ?? e?.message ?? "تعذّر تحميل الموردين.";
}

function countLabel(n: number): string {
  if (n === 0) return "لا يوجد موردين";
  if (n === 1) return "مورد واحد";
  if (n === 2) return "موردين";
  if (n >= 3 && n <= 10) return `${n} موردين`;
  return `${n} مورد`;
}

export function SuppliersHome() {
  const insets = useSafeAreaInsets();
  const { handleError } = useAuth();
  const { can } = usePermissions();
  const canManage = can("action.supplier.manage");
  const showBalance = canSeeSupplierBalance(can("tab.suppliers.account"));

  const [items, setItems] = useState<SupplierListRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [searchInput, setSearchInput] = useState("");
  const [search, setSearch] = useState("");
  const [status, setStatus] = useState<StatusFilter>("active");
  const [selected, setSelected] = useState<SupplierListRow | null>(null);
  const [formMode, setFormMode] = useState<{ kind: "add" } | { kind: "edit"; row: SupplierListRow } | null>(
    () => (consumeAddSupplier() && canManage ? { kind: "add" } : null),
  );
  const [lastUpdatedAt, setLastUpdatedAt] = useState<number | null>(null);
  const seq = useRef(0);
  const hasDataRef = useRef(false);
  hasDataRef.current = items.length > 0;

  useEffect(() => {
    const t = setTimeout(() => setSearch(normalizeSupplierSearch(searchInput, 120)), 300);
    return () => clearTimeout(t);
  }, [searchInput]);

  const load = useCallback(async (opts?: { silent?: boolean }) => {
    const mine = ++seq.current;
    const key = cacheKey(["suppliers", status, normalizeSupplierSearch(search, 120)]);
    const cached = getCache<SupplierListRow[]>(key);
    if (cached && !hasDataRef.current && !opts?.silent) {
      setItems(cached.value);
      setLastUpdatedAt(cached.storedAt);
    }
    if (!opts?.silent) setLoading(true);
    setError(null);
    try {
      const raw = await api.listSuppliers({ status, search: normalizeSupplierSearch(search, 120) });
      if (mine !== seq.current) return;
      const normalized = normalizeSupplierListResponse(raw);
      setItems(normalized);
      const now = Date.now();
      setLastUpdatedAt(now);
      setCache(key, normalized, now);
    } catch (e) {
      if (mine !== seq.current) return;
      const err = e as ApiError | null;
      if (err?.code === "FORBIDDEN") {
        await handleError(e);
        if (mine !== seq.current) return;
        setError("ليس لديك صلاحية الموردين");
        setItems([]);
      } else {
        // Keep old data visible on revalidation/filter errors.
        setError(errorMsg(e));
      }
    } finally {
      if (mine === seq.current) {
        setLoading(false);
        setRefreshing(false);
      }
    }
  }, [handleError, search, status]);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(
    () =>
      onAddSupplierRequest(() => {
        if (consumeAddSupplier() && canManage) {
          setSelected(null);
          setFormMode({ kind: "add" });
        }
      }),
    [canManage],
  );

  const onRefresh = () => {
    setRefreshing(true);
    void load({ silent: true });
  };

  const emptyMessage = useMemo(() => {
    if (search.trim()) return "لا توجد نتائج مطابقة. جرّب اسم أو رقم تليفون مختلف.";
    if (status === "inactive") return "لا يوجد موردين غير نشطين.";
    if (status === "all") return "لا يوجد موردين بعد.";
    return "لا يوجد موردين بعد.";
  }, [search, status]);

  const summary = useMemo(() => {
    // Built only from server-returned rows (no extra requests). Sums use ready balance values.
    const activeCount = items.filter((s) => s.is_active === 1 || s.is_active === true).length;
    const owedCount = showBalance ? items.filter((s) => (s.balance ?? 0) > 0).length : null;
    const owedTotal = showBalance ? items.reduce((sum, s) => sum + ((s.balance ?? 0) > 0 ? (s.balance ?? 0) : 0), 0) : null;
    return { activeCount, owedCount, owedTotal };
  }, [items, showBalance]);
  const showOwedTotalAmount = shouldShowLoadedSupplierOwedTotal({ search, status, count: items.length, cap: 200 });

  if (formMode) {
    return (
      <SupplierFormScreen
        supplier={formMode.kind === "edit" ? formMode.row : null}
        onCancel={() => setFormMode(null)}
        onSaved={() => {
          setFormMode(null);
          setSelected(null);
          void load({ silent: true });
        }}
      />
    );
  }

  if (selected) {
    return (
      <SupplierDetailsScreen
        supplier={selected}
        showBalance={showBalance}
        canManage={canManage}
        onBack={() => { setSelected(null); void load({ silent: true }); }}
        onEdit={() => { setFormMode({ kind: "edit", row: selected }); }}
        onChanged={() => { void load({ silent: true }); }}
      />
    );
  }

  const renderItem = ({ item, index }: { item: SupplierListRow; index: number }) => {
    const bal = showBalance ? supplierBalanceLabel(item.balance ?? 0) : null;
    const inactive = item.is_active !== 1 && item.is_active !== true;
    const cats = parseSupplierCategories(item.categories)
      .map((k) => SUPPLIER_CATEGORY_OPTIONS.find((o) => o.key === k)?.label ?? null)
      .filter((v): v is string => Boolean(v));
    const secondaryParts = [item.phone?.trim() || null, item.business?.trim() || cats[0] || null].filter(Boolean) as string[];
    const secondary = secondaryParts.length > 0 ? secondaryParts.join(" · ") : "بدون رقم";
    return (
      <FadeIn delayMs={index < 6 ? index * 30 : 0}>
      <InventoryRow
        leading={
          <View style={styles.iconTile}>
            <Icon name="truck" size={20} color={inactive ? colors.gray : colors.muted} />
          </View>
        }
        title={item.name}
        subtitle={secondary}
        value={bal ? formatEGP(bal.amount) : undefined}
        valueColor={bal ? (bal.amount === 0 ? colors.muted : bal.tone === "red" ? colors.red : bal.tone === "green" ? colors.green : colors.muted) : undefined}
        status={
          inactive
            ? { tone: "canceled", label: "غير نشط" }
            : bal
              ? bal.amount === 0
                ? { tone: "canceled", label: "مفيش رصيد" }
                : bal.tone === "red"
                  ? { tone: "out", label: bal.text }
                  : { tone: "available", label: bal.text }
              : undefined
        }
        inactive={inactive}
        first={index === 0}
        onPress={() => setSelected(item)}
        accessibilityLabel={`فتح المورد ${item.name}`}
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
          { key: "count", label: "الموردون", value: String(items.length), tone: colors.brand },
          ...(showBalance && summary.owedCount !== null
            ? [{ key: "owedCount", label: "باقي للموردين", value: String(summary.owedCount), count: summary.owedCount, tone: colors.red }]
            : []),
          ...(showBalance && summary.owedTotal !== null
            ? [{ key: "owedTotal", label: "باقي له (للمعروضين)", value: showOwedTotalAmount ? formatEGP(summary.owedTotal) : "—", valuePiasters: showOwedTotalAmount ? summary.owedTotal : null, count: showOwedTotalAmount ? summary.owedTotal : 0, tone: showOwedTotalAmount ? colors.red : colors.gray }]
            : []),
        ]}
      />
      {initialLoading ? null : <ListCount text={countLabel(items.length)} />}
    </View>
  );

  return (
    <View style={styles.root}>
      <View style={styles.top}>
        <SearchBar
          value={searchInput}
          onChangeText={(t) => setSearchInput(normalizeSupplierSearch(t, 120))}
          placeholder="ابحث باسم المورد أو رقم التليفون"
        />
        <FilterChips
          items={[
            { key: "active", label: "نشط" },
            { key: "inactive", label: "غير نشط" },
            { key: "all", label: "الكل" },
          ]}
          selected={status}
          onSelect={(key) => setStatus(key as StatusFilter)}
        />
        {error ? <ErrorBanner message={error} onPress={() => void load()} /> : null}
      </View>
      {revalidating ? <View style={styles.revalidateRow}><AppText style={styles.revalidateText}>{lastUpdatedAt ? `جارٍ التحديث... · ${cacheAgeLabel(lastUpdatedAt)}` : "جارٍ التحديث..."}</AppText></View> : null}
      <FlatList
        data={items}
        keyExtractor={(item) => String(item.id)}
        renderItem={renderItem}
        ListHeaderComponent={header}
        style={[styles.list, revalidating ? styles.listStale : null]}
        contentContainerStyle={{
          paddingBottom: contentBottomPadding({ bottomInset: insets.bottom, fabHeight: FAB_OVERHANG }),
        }}
        ListEmptyComponent={
          initialLoading ? (
            <LoadingState variant="list" />
          ) : error && items.length === 0 ? (
            <View />
          ) : (
            <View style={styles.emptyWrap}>
              <EmptyState message={emptyMessage} />
              {!search.trim() && status === "active" && canManage ? (
                <View style={styles.emptyAction}>
                  <Button label="إضافة مورد" icon="user-round" onPress={() => setFormMode({ kind: "add" })} />
                </View>
              ) : null}
            </View>
          )
        }
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} colors={[colors.brand]} />}
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode="on-drag"
        showsVerticalScrollIndicator={false}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: "transparent" },
  top: {
    paddingHorizontal: layout.screenPaddingHorizontal,
    paddingTop: layout.screenPaddingTop,
    paddingBottom: spacing.sm,
    gap: spacing.sm,
  },
  list: { flex: 1 },
  listStale: { opacity: 0.55 },
  revalidateRow: { paddingHorizontal: layout.screenPaddingHorizontal, paddingBottom: spacing.xs },
  revalidateText: { color: colors.muted, ...typeScale.caption },
  headerWrap: { gap: spacing.sm, paddingBottom: spacing.xs },
  iconTile: {
    width: 52,
    height: 52,
    borderRadius: radii.sm,
    backgroundColor: colors.graySoft,
    alignItems: "center",
    justifyContent: "center",
  },
  emptyWrap: { gap: spacing.md, paddingHorizontal: layout.screenPaddingHorizontal },
  emptyAction: { alignItems: "flex-start" },
});
