import { formatEGP } from "@cashier/shared";
import { useEffect, useState } from "react";
import { FlatList, Linking, Pressable, RefreshControl, StyleSheet, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { Icon } from "../components/Icon";
import {
  AppText,
  Button,
  EmptyState,
  ErrorBanner,
  FilterChips,
  LoadingState,
  SearchBar,
  StatusChip,
} from "../components/ui";
import { api, ApiError } from "../lib/api";
import { useAuth } from "../state/AuthProvider";
import { useFeedback } from "../ui/FeedbackProvider";
import { usePermissions } from "../state/PermissionsProvider";
import { colors, contentBottomPadding, layout, radii, spacing, typeScale } from "../theme";
import { ListCount, SummaryStrip } from "../inventory/parts";
import {
  canSeeRepairMoney,
  mergePage,
  receivedAgoLabel,
  remainingOnCustomer,
  repairActionAllowed,
  technicianDisplayName,
  repairTabs,
  STATUS_LABEL,
  STATUS_TONE,
  TAB_ICON,
  type RepairRow,
  type RepairStats,
} from "./logic";
import { telUrl, whatsappUrl } from "./contact";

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
  onOpen: (id: number, intent?: "deliver") => void;
}) {
  const { handleError } = useAuth();
  const { can, isOwner } = usePermissions();
  const { toast } = useFeedback();
  const insets = useSafeAreaInsets();
  const canSeeMoney = canSeeRepairMoney(isOwner, can);
  const [rows, setRows] = useState<RepairRow[]>([]);
  const [total, setTotal] = useState(0);
  const [stats, setStats] = useState<RepairStats | null>(null);
  const [query, setQuery] = useState({ tab, search, page: 1, version: 0 });
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<number | null>(null);

  // A new tab or search starts again from page 1 in a single state change.
  if (query.tab !== tab || query.search !== search) {
    setQuery({ tab, search, page: 1, version: query.version });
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
  const initialLoading = loading && rows.length === 0;
  const revalidating = loading && rows.length > 0 && query.page === 1;
  const openLink = (url: string | null) => {
    if (!url) return;
    Linking.openURL(url).catch(() => toast({ message: "التطبيق المطلوب مش متاح على الجهاز ده.", tone: "error" }));
  };

  async function quickStart(row: RepairRow) {
    if (busyId !== null) return;
    setBusyId(row.id);
    try {
      await api.setRepairStatus(row.id, "in_progress");
      reload();
    } catch (e) {
      if (e instanceof ApiError && (e.status === 0 || e.code === "TIMEOUT")) {
        toast({ message: "تعذر التأكد من بدء الصيانة. حدّث القائمة قبل ما تعيد المحاولة.", tone: "warning" });
        reload();
      } else if (e instanceof ApiError && e.code === "REPAIR_ASSIGNED_TO_OTHER") {
        toast({ message: e.messageAr || "التذكرة دي على فني تاني", tone: "warning" });
        reload();
      } else {
        const view = await handleError(e);
        if (view.action !== "pairing" && view.action !== "reenterKey" && view.action !== "clearSession")
          toast({ message: view.message, tone: "error" });
      }
    } finally {
      setBusyId(null);
    }
  }
  const tabs = repairTabs(can).map((item) => ({ ...item, icon: TAB_ICON[item.key] }));

  const summary =
    canSeeMoney && stats ? (
      <SummaryStrip
        cells={[
          {
            key: "due",
            label: "المتبقي على العملاء",
            value: formatEGP(stats.due),
            valuePiasters: stats.due,
            tone: colors.brand,
          },
          {
            key: "held",
            label: "العربون المحتجز",
            value: formatEGP(stats.held),
            valuePiasters: stats.held,
            tone: colors.green,
          },
        ]}
      />
    ) : null;

  const countText = total === 1 ? "تذكرة واحدة" : `${total} تذكرة`;

  const listHeader = (
    <View style={styles.listHeader}>
      {summary}
      <ListCount text={countText} />
    </View>
  );

  const renderRow = ({ item: row, index }: { item: RepairRow; index: number }) => {
    const remaining = remainingOnCustomer(row);
    const tone = STATUS_TONE[row.status];
    const techName = technicianDisplayName(row);
    const showStart = repairActionAllowed(row, "start");
    const showDeliver = repairActionAllowed(row, "deliver");
    const showMoney = canSeeMoney && remaining !== null && row.status !== "cancelled";
    return (
      <View style={[styles.row, index === 0 ? styles.rowFirst : null]}>
        <Pressable
          onPress={() => onOpen(row.id)}
          accessibilityRole="button"
          accessibilityLabel={`تذكرة رقم ${row.number} لـ ${row.customer_name}`}
          style={({ pressed }) => [styles.rowMain, pressed ? styles.rowPressed : null]}
        >
          <View style={styles.wrenchBadge}>
            <Icon name="wrench" size={18} color={colors.brand} />
          </View>
          <View style={styles.rowBody}>
            <View style={styles.titleLine}>
              <AppText style={styles.name} numberOfLines={1}>
                {row.customer_name}
              </AppText>
              <StatusChip tone={tone} label={STATUS_LABEL[row.status]} />
            </View>
            <AppText style={styles.muted} numberOfLines={1}>
              #{row.number} · {row.device_model}
            </AppText>
            <AppText style={styles.muted} numberOfLines={1}>
              {row.fault}
            </AppText>
            <View style={styles.inline}>
              <Icon name="calendar" size={13} color={colors.muted} />
              <AppText style={styles.caption} numberOfLines={1}>
                {receivedAgoLabel(row.received_at)}
                {techName ? ` · على ${techName}` : ""}
              </AppText>
            </View>
          </View>
          <View style={styles.rowEnd}>
            {showMoney ? (
              <AppText
                style={[remaining > 0 ? styles.due : styles.paid, styles.rowMoney]}
                numberOfLines={1}
                adjustsFontSizeToFit
                minimumFontScale={0.7}
              >
                {remaining > 0 ? formatEGP(remaining) : "مدفوعة"}
              </AppText>
            ) : null}
          </View>
        </Pressable>

        <View style={styles.rowActions}>
          <AppText style={styles.phone} numberOfLines={1}>
            {row.customer_phone}
          </AppText>
          <View style={styles.contactButtons}>
            <Pressable
              onPress={() => openLink(telUrl(row.customer_phone))}
              accessibilityRole="button"
              accessibilityLabel={`اتصال بـ ${row.customer_name}`}
              style={({ pressed }) => [styles.contactButton, pressed ? styles.rowPressed : null]}
            >
              <Icon name="phone" size={17} color={colors.brand} />
            </Pressable>
            <Pressable
              onPress={() => openLink(whatsappUrl(row.customer_phone))}
              accessibilityRole="button"
              accessibilityLabel={`واتساب ${row.customer_name}`}
              style={({ pressed }) => [
                styles.contactButton,
                styles.whatsappButton,
                pressed ? styles.rowPressed : null,
              ]}
            >
              <Icon name="message-circle" size={17} color={colors.green} />
            </Pressable>
          </View>
        </View>

        {showStart || showDeliver ? (
          <View style={styles.quickRow}>
            {showStart ? (
              <Pressable
                onPress={() => void quickStart(row)}
                disabled={busyId !== null}
                accessibilityRole="button"
                accessibilityLabel="بدء الصيانة"
                style={({ pressed }) => [styles.quickAction, pressed ? styles.rowPressed : null]}
              >
                <Icon name="wrench" size={15} color={colors.brand} />
                <AppText style={styles.quickActionText}>
                  {busyId === row.id ? "جارٍ البدء..." : "بدء الصيانة"}
                </AppText>
              </Pressable>
            ) : null}
            {showDeliver ? (
              <Pressable
                onPress={() => onOpen(row.id, "deliver")}
                accessibilityRole="button"
                accessibilityLabel="تسليم"
                style={({ pressed }) => [
                  styles.quickAction,
                  styles.quickActionReady,
                  pressed ? styles.rowPressed : null,
                ]}
              >
                <Icon name="package-check" size={15} color={colors.green} />
                <AppText style={[styles.quickActionText, styles.quickActionReadyText]}>تسليم</AppText>
              </Pressable>
            ) : null}
          </View>
        ) : null}
      </View>
    );
  };

  return (
    <View style={styles.root}>
      <View style={styles.head}>
        <SearchBar
          value={search}
          onChangeText={onSearchChange}
          placeholder="رقم التذكرة أو الاسم أو التليفون أو الجهاز"
        />
        <FilterChips items={tabs} selected={tab} onSelect={onTabChange} />
      </View>

      {revalidating ? <View style={styles.revalidateRow}><AppText style={styles.revalidateText}>جارٍ التحديث...</AppText></View> : null}
      <FlatList
        data={rows}
        keyExtractor={(row) => String(row.id)}
        renderItem={renderRow}
        ListHeaderComponent={listHeader}
        ListEmptyComponent={
          initialLoading ? (
            <LoadingState variant="list" />
          ) : !loading && !error ? (
            <EmptyState
              message={
                search.trim() || tab !== "all"
                  ? "مفيش تذاكر بالبحث أو الفلتر ده"
                  : "لا توجد تذاكر هنا"
              }
            />
          ) : undefined
        }
        ListFooterComponent={
          loading && !revalidating && !initialLoading ? (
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
            refreshing={revalidating}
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
        style={revalidating ? styles.listStale : undefined}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, width: "100%", maxWidth: 720, alignSelf: "center", backgroundColor: "transparent" },
  head: {
    paddingHorizontal: layout.screenPaddingHorizontal,
    paddingTop: layout.screenPaddingTop,
    gap: spacing.sm,
    backgroundColor: "transparent",
  },
  listContent: { paddingTop: spacing.sm },
  listHeader: { gap: spacing.sm, paddingBottom: spacing.sm },
  row: {
    backgroundColor: colors.white,
    paddingHorizontal: layout.screenPaddingHorizontal,
    paddingVertical: spacing.md,
    borderBottomWidth: 1,
    borderBottomColor: colors.lineSoft,
    gap: spacing.sm,
  },
  rowFirst: { borderTopWidth: 1, borderTopColor: colors.lineSoft },
  rowMain: { flexDirection: "row", alignItems: "flex-start", gap: spacing.md },
  rowPressed: { opacity: 0.85 },
  wrenchBadge: {
    width: 40,
    height: 40,
    borderRadius: 12,
    backgroundColor: colors.brandSoft,
    alignItems: "center",
    justifyContent: "center",
  },
  rowBody: { flex: 1, gap: 2 },
  titleLine: { flexDirection: "row", alignItems: "center", gap: spacing.sm },
  name: { flexShrink: 1, color: colors.text, ...typeScale.section },
  inline: { flexDirection: "row", alignItems: "center", gap: 6 },
  muted: { color: colors.muted, ...typeScale.secondary },
  caption: { color: colors.muted, ...typeScale.caption },
  rowEnd: { alignItems: "flex-end", justifyContent: "flex-start", minWidth: 72 },
  rowMoney: { ...typeScale.label, fontWeight: "800" },
  due: { color: colors.red },
  paid: { color: colors.green },
  rowActions: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: spacing.md,
    borderTopWidth: 1,
    borderTopColor: colors.lineSoft,
    paddingTop: spacing.sm,
  },
  phone: { color: colors.text, ...typeScale.body },
  contactButtons: { flexDirection: "row", alignItems: "center", gap: spacing.sm },
  contactButton: {
    width: 44,
    height: 44,
    borderRadius: 22,
    backgroundColor: colors.brandSoft,
    alignItems: "center",
    justifyContent: "center",
  },
  whatsappButton: { backgroundColor: colors.greenSoft },
  quickRow: { flexDirection: "row", alignItems: "center", gap: spacing.sm },
  quickAction: {
    flexDirection: "row",
    alignItems: "center",
    gap: spacing.xs,
    paddingHorizontal: spacing.md,
    minHeight: 44,
    borderRadius: radii.pill,
    backgroundColor: colors.brandSoft,
    borderWidth: 1,
    borderColor: colors.blueSoft,
  },
  quickActionReady: { backgroundColor: colors.greenSoft, borderColor: colors.greenSoft },
  quickActionText: { color: colors.brand, ...typeScale.caption, fontWeight: "700" },
  quickActionReadyText: { color: colors.green },
  footer: { gap: spacing.sm, paddingHorizontal: layout.screenPaddingHorizontal },
  listStale: { opacity: 0.55 },
  revalidateRow: { paddingHorizontal: layout.screenPaddingHorizontal, paddingBottom: spacing.xs },
  revalidateText: { color: colors.muted, ...typeScale.caption },
});
