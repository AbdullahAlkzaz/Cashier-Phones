import { StyleSheet, View } from "react-native";
import { AppText } from "./ui";
import { Icon } from "./Icon";
import { describeConnection } from "../lib/connectionIndicator";
import { useConnection } from "../state/ConnectionProvider";
import { colors, layout, radii, spacing } from "../theme";

const DOT_COLOR = {
  ok: colors.green,
  remote: colors.brand,
  offline: colors.red,
} as const;

/** Small coloured dot instead of a word: green = shop network, blue = remote, red = offline. */
function ConnectionDot() {
  const { mode } = useConnection();
  const info = describeConnection(mode);
  return (
    <View
      accessible
      accessibilityRole="image"
      accessibilityLabel={info.label}
      style={[styles.dot, { backgroundColor: DOT_COLOR[info.tone] }]}
    />
  );
}

/** Brand + connection dot. Shown on the main screens only; full-screen pages use AppBar alone. */
export function AppHeader() {
  return (
    <View style={styles.header}>
      <View style={styles.brand}>
        <View style={styles.logo}>
          <Icon name="store" size={18} color={colors.white} />
        </View>
        <AppText style={styles.brandName}>كاشير</AppText>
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
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: layout.screenPaddingHorizontal,
    paddingTop: spacing.sm,
    paddingBottom: spacing.sm,
  },
  brand: { flexDirection: "row", alignItems: "center", gap: spacing.sm },
  logo: {
    width: 32,
    height: 32,
    borderRadius: 10,
    backgroundColor: colors.brand,
    alignItems: "center",
    justifyContent: "center",
  },
  brandName: { color: colors.navy, fontSize: 18, fontWeight: "800" },
  dot: { width: 10, height: 10, borderRadius: radii.pill },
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
