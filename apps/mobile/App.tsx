import { StatusBar } from "expo-status-bar";
import { I18nManager, StyleSheet, View } from "react-native";
import { SafeAreaProvider, SafeAreaView } from "react-native-safe-area-context";
import { AppText, ConnectionChip, LoadingState, colors } from "./src/components/ui";
import { AppShell } from "./src/navigation/AppShell";
import { NavigationProvider } from "./src/navigation/NavigationProvider";
import { LoginScreen } from "./src/screens/LoginScreen";
import { PairingScreen } from "./src/screens/PairingScreen";
import { AuthProvider, useAuth } from "./src/state/AuthProvider";
import { ConnectionProvider, useConnection } from "./src/state/ConnectionProvider";
import { PermissionsProvider } from "./src/state/PermissionsProvider";

I18nManager.allowRTL(true);
I18nManager.forceRTL(true);

function Root() {
  const connection = useConnection();
  const auth = useAuth();

  if (connection.status === "loading" || auth.status === "loading") {
    return (
      <SafeAreaView style={styles.safe} edges={["top"]}>
        <StatusBar style="dark" />
        <LoadingState label="جارٍ تجهيز كاشير..." />
      </SafeAreaView>
    );
  }

  return (
    <SafeAreaView style={styles.safe} edges={["top"]}>
      <StatusBar style="dark" />
      <View style={styles.topBar}>
        <ConnectionChip />
        <View style={styles.brand}>
          <View style={styles.logo}>
            <View style={styles.logoInner} />
          </View>
          <AppText style={styles.brandName}>كاشير</AppText>
        </View>
      </View>

      {auth.pairingNeeded ? (
        <PairingScreen />
      ) : auth.me?.user ? (
        <PermissionsProvider me={auth.me}>
          <NavigationProvider>
            <AppShell />
          </NavigationProvider>
        </PermissionsProvider>
      ) : (
        <LoginScreen />
      )}
    </SafeAreaView>
  );
}

export default function App() {
  return (
    <SafeAreaProvider>
      <ConnectionProvider>
        <AuthProvider>
          <Root />
        </AuthProvider>
      </ConnectionProvider>
    </SafeAreaProvider>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: colors.surface },
  topBar: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: 16,
    paddingTop: 8,
    paddingBottom: 4,
  },
  brand: { flexDirection: "row", alignItems: "center", gap: 8 },
  logo: {
    width: 28,
    height: 28,
    borderRadius: 8,
    backgroundColor: colors.brand,
    alignItems: "center",
    justifyContent: "center",
  },
  logoInner: {
    width: 10,
    height: 10,
    borderRadius: 3,
    backgroundColor: colors.greenSoft,
  },
  brandName: { color: colors.navy, fontSize: 18, fontWeight: "800" },
});
