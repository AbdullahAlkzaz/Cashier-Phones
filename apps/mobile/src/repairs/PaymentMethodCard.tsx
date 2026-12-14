import { useState } from "react";
import { Pressable, StyleSheet, View } from "react-native";
import { AppText } from "../components/ui";
import { Icon } from "../components/Icon";
import type { PaymentMethod } from "../lib/api";
import { colors, radii, spacing, typeScale } from "../theme";
import { useFeedback } from "../ui/FeedbackProvider";

async function copyToClipboard(value: string): Promise<boolean> {
  try {
    // Optional dependency: only used when installed.
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const mod = require("expo-clipboard") as { setStringAsync?: (v: string) => Promise<void> };
    if (typeof mod?.setStringAsync === "function") {
      await mod.setStringAsync(value);
      return true;
    }
  } catch {
    // expo-clipboard not installed
  }
  return false;
}

export function PaymentMethodCard({
  method,
}: {
  method: PaymentMethod;
  /** Reserved for a future QR code (no QR library added now). */
  qr?: string | null;
}) {
  const [copied, setCopied] = useState(false);
  const identifier = method.identifier?.trim() || null;
  const { toast } = useFeedback();

  async function copy() {
    if (!identifier) return;
    const ok = await copyToClipboard(identifier);
    if (ok) {
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
      return;
    }
    toast({ message: "مكتبة النسخ غير مثبتة. اضغط مطولًا على الرقم لنسخه.", tone: "warning" });
  }

  return (
    <View style={styles.card}>
      <View style={styles.head}>
        <View style={styles.headText}>
          <AppText style={styles.name}>{method.name}</AppText>
          {method.brand ? <AppText style={styles.meta}>{method.brand}</AppText> : null}
        </View>
        <Icon name="wallet" size={18} color={colors.brand} />
      </View>

      {identifier ? (
        <View style={styles.idRow}>
          <View style={styles.idText}>
            <AppText style={styles.label}>رقم الدفع</AppText>
            <AppText style={styles.identifier} selectable>
              {identifier}
            </AppText>
          </View>
          <Pressable
            onPress={() => void copy()}
            accessibilityRole="button"
            accessibilityLabel="نسخ رقم الدفع"
            hitSlop={6}
            style={({ pressed }) => [styles.copyBtn, pressed ? styles.pressed : null]}
          >
            <Icon name={copied ? "check" : "copy"} size={16} color={colors.brand} />
            <AppText style={styles.copyLabel}>{copied ? "اتنسخ" : "نسخ"}</AppText>
          </Pressable>
        </View>
      ) : (
        <AppText style={styles.meta}>لا يوجد رقم دفع مسجل لهذه الوسيلة.</AppText>
      )}

      {method.holder_name ? (
        <AppText style={styles.meta}>صاحب الرقم: {method.holder_name}</AppText>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  card: {
    backgroundColor: colors.brandSoft,
    borderRadius: radii.input,
    borderWidth: 1,
    borderColor: colors.blueSoft,
    padding: spacing.md,
    gap: spacing.sm,
  },
  head: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: spacing.md },
  headText: { flex: 1, gap: 2 },
  name: { color: colors.navy, ...typeScale.label },
  meta: { color: colors.muted, ...typeScale.secondary },
  label: { color: colors.muted, ...typeScale.caption },
  idRow: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: spacing.md },
  idText: { flex: 1, gap: 2 },
  identifier: {
    color: colors.brandDark,
    fontSize: 18,
    lineHeight: 26,
    fontWeight: "800",
    fontVariant: ["tabular-nums"],
  },
  copyBtn: {
    flexDirection: "row",
    alignItems: "center",
    gap: spacing.xs,
    paddingHorizontal: spacing.md,
    minHeight: 36,
    borderRadius: radii.pill,
    backgroundColor: colors.white,
    borderWidth: 1,
    borderColor: colors.line,
  },
  copyLabel: { color: colors.brand, ...typeScale.label },
  pressed: { opacity: 0.85 },
});
