import { useEffect } from "react";
import { Pressable, StyleSheet, View } from "react-native";
import { AppText, Card, ErrorBanner, Screen, Subtitle, Title } from "../components/ui";
import { colors, layout, radii, spacing } from "../theme";
import { Icon } from "../components/Icon";
import { SalesCartProvider } from "../sales/SalesCartContext";
import { useAuth } from "../state/AuthProvider";
import { AccountScreen } from "../screens/AccountScreen";
import { DashboardScreen } from "../screens/DashboardScreen";
import { ForbiddenScreen } from "../screens/ForbiddenScreen";
import { PlaceholderScreen } from "../screens/PlaceholderScreen";
import { RepairsScreen } from "../screens/RepairsScreen";
import { SalesHome as SalesScreen } from "../sales/SalesHome";
import { InventoryHome } from "../inventory/InventoryHome";
import { PurchasesHome } from "../purchases/PurchasesHome";
import { SuppliersHome } from "../suppliers/SuppliersHome";
import { CustomersHome } from "../customers/CustomersHome";
import { AppBackground } from "../components/AppBackground";
import { AppHeader, OfflineBanner } from "../components/AppHeader";
import { ToastViewport } from "../ui/FeedbackProvider";
import { ShimmerProvider } from "../components/Skeleton";
import { TabBar } from "./TabBar";
import { TabBarVisibilityProvider, useTabBarHidden } from "./TabBarVisibility";
import { QuickActionProvider } from "./QuickActionContext";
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
              <View style={styles.moreIcon}>
                <Icon name={screen.icon} size={20} color={colors.navy} />
              </View>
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

  if (currentScreen.route === "dashboard") return <DashboardScreen />;
  if (currentScreen.route === "sales") return <SalesScreen />;
  if (currentScreen.route === "repairs") return <RepairsScreen />;
  if (currentScreen.route === "inventory") return <InventoryHome />;
  if (currentScreen.route === "purchases") return <PurchasesHome />;
  if (currentScreen.route === "suppliers") return <SuppliersHome />;
  if (currentScreen.route === "customers") return <CustomersHome />;
  if (currentScreen.route === "account") return <AccountScreen />;
  if (currentScreen.placeholder) {
    return <PlaceholderScreen title={currentScreen.title} />;
  }
  return <PlaceholderScreen title={currentScreen.title} />;
}

function ShellBody() {
  const { forbiddenMessage, clearForbidden } = useAuth();
  const { currentRoute } = useNavigation();
  const tabBarHidden = useTabBarHidden();

  useEffect(() => {
    clearForbidden();
  }, [currentRoute, clearForbidden]);

  return (
    <SalesCartProvider>
      <AppBackground>
        <ShimmerProvider>
          <View style={styles.container}>
          {tabBarHidden ? null : <AppHeader />}
          <OfflineBanner />
          {forbiddenMessage ? (
            <View style={styles.bannerWrap}>
              <ErrorBanner message={forbiddenMessage} onPress={clearForbidden} />
            </View>
          ) : null}
          <ToastViewport />
          <View style={styles.content}>
            <CurrentScreen />
          </View>
          {tabBarHidden ? null : <TabBar />}
          </View>
        </ShimmerProvider>
      </AppBackground>
    </SalesCartProvider>
  );
}

export function AppShell() {
  return (
    <TabBarVisibilityProvider>
      <QuickActionProvider>
        <ShellBody />
      </QuickActionProvider>
    </TabBarVisibilityProvider>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: "transparent" },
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
  moreIcon: { width: 24, alignItems: "center", justifyContent: "center" },
  moreLabel: {
    flex: 1,
    color: colors.text,
    fontSize: 16,
    fontWeight: "600",
  },
});
