import { useEffect, useState } from "react";
import { StyleSheet, View } from "react-native";
import { AppText, Button } from "./ui";
import { Skeleton } from "./Skeleton";
import { bootRetryVisible, bootStatusText, bootStep } from "../ui/loadingLogic";
import { appBackground, colors, spacing, typeScale } from "../theme";

export function BootScreen({
  connectionStatus,
  authStatus,
  onRetry,
  onOpenSettings,
}: {
  connectionStatus: "loading" | "ready";
  authStatus: "loading" | "ready";
  onRetry?: () => void | Promise<void>;
  onOpenSettings?: () => void;
}) {
  const [elapsedMs, setElapsedMs] = useState(0);
  useEffect(() => {
    const started = Date.now();
    const t = setInterval(() => setElapsedMs(Date.now() - started), 1000);
    return () => clearInterval(t);
  }, []);

  const step = bootStep(connectionStatus, authStatus);
  const showRetry = bootRetryVisible(elapsedMs, 8000);

  return (
    <View style={styles.root} accessibilityLabel="جارٍ تشغيل كاشير">
      <View style={styles.brandBlock}>
        <AppText style={styles.brand}>كاشير</AppText>
        <View style={styles.shimmerLine}>
          <Skeleton width="100%" height={6} radius={999} />
        </View>
        <AppText style={styles.status}>{bootStatusText(step)}</AppText>
      </View>
      {showRetry ? (
        <View style={styles.actions}>
          <AppText style={styles.hint}>يبدو أن الاتصال يأخذ وقتًا أطول من المعتاد.</AppText>
          {onRetry ? <Button label="إعادة المحاولة" onPress={() => void onRetry()} tone="secondary" /> : null}
          {onOpenSettings ? <Button label="إعدادات الاتصال" onPress={onOpenSettings} tone="secondary" /> : null}
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
    backgroundColor: appBackground.base,
    alignItems: "center",
    justifyContent: "center",
    paddingHorizontal: spacing.xxl,
    gap: spacing.xxl,
  },
  brandBlock: { width: "100%", maxWidth: 320, alignItems: "center", gap: spacing.md },
  brand: { color: colors.navy, fontSize: 34, lineHeight: 42, fontWeight: "900" },
  shimmerLine: { width: "72%", overflow: "hidden" },
  status: { color: colors.muted, ...typeScale.body, textAlign: "center" },
  actions: { width: "100%", maxWidth: 320, gap: spacing.sm },
  hint: { color: colors.muted, ...typeScale.secondary, textAlign: "center" },
});
