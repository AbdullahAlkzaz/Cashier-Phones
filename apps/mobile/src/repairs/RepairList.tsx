import { formatEGP } from "@cashier/shared";
import { useEffect, useState } from "react";
import { FlatList, Pressable, RefreshControl, StyleSheet, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { Icon } from "../components/Icon";
import {
  AppText,
  Button,
  EmptyState,
  ErrorBanner,
  FilterChips,
  IconButton,
  LoadingState,
  ScreenHeader,
  SearchBar,
  StatusChip,
} from "../components/ui";
import { api } from "../lib/api";
import { useAuth } from "../state/AuthProvider";
import { usePermissions } from "../state/PermissionsProvider";
import { colors, contentBottomPadding, layout, radii, spacing, statusColors, typeScale } from "../theme";
import {
  canSeeRepairMoney,
  mergePage,
  receivedAgoLabel,
  remainingOnCustomer,
  repairTabs,
  STATUS_LABEL,
  STATUS_TONE,
  TAB_ICON,
  type RepairRow,
  type RepairStats,
} from "./logic";

const FAB_CLEARANCE = 30;

export function RepairList({
  tab,
  search,
  onTabChange,
  onSearchChange,
  onOpen,
}: {
  tab: string;
  search: string;
  onTabChange: (tab: string) => void;
  onSearchChange: (search: string) => void;
  onOpen: (id: number) => void;
}) {
  const { handleError } = useAuth();
  const { can, isOwner } = usePermissions();
  const insets = useSafeAreaInsets();
  const canSeeMoney = canSeeRepairMoney(isOwner, can);
  const [rows, setRows] = useState<RepairRow[]>([]);
  const [total, setTotal] = useState(0);
  const [stats, setStats] = useState<RepairStats | null>(null);
  const [query, setQuery] = useState({ tab, search, page: 1, version: 0 });
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  // A new tab or search starts again from page 1 in a single state change.
  if (query.tab !== tab || query.search !== search) {
    setQuery({ tab, search, page: 1, version: query.version });
    setRows([]);
    setTotal(0);
    setStats(null);
  }

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError(null);
    const timer = setTimeout(() => {
      api
        .listRepairs({ status: query.tab, search: query.search, page: query.page })
        .then((result) => {
          if (cancelled) return;
          setRows((previous) =>
            query.page === 1 ? result.items : mergePage(previous, result.items),
          );
          setTotal(result.total);
          setLoading(false);
        })
        .catch(async (apiError) => {
          const view = await handleError(apiError);
          if (cancelled) return;
          if (
            view.action === "pairing" ||
            view.action === "reenterKey" ||
            view.action === "clearSession"
          )
            return;
          setError(view.message);
          setLoading(false);
        });
    }, 250);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [query, handleError]);

  useEffect(() => {
    if (!canSeeMoney) return;
    let cancelled = false;
    const timer = setTimeout(() => {
      api
        .repairStats({ status: query.tab, search: query.search })
        .then((result) => {
          if (!cancelled) setStats(result);
        })
        // The totals are secondary: the list request reports any real failure.
        .catch(() => {
          if (!cancelled) setStats(null);
        });
    }, 250);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [query.tab, query.search, query.version, canSeeMoney]);

  const reload = () => setQuery({ ...query, page: 1, version: query.version + 1 });
  const tabs = repairTabs(can).map((item) => ({ ...item, icon: TAB_ICON[item.key] }));

  const statsHeader =
    canSeeMoney && stats ? (
      <View style={styles.statsRow}>
        <View style={[styles.stat, styles.statDue]}>
          <View style={styles.statIcon}>
            <Icon name="wallet" size={20} color={colors.brand} />
          </View>
          <View style={styles.statText}>
            <AppText style={styles.statLabel}>المتبقي على العملاء</AppText>
            <AppText style={[styles.statValue, { color: colors.brand }]}>{formatEGP(stats.due)}</AppText>
          </View>
        </View>
        <View style={[styles.stat, styles.statHeld]}>
          <View style={styles.statIcon}>
            <Icon name="coins" size={20} color={colors.green} />
          </View>
          <View style={styles.statText}>
            <AppText style={styles.statLabel}>العربون المحتجز</AppText>
            <AppText style={[styles.statValue, { color: colors.green }]}>{formatEGP(stats.held)}</AppText>
          </View>
        </View>
      </View>
    ) : null;

  const renderRow = ({ item: row }: { item: RepairRow }) => {
    const remaining = remainingOnCustomer(row);
    const tone = STATUS_TONE[row.status];
    return (
      <Pressable
        onPress={() => onOpen(row.id)}
        accessibilityRole="button"
        accessibilityLabel={`تذكرة رقم ${row.number}`}
        style={({ pressed }) => [styles.ticket, pressed ? styles.ticketPressed : null]}
      >
        <View style={styles.ticketBody}>
          <View style={styles.ticketTop}>
            <View style={styles.ticketId}>
              <View style={styles.wrenchBadge}>
                <Icon name="wrench" size={18} color={colors.brand} />
              </View>
              <View style={styles.numberPill}>
                <AppText style={styles.number}>#{row.number}</AppText>
              </View>
            </View>
            <StatusChip tone={tone} label={STATUS_LABEL[row.status]} />
          </View>
          <AppText style={styles.name}>{row.customer_name}</AppText>
          <View style={styles.inline}>
            <Icon name="smartphone" size={14} color={colors.muted} />
            <AppText style={styles.text}>{row.device_model}</AppText>
          </View>
          <AppText style={styles.muted} numberOfLines={1}>{row.fault}</AppText>
          <View style={styles.ticketBottom}>
            <View style={styles.inline}>
              <Icon name="calendar" size={14} color={colors.muted} />
              <AppText style={styles.muted}>{receivedAgoLabel(row.received_at)}</AppText>
            </View>
            {canSeeMoney && remaining !== null && row.status !== "cancelled" ? (
              <AppText style={remaining > 0 ? styles.due : styles.paid}>
                {remaining > 0 ? `المتبقي: ${formatEGP(remaining)}` : "مدفوعة بالكامل"}
              </AppText>
            ) : null}
          </View>
        </View>
        <View style={[styles.accent, { backgroundColor: statusColors[tone].fg }]} />
      </Pressable>
    );
  };

  return (
    <View style={styles.root}>
      <View style={styles.head}>
        <ScreenHeader
          icon="wrench"
          title="الصيانة"
          subtitle={`عدد التذاكر: ${total}`}
          actions={<IconButton icon="refresh-cw" label="تحديث" disabled={loading} onPress={reload} />}
        />
        <SearchBar
          value={search}
          onChangeText={onSearchChange}
          placeholder="رقم التذكرة أو الاسم أو التليفون أو الجهاز"
        />
        <FilterChips items={tabs} selected={tab} onSelect={onTabChange} />
      </View>

      <FlatList
        data={rows}
        keyExtractor={(row) => String(row.id)}
        renderItem={renderRow}
        ListHeaderComponent={statsHeader ?? undefined}
        ListEmptyComponent={
          !loading && !error ? <EmptyState message="لا توجد تذاكر هنا" /> : undefined
        }
        ListFooterComponent={
          loading ? (
            <LoadingState label="جارٍ التحميل..." />
          ) : error ? (
            <View style={styles.footer}>
              <ErrorBanner message={error} />
              <Button label="إعادة المحاولة" onPress={reload} />
            </View>
          ) : undefined
        }
        refreshControl={
          <RefreshControl
            refreshing={loading && rows.length > 0 && query.page === 1}
            onRefresh={reload}
            colors={[colors.brand]}
          />
        }
        onEndReachedThreshold={0.4}
        onEndReached={() => {
          if (!loading && !error && rows.length < total)
            setQuery((current) => ({ ...current, page: current.page + 1 }));
        }}
        contentContainerStyle={[
          styles.listContent,
          { paddingBottom: contentBottomPadding({ bottomInset: insets.bottom }) + FAB_CLEARANCE },
        ]}
        keyboardShouldPersistTaps="handled"
        showsVerticalScrollIndicator={false}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: colors.surface },
  head: {
    paddingHorizontal: layout.screenPaddingHorizontal,
    paddingTop: layout.screenPaddingTop,
    gap: spacing.sm,
    backgroundColor: colors.surface,
  },
  listContent: {
    paddingHorizontal: layout.screenPaddingHorizontal,
    paddingTop: spacing.sm,
    gap: spacing.md,
  },
  statsRow: { flexDirection: "row", gap: spacing.sm, marginBottom: spacing.xs },
  stat: {
    flex: 1,
    flexDirection: "row",
    alignItems: "center",
    gap: spacing.sm,
    borderRadius: radii.card,
    borderWidth: 1,
    padding: spacing.md,
  },
  statDue: { backgroundColor: colors.brandSoft, borderColor: colors.blueSoft },
  statHeld: { backgroundColor: colors.greenSoft, borderColor: colors.greenSoft },
  statIcon: {
    width: 38,
    height: 38,
    borderRadius: 12,
    backgroundColor: colors.white,
    alignItems: "center",
    justifyContent: "center",
  },
  statText: { flex: 1, gap: 2 },
  statLabel: { color: colors.muted, ...typeScale.caption },
  statValue: { fontSize: 15, fontWeight: "800" },
  ticket: {
    flexDirection: "row",
    backgroundColor: colors.white,
    borderRadius: radii.card,
    borderWidth: 1,
    borderColor: colors.line,
    overflow: "hidden",
  },
  ticketPressed: { opacity: 0.85 },
  ticketBody: { flex: 1, padding: layout.cardPadding, gap: spacing.xs },
  accent: { width: 6 },
  ticketTop: { flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
  ticketId: { flexDirection: "row", alignItems: "center", gap: spacing.sm },
  wrenchBadge: {
    width: 34,
    height: 34,
    borderRadius: 11,
    backgroundColor: colors.brandSoft,
    alignItems: "center",
    justifyContent: "center",
  },
  numberPill: {
    backgroundColor: colors.brandSoft,
    borderRadius: radii.pill,
    paddingHorizontal: spacing.md,
    paddingVertical: 4,
  },
  number: { color: colors.brand, ...typeScale.section },
  name: { color: colors.text, ...typeScale.title },
  inline: { flexDirection: "row", alignItems: "center", gap: 6 },
  text: { color: colors.text, ...typeScale.body },
  muted: { color: colors.muted, ...typeScale.secondary },
  ticketBottom: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    marginTop: spacing.xs,
  },
  due: { color: colors.red, ...typeScale.label },
  paid: { color: colors.green, ...typeScale.label },
  footer: { gap: spacing.sm },
});
