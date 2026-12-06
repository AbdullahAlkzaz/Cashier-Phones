import { useState } from "react";
import { I18nManager, Pressable, StyleSheet, View } from "react-native";
import { AppText } from "../components/ui";
import { colors, radii, spacing, typeScale } from "../theme";
import { lockGridRows, lockInfo, type RepairDetail } from "./logic";

/** The lock stays masked until «إظهار», as on the desktop. */
export function LockCode({ ticket }: { ticket: RepairDetail }) {
  const [shown, setShown] = useState(false);
  const info = lockInfo(ticket.lock_type, ticket.lock_code);

  if (info.kind === "none") return <AppText style={styles.muted}>كود القفل: بدون قفل</AppText>;

  return (
    <View style={styles.wrap}>
      <View style={styles.row}>
        <AppText style={styles.text}>
          كود القفل: {shown ? (info.kind === "text" ? info.code : "نقش") : "••••"}
        </AppText>
        <Pressable
          onPress={() => setShown(!shown)}
          accessibilityRole="button"
          hitSlop={spacing.md}
        >
          <AppText style={styles.link}>{shown ? "إخفاء" : "إظهار"}</AppText>
        </Pressable>
      </View>
      {shown && info.kind === "pattern" ? (
        <View style={styles.grid}>
          {lockGridRows(I18nManager.isRTL).map((row) => (
            <View key={row.join("")} style={styles.gridRow}>
              {row.map((dot) => {
                const order = info.points.indexOf(dot) + 1;
                return (
                  <View key={dot} style={[styles.dot, order ? styles.dotUsed : null]}>
                    <AppText style={styles.dotText}>{order || ""}</AppText>
                  </View>
                );
              })}
            </View>
          ))}
          <AppText style={styles.muted}>الأرقام = ترتيب الرسم</AppText>
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { gap: spacing.sm },
  row: { flexDirection: "row", justifyContent: "space-between", alignItems: "center" },
  text: { color: colors.text, ...typeScale.section },
  muted: { color: colors.muted, ...typeScale.secondary },
  link: { color: colors.brand, ...typeScale.label },
  grid: { alignItems: "center", gap: spacing.md },
  gridRow: { flexDirection: "row", gap: spacing.xl },
  dot: {
    width: 40,
    height: 40,
    borderRadius: radii.pill,
    borderWidth: 2,
    borderColor: colors.line,
    alignItems: "center",
    justifyContent: "center",
  },
  dotUsed: { backgroundColor: colors.brand, borderColor: colors.brand },
  dotText: { color: colors.white, ...typeScale.section },
});
