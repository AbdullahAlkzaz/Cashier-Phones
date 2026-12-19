import { useState } from "react";
import { Image, Pressable, StyleSheet, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { Icon } from "../components/Icon";
import { NOTCH_DATA } from "./notchShape";
import { AppText, BottomSheet } from "../components/ui";
import { usePermissions } from "../state/PermissionsProvider";
import { colors, layout, radii, spacing } from "../theme";
import { MORE_ROUTE } from "./nav";
import { useNavigation } from "./NavigationProvider";
import { useFeedback } from "../ui/FeedbackProvider";
import { handlerForQuickAction } from "./quickActionHandlers";
import { contextActions, splitTabs, visibleQuickActions, type QuickAction } from "./quickActions";
import { useFabHidden } from "./TabBarVisibility";
import { useQuickActionOverride } from "./QuickActionContext";
import { resolveQuickAction } from "./quickActionResolver";

const BAR_HEIGHT = 60;
const NOTCH_WIDTH = 112;
const FAB_SIZE = 52;
const FAB_RISE = 28;

interface TabItem {
  key: string;
  route: string;
  icon: string;
  label: string;
  active: boolean;
}

export function TabBar() {
  const { toast } = useFeedback();
  const { currentRoute, navigate, layout: navLayout } = useNavigation();
  const { can } = usePermissions();
  const insets = useSafeAreaInsets();
  const [sheetOpen, setSheetOpen] = useState(false);
  const [chooserOpen, setChooserOpen] = useState(false);
  const fabHidden = useFabHidden();
  const override = useQuickActionOverride();
  const actions = visibleQuickActions(can);
  const currentActions = contextActions(currentRoute, can);
  const resolved = resolveQuickAction({ override, routeActions: currentActions, allActions: actions });
  const current = currentActions[0];
  const moreActive =
    currentRoute === MORE_ROUTE ||
    navLayout.more.some((screen) => screen.route === currentRoute);

  const items: TabItem[] = [
    ...navLayout.tabs.map((screen) => ({
      key: screen.id,
      route: screen.route,
      icon: screen.icon,
      label: screen.tabLabel,
      active: screen.route === currentRoute,
    })),
    ...(navLayout.more.length > 0
      ? [{ key: "__more__", route: MORE_ROUTE, icon: "menu", label: "المزيد", active: moreActive }]
      : []),
  ];
  const hasFab = !fabHidden && resolved.kind !== "hidden" && resolved.kind !== "none";
  const { start, end } = splitTabs(items, hasFab);

  function run(action: QuickAction) {
    if (!action.available) {
      toast({ message: "الشاشة دي لسه قيد التجهيز وهتتفعّل في التحديث القادم.", tone: "info" });
      return;
    }
    handlerForQuickAction(action)?.();
    navigate(action.route);
  }

  const renderActionRow = (action: QuickAction) => (
    <Pressable
      key={action.key}
      accessibilityRole="button"
      accessibilityLabel={action.label}
      onPress={() => {
        setSheetOpen(false);
        setChooserOpen(false);
        run(action);
      }}
      style={[styles.actionRow, !action.available ? styles.actionRowOff : null]}
    >
      <View style={styles.actionIcon}>
        <Icon name={action.icon} size={22} color={colors.brand} />
      </View>
      <AppText style={styles.actionLabel}>{action.label}</AppText>
      {!action.available ? <AppText style={styles.soon}>قريبًا</AppText> : null}
    </Pressable>
  );

  const renderTab = (item: TabItem) => (
    <Pressable
      key={item.key}
      accessibilityRole="tab"
      accessibilityState={{ selected: item.active }}
      accessibilityLabel={item.label}
      onPress={() => navigate(item.route)}
      style={styles.tab}
    >
      <Icon name={item.icon} size={layout.tabBarIconSize + 2} color={item.active ? colors.brand : colors.muted} />
      <AppText numberOfLines={1} style={[styles.label, item.active ? styles.labelActive : null]}>
        {item.label}
      </AppText>
    </Pressable>
  );

  const groupHeight = BAR_HEIGHT + insets.bottom;

  return (
    <>
      <View style={styles.wrap} pointerEvents="box-none">
        <View style={styles.row} accessibilityRole="tablist">
          <View
            style={[
              styles.group,
              { height: groupHeight },
              styles.groupStart,
              hasFab ? null : styles.groupEnd,
            ]}
          >
            {start.map(renderTab)}
          </View>
          {hasFab ? (
            <>
              <View style={{ width: NOTCH_WIDTH }}>
                <Image
                  source={{ uri: NOTCH_DATA }}
                  style={{ width: NOTCH_WIDTH, height: BAR_HEIGHT }}
                  resizeMode="stretch"
                  fadeDuration={0}
                  accessible={false}
                />
                <View style={{ height: insets.bottom, backgroundColor: colors.white }} />
              </View>
              <View style={[styles.group, { height: groupHeight }, styles.groupEnd]}>
                {end.map(renderTab)}
              </View>
            </>
          ) : null}
        </View>
        {hasFab ? (
          <View style={styles.fabLayer} pointerEvents="box-none">
            <Pressable
              onPress={() => {
                if (resolved.kind === "registered") {
                  resolved.action.onPress();
                  return;
                }
                if (resolved.kind !== "route") return;
                if (!current) {
                  setSheetOpen(true);
                  return;
                }
                if (currentActions.length === 1) {
                  run(current);
                  return;
                }
                setChooserOpen(true);
              }}
              accessibilityRole="button"
              accessibilityLabel={
                resolved.kind === "registered"
                  ? resolved.action.label
                  : !current
                    ? "إضافة سريعة"
                    : currentActions.length === 1
                      ? current.label
                      : "إضافة جديدة"
              }
              style={({ pressed }) => [styles.fab, pressed ? styles.fabPressed : null]}
            >
              <Icon name="plus" size={24} color={colors.white} />
            </Pressable>
          </View>
        ) : null}
      </View>

      <BottomSheet visible={chooserOpen} onClose={() => setChooserOpen(false)} title="إضافة جديدة">
        {currentActions.map(renderActionRow)}
      </BottomSheet>

      <BottomSheet visible={sheetOpen} onClose={() => setSheetOpen(false)} title="إضافة سريعة">
        {actions.map(renderActionRow)}
      </BottomSheet>
    </>
  );
}

export const TAB_BAR_HEIGHT = layout.tabBarHeight;

const styles = StyleSheet.create({
  wrap: { position: "absolute", left: 0, right: 0, bottom: 0, paddingTop: FAB_RISE },
  row: { flexDirection: "row", alignItems: "flex-end" },
  group: {
    flex: 1,
    flexDirection: "row",
    alignItems: "flex-start",
    backgroundColor: colors.white,
    borderTopWidth: 1,
    borderColor: colors.line,
    paddingTop: spacing.sm,
  },
  groupStart: { borderTopStartRadius: 26 },
  groupEnd: { borderTopEndRadius: 26 },
  tab: { flex: 1, alignItems: "center", gap: 3, paddingVertical: 2 },
  label: { color: colors.muted, fontSize: 11, fontWeight: "600" },
  labelActive: { color: colors.brand, fontWeight: "800" },
  fabLayer: { position: "absolute", top: 0, left: 0, right: 0, alignItems: "center" },
  fab: {
    width: FAB_SIZE,
    height: FAB_SIZE,
    borderRadius: FAB_SIZE / 2,
    backgroundColor: colors.brand,
    alignItems: "center",
    justifyContent: "center",
    shadowColor: colors.navy,
    shadowOpacity: 0.22,
    shadowRadius: 8,
    shadowOffset: { width: 0, height: 4 },
    elevation: 5,
  },
  fabPressed: { backgroundColor: colors.brandDark },
  actionRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: spacing.md,
    minHeight: 56,
    borderRadius: radii.input,
    borderWidth: 1,
    borderColor: colors.line,
    paddingHorizontal: spacing.md,
  },
  actionRowOff: { opacity: 0.55 },
  actionIcon: {
    width: 40,
    height: 40,
    borderRadius: 12,
    backgroundColor: colors.brandSoft,
    alignItems: "center",
    justifyContent: "center",
  },
  actionLabel: { flex: 1, color: colors.text, fontSize: 15, fontWeight: "700" },
  soon: { color: colors.muted, fontSize: 12, fontWeight: "600" },
});
