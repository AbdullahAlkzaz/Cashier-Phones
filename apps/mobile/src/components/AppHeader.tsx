import { StyleSheet, View } from "react-native";
import { AppText, ConnectionDot } from "./ui";
import { Icon } from "./Icon";
import { describeConnection } from "../lib/connectionIndicator";
import { useConnection } from "../state/ConnectionProvider";
import { useNavigation } from "../navigation/NavigationProvider";
import { resolveAppHeaderScreen } from "../navigation/header";
import { colors, layout, spacing, typeScale } from "../theme";
import { MOBILE_SCREENS } from "../navigation/screens";

/**
 * Main header for tab screens (hidden with tab bar on detail/form screens).
 * One row: [icon + current page title] ... [connection dot]. No brand logo/name.
 */
export function AppHeader() {
  const { currentRoute } = useNavigation();
  const screen = resolveAppHeaderScreen(currentRoute, MOBILE_SCREENS);

  return (
    <View style={styles.header}>
      <View style={styles.titleRow}>
        <View style={styles.iconBadge}>
          <Icon name={screen.icon} size={20} color={colors.brand} />
        </View>
        <AppText style={styles.title} numberOfLines={1} ellipsizeMode="tail">
          {screen.title}
        </AppText>
      </View>
      <ConnectionDot />
    </View>
  );
}

/** Only when the app cannot reach the cashier: money and stock actions are blocked, data is read-only. */
export function OfflineBanner() {
  const { mode, status } = useConnection();
  const info = describeConnection(mode);
  if (status !== "ready" || !info.offline) return null;
  return (
    <View style={styles.banner} accessibilityRole="alert">
      <Icon name="wifi-off" size={16} color={colors.red} />
      <AppText style={styles.bannerText}>غير متصل، العرض للقراءة فقط</AppText>
    </View>
  );
}

const styles = StyleSheet.create({
  header: {
    minHeight: 44,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: layout.screenPaddingHorizontal,
    paddingTop: spacing.sm,
    paddingBottom: spacing.sm,
    gap: spacing.md,
  },
  titleRow: { flexDirection: "row", alignItems: "center", gap: spacing.sm, flex: 1, minWidth: 0 },
  iconBadge: {
    width: 32,
    height: 32,
    borderRadius: 10,
    backgroundColor: colors.brandSoft,
    alignItems: "center",
    justifyContent: "center",
  },
  title: { color: colors.navy, ...typeScale.section, flexShrink: 1 },
  banner: {
    flexDirection: "row",
    alignItems: "center",
    gap: spacing.sm,
    paddingHorizontal: layout.screenPaddingHorizontal,
    paddingVertical: spacing.sm,
    backgroundColor: colors.redSoft,
    borderBottomWidth: 1,
    borderBottomColor: colors.lineSoft,
  },
  bannerText: { flex: 1, color: colors.red, fontSize: 13, fontWeight: "700" },
});
