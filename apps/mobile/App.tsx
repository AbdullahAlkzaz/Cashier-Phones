import { StatusBar } from "expo-status-bar";
import { I18nManager, StyleSheet, View } from "react-native";
import { SafeAreaProvider, SafeAreaView } from "react-native-safe-area-context";
import { BootScreen } from "./src/components/BootScreen";
import { ShimmerProvider } from "./src/components/Skeleton";
import { ToastViewport, FeedbackProvider } from "./src/ui/FeedbackProvider";
import { appBackground } from "./src/theme";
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
        <BootScreen
          connectionStatus={connection.status}
          authStatus={auth.status}
          onRetry={() => {
            void connection.refresh();
          }}
        />
      </SafeAreaView>
    );
  }

  // The header of the signed-in app lives in AppShell, so it can hide together with the bottom bar.
  return (
    <SafeAreaView style={styles.safe} edges={["top"]}>
      <StatusBar style="dark" />
      {auth.pairingNeeded ? (
        <View style={styles.content}>
          <PairingScreen />
          <ToastViewport />
        </View>
      ) : auth.remoteOwnerOnlyMessage ? (
        <View style={styles.content}>
          <RemoteOwnerOnlyScreen />
          <ToastViewport />
        </View>
      ) : auth.me?.user ? (
        <PermissionsProvider me={auth.me}>
          <NavigationProvider>
            <AppShell />
          </NavigationProvider>
        </PermissionsProvider>
      ) : (
        <View style={styles.content}>
          <LoginScreen />
          <ToastViewport />
        </View>
      )}
    </SafeAreaView>
  );
}

export default function App() {
  return (
    <SafeAreaProvider>
      <ConnectionProvider>
        <AuthProvider>
          <FeedbackProvider>
            <ShimmerProvider>
              <Root />
            </ShimmerProvider>
          </FeedbackProvider>
        </AuthProvider>
      </ConnectionProvider>
    </SafeAreaProvider>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: appBackground.base },
  content: { flex: 1 },
});
