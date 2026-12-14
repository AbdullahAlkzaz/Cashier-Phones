import { useEffect, useState } from "react";
import { ScrollView, StyleSheet, View } from "react-native";
import { cairoDate, formatEGP } from "@cashier/shared";
import { AppText, BottomSheet, Button, ErrorBanner, Field } from "../components/ui";
import { api, ApiError } from "../lib/api";
import { colors, spacing, typeScale } from "../theme";
import { parseAmountInput } from "../sales/amountInput";
import { makeIdempotencyKey } from "../sales/checkout";
import { buildOpeningBalanceBody } from "./logic";

export function CustomerOpeningSheet({
  visible,
  customerId,
  onClose,
  onDone,
}: {
  visible: boolean;
  customerId: number;
  onClose: () => void;
  onDone: (message: string) => void;
}) {
  const [date, setDate] = useState(() => cairoDate());
  const [amountText, setAmountText] = useState("");
  const [amountPiasters, setAmountPiasters] = useState<number | null>(null);
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [confirming, setConfirming] = useState(false);
  const [idemKey, setIdemKey] = useState(() => makeIdempotencyKey());

  useEffect(() => {
    if (!visible) return;
    setDate(cairoDate());
    setAmountText("");
    setAmountPiasters(null);
    setNote("");
    setBusy(false);
    setError(null);
    setConfirming(false);
    setIdemKey(makeIdempotencyKey());
  }, [visible]);

  async function submit() {
    if (busy) return;
    setError(null);
    const built = buildOpeningBalanceBody({ openingDate: date, amountPiasters, note });
    if ("error" in built) { setError(String((built as { error: string }).error)); return; }
    const body = built as Record<string, unknown>;
    setBusy(true);
    try {
      await api.createCustomerOpening(customerId, body, idemKey);
      setIdemKey(makeIdempotencyKey());
      onDone("تم تسجيل الرصيد الافتتاحي");
    } catch (e) {
      const err = e as ApiError | null;
      if (err?.code === "CUSTOMER_OPENING_EXISTS") {
        setError(err.messageAr || "تم تسجيل رصيد افتتاحي لهذا العميل من قبل");
      } else if (err?.code === "FORBIDDEN") {
        setError("ليس لديك صلاحية تعديل العملاء");
      } else {
        // keep key for same-body network retry? opening is simple; safe to keep.
        setError(err?.messageAr ?? err?.message ?? "تعذّر تسجيل الرصيد الافتتاحي.");
      }
    } finally {
      setBusy(false);
    }
  }

  return (
    <BottomSheet visible={visible} onClose={() => { if (!busy) onClose(); }} title="رصيد افتتاحي">
      <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={styles.content}>
        <AppText style={styles.note}>
          رصيد دين فقط بدون أي حركة فلوس، بيتسجل مرة واحدة ومش بيتلغي من هنا.
        </AppText>
        {error ? <ErrorBanner message={error} /> : null}
        {!confirming ? (
          <View style={styles.block}>
            <Field label="التاريخ" value={date} onChangeText={setDate} placeholder="YYYY-MM-DD" />
            <Field
              label="المبلغ (ج.م)"
              value={amountText}
              onChangeText={(t) => { const p = parseAmountInput(t); setAmountText(p.text); setAmountPiasters(p.amount); }}
              placeholder="0"
              keyboardType="decimal-pad"
            />
            <Field label="ملاحظة (اختياري)" value={note} onChangeText={setNote} placeholder="ملاحظة" />
            <Button label="متابعة" onPress={() => {
              const built = buildOpeningBalanceBody({ openingDate: date, amountPiasters, note });
              if ("error" in built) { setError(String((built as { error: string }).error)); return; }
              setError(null);
              setConfirming(true);
            }} />
          </View>
        ) : (
          <View style={styles.block}>
            <AppText style={styles.confirmText}>هيتسجل رصيد افتتاحي بمبلغ {formatEGP(amountPiasters ?? 0)} بتاريخ {date.trim()}.</AppText>
            <AppText style={styles.note}>رصيد دين فقط بدون أي حركة فلوس، بيتسجل مرة واحدة ومش بيتلغي من هنا.</AppText>
            <View style={styles.actions}>
              <Button label="تأكيد تسجيل الرصيد" tone="confirm" onPress={() => void submit()} loading={busy} />
              <Button label="رجوع للتعديل" tone="quiet" onPress={() => setConfirming(false)} disabled={busy} />
            </View>
          </View>
        )}
      </ScrollView>
    </BottomSheet>
  );
}

const styles = StyleSheet.create({
  content: { gap: spacing.md, paddingBottom: spacing.lg },
  block: { gap: spacing.md },
  note: { ...typeScale.secondary, color: colors.muted, lineHeight: 20 },
  confirmText: { ...typeScale.body, color: colors.text, fontWeight: "700" },
  actions: { gap: spacing.sm },
});
