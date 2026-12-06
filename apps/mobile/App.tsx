import { StatusBar } from "expo-status-bar";
import { I18nManager, StyleSheet } from "react-native";
import { SafeAreaProvider, SafeAreaView } from "react-native-safe-area-context";
import { LoadingState, colors } from "./src/components/ui";
import { AppHeader } from "./src/components/AppHeader";
import { AppShell } from "./src/navigation/AppShell";
import { NavigationProvider } from "./src/navigation/NavigationProvider";
import { LoginScreen } from "./src/screens/LoginScreen";
import { PairingScreen } from "./src/screens/PairingScreen";
import { RemoteOwnerOnlyScreen } from "./src/screens/RemoteOwnerOnlyScreen";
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

  // The header of the signed-in app lives in AppShell, so it can hide together with the bottom bar.
  return (
    <SafeAreaView style={styles.safe} edges={["top"]}>
      <StatusBar style="dark" />
      {auth.pairingNeeded ? (
        <>
          <AppHeader />
          <PairingScreen />
        </>
      ) : auth.remoteOwnerOnlyMessage ? (
        <>
          <AppHeader />
          <RemoteOwnerOnlyScreen />
        </>
      ) : auth.me?.user ? (
        <PermissionsProvider me={auth.me}>
          <NavigationProvider>
            <AppShell />
          </NavigationProvider>
        </PermissionsProvider>
      ) : (
        <>
          <AppHeader />
          <LoginScreen />
        </>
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
});
