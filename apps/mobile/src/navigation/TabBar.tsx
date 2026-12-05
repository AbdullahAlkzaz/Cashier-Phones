import { Pressable, StyleSheet, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { AppText } from "../components/ui";
import { colors, elevation, layout, radii, spacing } from "../theme";
import { MORE_ROUTE } from "./nav";
import { useNavigation } from "./NavigationProvider";

export function TabBar() {
  const { currentRoute, navigate, layout: navLayout } = useNavigation();
  const insets = useSafeAreaInsets();
  const moreActive =
    currentRoute === MORE_ROUTE ||
    navLayout.more.some((screen) => screen.route === currentRoute);

  const items = [
    ...navLayout.tabs.map((screen) => ({
      key: screen.id,
      route: screen.route,
      icon: screen.icon,
      label: screen.tabLabel,
      active: screen.route === currentRoute,
    })),
    ...(navLayout.more.length > 0
      ? [
          {
            key: "__more__",
            route: MORE_ROUTE,
            icon: "⋯",
            label: "المزيد",
            active: moreActive,
          },
        ]
      : []),
  ];

  return (
    <View style={[styles.wrap, { bottom: layout.tabBarBottomMargin + insets.bottom }]} pointerEvents="box-none">
      <View style={[styles.bar, elevation.floating]} accessibilityRole="tablist">
        {items.map((item) => (
          <Pressable
            key={item.key}
            accessibilityRole="tab"
            accessibilityState={{ selected: item.active }}
            accessibilityLabel={item.label}
            onPress={() => navigate(item.route)}
            style={[styles.tab, item.active ? styles.tabActive : null]}
          >
            <AppText style={[styles.icon, item.active ? styles.iconActive : null]}>
              {item.icon}
            </AppText>
            {item.active ? (
              <AppText numberOfLines={1} style={styles.labelActive}>
                {item.label}
              </AppText>
            ) : null}
          </Pressable>
        ))}
      </View>
    </View>
  );
}

export const TAB_BAR_HEIGHT = layout.tabBarHeight;

const styles = StyleSheet.create({
  wrap: {
    position: "absolute",
    left: layout.tabBarHorizontalMargin,
    right: layout.tabBarHorizontalMargin,
  },
  bar: {
    minHeight: layout.tabBarHeight,
    flexDirection: "row",
    alignItems: "center",
    backgroundColor: colors.white,
    borderRadius: radii.pill,
    padding: spacing.xs,
    gap: spacing.xs,
    borderWidth: 1,
    borderColor: colors.line,
  },
  tab: {
    flex: 1,
    minHeight: 44,
    borderRadius: radii.pill,
    alignItems: "center",
    justifyContent: "center",
    flexDirection: "row",
    gap: 4,
    paddingHorizontal: spacing.sm,
  },
  tabActive: {
    backgroundColor: colors.brand,
    paddingHorizontal: spacing.md,
  },
  icon: { fontSize: layout.tabBarIconSize, color: colors.muted },
  iconActive: { color: colors.white },
  labelActive: { color: colors.white, fontSize: 12, fontWeight: "700" },
});
