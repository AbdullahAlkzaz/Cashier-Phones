import { useEffect, useState } from "react";
import { Alert, FlatList, Pressable, RefreshControl, StyleSheet, View } from "react-native";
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
import { colors, contentBottomPadding, layout, radii, spacing, statusColors, typeScale } from "../theme";
import {
  WORKSHOP_SECTIONS,
  mergePage,
  receivedAgoLabel,
  repairActionAllowed,
  technicianDisplayName,
  repairTabs,
  STATUS_LABEL,
  STATUS_TONE,
  TAB_ICON,
  type RepairRow,
  type RepairStats,
  type WorkshopStatus,
} from "./logic";

const FAB_CLEARANCE = 30;
const SECTION_KEYS: WorkshopStatus[] = ["received", "in_progress", "ready"];

export function TechnicianWorkList({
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
  const { confirm: confirmDialog, toast } = useFeedback();
  const { can } = usePermissions();
  const insets = useSafeAreaInsets();

  const [section, setSection] = useState<WorkshopStatus>("received");
  const [rows, setRows] = useState<RepairRow[]>([]);
  const [total, setTotal] = useState(0);
  const [counts, setCounts] = useState<Partial<Record<WorkshopStatus, number>>>({});
  const [query, setQuery] = useState({ section: "received" as WorkshopStatus, search, page: 1, version: 0 });
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<number | null>(null);

  if (query.section !== section || query.search !== search) {
    setQuery({ section, search, page: 1, version: query.version });
    setRows([]);
    setTotal(0);
  }

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError(null);
    const timer = setTimeout(() => {
      api
        .listRepairs({ status: query.section, search: query.search, page: query.page })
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
    let cancelled = false;
    const timer = setTimeout(() => {
      void Promise.all(
        SECTION_KEYS.map(async (key) => {
          try {
            const result: RepairStats = await api.repairStats({ status: key, search: query.search });
            return [key, result.count] as const;
          } catch {
            return [key, undefined] as const;
          }
        }),
      ).then((entries) => {
        if (cancelled) return;
        setCounts((prev) => {
          const next = { ...prev };
          for (const [key, value] of entries) {
            if (typeof value === "number") next[key] = value;
          }
          return next;
        });
      });
    }, 250);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [query.search, query.version]);

  const reload = () => setQuery({ ...query, page: 1, version: query.version + 1 });

  async function runStatus(row: RepairRow, next: "in_progress" | "ready") {
    if (busyId !== null) return;
    setBusyId(row.id);
    try {
      await api.setRepairStatus(row.id, next);
      reload();
    } catch (e) {
      if (e instanceof ApiError && (e.status === 0 || e.code === "TIMEOUT")) {
        toast({
          message:
            next === "ready"
              ? "تعذر التأكد من إنهاء الصيانة. حدّث القائمة قبل ما تعيد المحاولة."
              : "تعذر التأكد من بدء الصيانة. حدّث القائمة قبل ما تعيد المحاولة.",
          tone: "warning",
        });
        reload();
      } else if (e instanceof ApiError && e.code === "REPAIR_ASSIGNED_TO_OTHER") {
        toast({ message: e.messageAr || "التذكرة دي على فني تاني", tone: "warning" });
        reload();
      } else {
        const view = await handleError(e);
        if (
          view.action !== "pairing" &&
          view.action !== "reenterKey" &&
          view.action !== "clearSession"
        ) {
          toast({ message: view.message, tone: "error" });
        }
      }
    } finally {
      setBusyId(null);
    }
  }

  async function confirmFinish(row: RepairRow) {
    const ok = await confirmDialog({
      title: "إنهاء الصيانة",
      message: "بعد الإنهاء مش هتقدر تضيف أو تلغي قطع. كمّل؟",
      confirmLabel: "إنهاء الصيانة",
      cancelLabel: "رجوع",
      tone: "danger",
    });
    if (ok) await runStatus(row, "ready");
  }

  const tabs = repairTabs(can).map((item) => ({ ...item, icon: TAB_ICON[item.key] }));
  const chips = WORKSHOP_SECTIONS.map((item) => ({
    key: item.key,
    label: `${item.label} (${counts[item.key] ?? "…"})`,
    icon: item.icon,
  }));

  const renderRow = ({ item: row }: { item: RepairRow }) => {
    const tone = STATUS_TONE[row.status];
    const techName = technicianDisplayName(row);
    const showStart = repairActionAllowed(row, "start");
    const showFinish = repairActionAllowed(row, "finish");
    return (
      <View style={styles.ticket}>
        <View style={styles.ticketBody}>
          <Pressable
            onPress={() => onOpen(row.id)}
            accessibilityRole="button"
            accessibilityLabel={`تذكرة رقم ${row.number}`}
            style={({ pressed }) => [styles.ticketPress, pressed ? styles.ticketPressed : null]}
          >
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
            <AppText style={styles.name}>{row.device_model}</AppText>
            <AppText style={styles.muted} numberOfLines={2}>{row.fault}</AppText>
            <View style={styles.inline}>
              <Icon name="calendar" size={14} color={colors.muted} />
              <AppText style={styles.muted}>{receivedAgoLabel(row.received_at)}</AppText>
            </View>
            {techName ? (
              <View style={styles.assignedRow}>
                <Icon name="user" size={14} color={colors.amber} />
                <AppText style={styles.assignedText}>على الجهاز: {techName}</AppText>
              </View>
            ) : null}
          </Pressable>

          {showStart ? (
            <Pressable
              onPress={() => void runStatus(row, "in_progress")}
              disabled={busyId !== null}
              accessibilityRole="button"
              accessibilityLabel="بدء الصيانة"
              style={({ pressed }) => [styles.quickAction, pressed ? styles.ticketPressed : null]}
            >
              <Icon name="wrench" size={14} color={colors.brand} />
              <AppText style={styles.quickActionText}>{busyId === row.id ? "جارٍ البدء..." : "بدء الصيانة"}</AppText>
            </Pressable>
          ) : null}
          {showFinish ? (
            <Pressable
              onPress={() => confirmFinish(row)}
              disabled={busyId !== null}
              accessibilityRole="button"
              accessibilityLabel="إنهاء الصيانة"
              style={({ pressed }) => [styles.quickAction, styles.quickActionReady, pressed ? styles.ticketPressed : null]}
            >
              <Icon name="circle-check" size={14} color={colors.green} />
              <AppText style={[styles.quickActionText, { color: colors.green }]}>
                {busyId === row.id ? "جارٍ الإنهاء..." : "إنهاء الصيانة"}
              </AppText>
            </Pressable>
          ) : null}
        </View>
        <View style={[styles.accent, { backgroundColor: statusColors[tone].fg }]} />
      </View>
    );
  };

  return (
    <View style={styles.root}>
      <View style={styles.head}>
        <AppText style={{ color: colors.muted, fontSize: 13, lineHeight: 18, fontWeight: '500' }}>{`عدد التذاكر: ${total}`}</AppText>
        <SearchBar
          value={search}
          onChangeText={onSearchChange}
          placeholder="رقم التذكرة أو التليفون أو الجهاز"
        />
        <FilterChips items={tabs} selected={tab} onSelect={onTabChange} />
        <FilterChips
          items={chips}
          selected={section}
          onSelect={(key) => setSection(key as WorkshopStatus)}
        />
      </View>

      <FlatList
        data={rows}
        keyExtractor={(row) => String(row.id)}
        renderItem={renderRow}
        ListEmptyComponent={
          !loading && !error ? <EmptyState message="لا توجد تذاكر في هذا القسم" /> : undefined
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
  root: { flex: 1, backgroundColor: "transparent" },
  head: {
    paddingHorizontal: layout.screenPaddingHorizontal,
    paddingTop: layout.screenPaddingTop,
    gap: spacing.sm,
    backgroundColor: "transparent",
  },
  listContent: {
    paddingHorizontal: layout.screenPaddingHorizontal,
    paddingTop: spacing.sm,
    gap: spacing.md,
  },
  ticket: {
    flexDirection: "row",
    backgroundColor: colors.white,
    borderRadius: radii.card,
    borderWidth: 1,
    borderColor: colors.line,
    overflow: "hidden",
  },
  ticketPressed: { opacity: 0.85 },
  ticketPress: { gap: spacing.xs },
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
  muted: { color: colors.muted, ...typeScale.secondary },
  assignedRow: { flexDirection: "row", alignItems: "center", gap: 6, marginTop: 2 },
  assignedText: { color: colors.amber, ...typeScale.caption, fontWeight: "700" },
  quickAction: {
    alignSelf: "flex-start",
    flexDirection: "row",
    alignItems: "center",
    gap: spacing.xs,
    marginTop: spacing.sm,
    paddingHorizontal: spacing.md,
    minHeight: 32,
    borderRadius: radii.pill,
    backgroundColor: colors.brandSoft,
    borderWidth: 1,
    borderColor: colors.blueSoft,
  },
  quickActionReady: { backgroundColor: colors.greenSoft, borderColor: colors.greenSoft },
  quickActionText: { color: colors.brand, ...typeScale.caption, fontWeight: "700" },
  footer: { gap: spacing.sm },
});
