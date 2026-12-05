import { useEffect } from "react";
import { Pressable, StyleSheet, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { AppText, Card, ErrorBanner, Screen, Subtitle, Title } from "../components/ui";
import { colors, contentBottomPadding, layout, radii, spacing } from "../theme";
import { SalesCartProvider } from "../sales/SalesCartContext";
import { useAuth } from "../state/AuthProvider";
import { AccountScreen } from "../screens/AccountScreen";
import { ForbiddenScreen } from "../screens/ForbiddenScreen";
import { PlaceholderScreen } from "../screens/PlaceholderScreen";
import { SalesScreen } from "../screens/SalesScreen";
import { SearchScreen } from "../screens/SearchScreen";
import { TabBar } from "./TabBar";
import { MORE_ROUTE } from "./nav";
import { useNavigation } from "./NavigationProvider";

function MoreScreen() {
  const { layout, navigate } = useNavigation();
  return (
    <Screen>
      <Card>
        <Title>المزيد</Title>
        <Subtitle>اختر شاشة للانتقال إليها.</Subtitle>
        <View style={styles.moreList}>
          {layout.more.map((screen) => (
            <Pressable
              key={screen.id}
              accessibilityRole="button"
              accessibilityLabel={screen.title}
              onPress={() => navigate(screen.route)}
              style={styles.moreItem}
            >
              <AppText style={styles.moreIcon}>{screen.icon}</AppText>
              <AppText style={styles.moreLabel}>{screen.title}</AppText>
            </Pressable>
          ))}
        </View>
      </Card>
    </Screen>
  );
}

function CurrentScreen() {
  const { currentRoute, currentScreen, canAccessCurrent, isMoreRoute } =
    useNavigation();

  if (isMoreRoute) return <MoreScreen />;
  if (!currentScreen) return <ForbiddenScreen />;
  if (!canAccessCurrent) return <ForbiddenScreen />;

  if (currentScreen.route === "search") return <SearchScreen />;
  if (currentScreen.route === "sales") return <SalesScreen />;
  if (currentScreen.route === "account") return <AccountScreen />;
  if (currentScreen.placeholder) {
    return <PlaceholderScreen title={currentScreen.title} />;
  }
  return <PlaceholderScreen title={currentScreen.title} />;
}

export function AppShell() {
  const { forbiddenMessage, clearForbidden } = useAuth();
  const { currentRoute } = useNavigation();
  const insets = useSafeAreaInsets();

  useEffect(() => {
    clearForbidden();
  }, [currentRoute, clearForbidden]);

  return (
    <SalesCartProvider>
      <View style={styles.container}>
        {forbiddenMessage ? (
          <View style={styles.bannerWrap}>
            <ErrorBanner message={forbiddenMessage} onPress={clearForbidden} />
          </View>
        ) : null}
        <View style={styles.content}>
          <CurrentScreen />
        </View>
        <TabBar />
      </View>
    </SalesCartProvider>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: colors.surface },
  bannerWrap: { paddingHorizontal: spacing.lg, paddingTop: spacing.sm },
  content: { flex: 1 },
  moreList: { gap: spacing.sm },
  moreItem: {
    minHeight: 44,
    borderRadius: radii.input,
    borderWidth: 1,
    borderColor: colors.line,
    backgroundColor: colors.white,
    paddingHorizontal: spacing.lg,
    flexDirection: "row",
    alignItems: "center",
    gap: spacing.md,
  },
  moreIcon: { fontSize: 18, color: colors.navy, width: 24, textAlign: "center" },
  moreLabel: {
    flex: 1,
    color: colors.text,
    fontSize: 16,
    fontWeight: "600",
    textAlign: "right",
  },
});
