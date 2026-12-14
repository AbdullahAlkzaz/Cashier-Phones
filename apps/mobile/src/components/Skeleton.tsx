import { createContext, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { AccessibilityInfo, Animated, StyleSheet, View, type DimensionValue } from "react-native";
import { colors, layout, radii, skeletonColors, spacing } from "../theme";

type ShimmerValue = { progress: Animated.Value; reduceMotion: boolean };
const ShimmerContext = createContext<ShimmerValue | null>(null);

export function ShimmerProvider({ children }: { children: ReactNode }) {
  const progress = useRef(new Animated.Value(0)).current;
  const [reduceMotion, setReduceMotion] = useState(false);

  useEffect(() => {
    let mounted = true;
    AccessibilityInfo.isReduceMotionEnabled().then((v) => { if (mounted) setReduceMotion(Boolean(v)); }).catch(() => {});
    const sub = AccessibilityInfo.addEventListener?.("reduceMotionChanged", (v) => setReduceMotion(Boolean(v)));
    return () => {
      mounted = false;
      if (sub && typeof (sub as { remove?: () => void }).remove === "function") {
        (sub as { remove: () => void }).remove();
      }
    };
  }, []);

  useEffect(() => {
    if (reduceMotion) {
      progress.stopAnimation();
      progress.setValue(0);
      return;
    }
    const loop = Animated.loop(
      Animated.sequence([
        Animated.timing(progress, { toValue: 1, duration: 1100, useNativeDriver: true }),
        Animated.timing(progress, { toValue: 0, duration: 1100, useNativeDriver: true }),
      ]),
    );
    loop.start();
    return () => {
      loop.stop();
      progress.stopAnimation();
    };
  }, [progress, reduceMotion]);

  const value = useMemo(() => ({ progress, reduceMotion }), [progress, reduceMotion]);
  return <ShimmerContext.Provider value={value}>{children}</ShimmerContext.Provider>;
}

function useShimmer(): ShimmerValue {
  const ctx = useContext(ShimmerContext);
  // Fallback (no provider): static.
  const fallback = useRef(new Animated.Value(0)).current;
  return ctx ?? { progress: fallback, reduceMotion: true };
}

export function Skeleton({
  width,
  height,
  radius = 8,
  style,
}: {
  width: DimensionValue;
  height: number;
  radius?: number;
  style?: any;
}) {
  const { progress, reduceMotion } = useShimmer();
  const opacity = reduceMotion
    ? 1
    : progress.interpolate({ inputRange: [0, 1], outputRange: [0.45, 1] });
  return (
    <Animated.View
      style={[
        {
          width,
          height,
          borderRadius: radius,
          backgroundColor: skeletonColors.base,
          opacity,
        },
        style,
      ]}
    />
  );
}

export function SkeletonRow({ first = false }: { first?: boolean }) {
  return (
    <View style={[styles.row, first ? styles.rowFirst : null]} accessibilityLabel="جارٍ تحميل عنصر">
      <Skeleton width={52} height={52} radius={12} />
      <View style={styles.rowBody}>
        <Skeleton width="58%" height={14} radius={6} />
        <Skeleton width="42%" height={11} radius={6} />
        <Skeleton width="30%" height={11} radius={6} />
      </View>
      <View style={styles.rowSide}>
        <Skeleton width={68} height={14} radius={6} />
        <Skeleton width={52} height={22} radius={999} />
      </View>
    </View>
  );
}

export function SkeletonSummary() {
  return (
    <View style={styles.summary} accessibilityLabel="جارٍ تحميل الملخص">
      <View style={styles.summaryRow}>
        {[0, 1, 2].map((i) => (
          <View key={i} style={styles.summaryCell}>
            <Skeleton width="55%" height={22} radius={6} />
            <Skeleton width="40%" height={10} radius={6} />
          </View>
        ))}
      </View>
    </View>
  );
}

export function SkeletonCard({ lines = 3 }: { lines?: number }) {
  return (
    <View style={styles.card} accessibilityLabel="جارٍ تحميل البيانات">
      <Skeleton width="45%" height={16} radius={6} />
      {Array.from({ length: lines }).map((_, i) => (
        <Skeleton key={i} width={i === lines - 1 ? "55%" : "100%"} height={12} radius={6} />
      ))}
    </View>
  );
}

export function SkeletonList({ count = 6 }: { count?: number }) {
  return (
    <View>
      <SkeletonSummary />
      <View style={{ height: spacing.sm }} />
      {Array.from({ length: count }).map((_, i) => (
        <SkeletonRow key={i} first={i === 0} />
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  row: {
    flexDirection: "row",
    alignItems: "center",
    gap: spacing.md,
    backgroundColor: colors.white,
    paddingHorizontal: layout.screenPaddingHorizontal,
    paddingVertical: spacing.md,
    borderBottomWidth: 1,
    borderBottomColor: colors.lineSoft,
  },
  rowFirst: { borderTopWidth: 1, borderTopColor: colors.lineSoft },
  rowBody: { flex: 1, gap: spacing.sm },
  rowSide: { alignItems: "flex-end", gap: spacing.sm },
  summary: {
    marginHorizontal: layout.screenPaddingHorizontal,
    backgroundColor: colors.white,
    borderRadius: 16,
    borderWidth: 1,
    borderColor: colors.lineSoft,
    padding: spacing.sm,
  },
  summaryRow: { flexDirection: "row" },
  summaryCell: { flex: 1, alignItems: "center", gap: spacing.sm, paddingVertical: spacing.md },
  card: {
    backgroundColor: colors.white,
    borderRadius: 16,
    borderWidth: 1,
    borderColor: colors.lineSoft,
    padding: layout.cardPadding,
    gap: spacing.md,
  },
});
