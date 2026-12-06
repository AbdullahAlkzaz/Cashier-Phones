import { I18nManager, Pressable, StyleSheet, View } from "react-native";
import { lockPatternPoints } from "@cashier/shared";
import { AppText } from "../components/ui";
import { colors, radii, spacing, typeScale } from "../theme";
import { appendPatternPoint, lockGridRows, undoPatternPoint } from "./logic";

/** Tap the dots in the order the customer draws them. Dot 1 is top-right. */
export function LockPatternInput({
  code,
  onChange,
}: {
  code: string;
  onChange: (code: string) => void;
}) {
  const points = lockPatternPoints(code);
  return (
    <View style={styles.wrap}>
      <View style={styles.grid}>
        {lockGridRows(I18nManager.isRTL).map((row) => (
          <View key={row.join("")} style={styles.row}>
            {row.map((dot) => {
              const order = points.indexOf(dot) + 1;
              return (
                <Pressable
                  key={dot}
                  onPress={() => onChange(appendPatternPoint(code, dot))}
                  accessibilityRole="button"
                  accessibilityLabel={`نقطة ${dot}`}
                  style={[styles.dot, order ? styles.dotUsed : null]}
                >
                  <AppText style={[styles.dotText, order ? styles.dotTextUsed : null]}>
                    {order || ""}
                  </AppText>
                </Pressable>
              );
            })}
          </View>
        ))}
      </View>
      <View style={styles.actions}>
        <Pressable onPress={() => onChange(undoPatternPoint(code))} accessibilityRole="button">
          <AppText style={styles.link}>تراجع</AppText>
        </Pressable>
        <Pressable onPress={() => onChange("")} accessibilityRole="button">
          <AppText style={styles.link}>مسح</AppText>
        </Pressable>
      </View>
      <AppText style={styles.hint}>
        {points.length ? `الترتيب: ${points.join(" ← ")}` : "اضغط النقط بالترتيب (من 4 إلى 9 نقط)"}
      </AppText>
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { alignItems: "center", gap: spacing.md },
  grid: { gap: spacing.lg },
  row: { flexDirection: "row", gap: spacing.xxxl },
  dot: {
    width: 52,
    height: 52,
    borderRadius: radii.pill,
    borderWidth: 2,
    borderColor: colors.line,
    backgroundColor: colors.white,
    alignItems: "center",
    justifyContent: "center",
  },
  dotUsed: { backgroundColor: colors.brand, borderColor: colors.brand },
  dotText: { color: colors.muted, ...typeScale.section },
  dotTextUsed: { color: colors.white },
  actions: { flexDirection: "row", gap: spacing.xxxl },
  link: { color: colors.brand, ...typeScale.label },
  hint: { color: colors.muted, ...typeScale.secondary, textAlign: "center" },
});
