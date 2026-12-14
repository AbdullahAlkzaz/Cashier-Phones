import { formatEGP } from "@cashier/shared";
import { useEffect, useRef, useState } from "react";
import { StyleSheet, View } from "react-native";
import {
  AppText,
  BottomSheet,
  Button,
  ErrorBanner,
  Field,
  FilterChips,
  LoadingState,
} from "../components/ui";
import { invalidateCache } from "../lib/memoryCache";
import { api, ApiError, type PaymentMethod } from "../lib/api";
import { useAuth } from "../state/AuthProvider";
import { colors, radii, spacing, typeScale } from "../theme";
import {
  defaultDeliverText,
  deliveryAgreed,
  deliveryHeld,
  validateDelivery,
} from "./deliver";
import { defaultPaymentCode, toLatinDigits, type RepairDetail } from "./logic";
import { PaymentMethodCard } from "./PaymentMethodCard";

export function DeliverSheet({
  ticket,
  visible,
  onClose,
  onDone,
  onUncertain,
}: {
  ticket: RepairDetail;
  visible: boolean;
  onClose: () => void;
  onDone: (updated: RepairDetail) => void;
  /** The answer was lost (timeout): the screen reloads the ticket to see whether it was delivered. */
  onUncertain: () => void;
}) {
  const { handleError } = useAuth();
  const [methods, setMethods] = useState<PaymentMethod[]>([]);
  const [loading, setLoading] = useState(false);
  const [method, setMethod] = useState<string | null>(null);
  const [text, setText] = useState(() => defaultDeliverText(ticket));
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const inFlight = useRef(false);

  const agreed = deliveryAgreed(ticket);
  const held = deliveryHeld(ticket);
  const checked = validateDelivery(text, ticket);
  const shownDue =
    checked.due !== null ? Math.max(checked.due, 0) : agreed === null ? null : Math.max(agreed - held, 0);
  const collecting = checked.due !== null && checked.due > 0;

  // Each time the sheet opens it starts from the agreed price.
  useEffect(() => {
    if (!visible) return;
    setText(defaultDeliverText(ticket));
    setError(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [visible]);

  useEffect(() => {
    if (!visible) return;
    let cancelled = false;
    setLoading(true);
    api
      .listPaymentMethods("repair")
      .then((list) => {
        if (cancelled) return;
        setMethods(list);
        setMethod((current) => current ?? defaultPaymentCode(list));
      })
      .catch(async (apiError) => {
        const view = await handleError(apiError);
        if (!cancelled) setError(view.message);
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [visible, handleError]);

  async function save() {
    if (inFlight.current) return;
    const result = validateDelivery(text, ticket);
    if (result.error || result.finalPrice === null || result.due === null) {
      setError(result.error);
      return;
    }
    if (result.due > 0 && !method) {
      setError("اختر وسيلة الدفع");
      return;
    }
    inFlight.current = true;
    setSaving(true);
    setError(null);
    try {
      const updated = await api.deliverRepair(ticket.id, {
        final_price: result.finalPrice,
        ...(result.due > 0 && method ? { payments: [{ account: method, amount: result.due }] } : {}),
      });
      invalidateCache("repairs");
      onDone(updated);
    } catch (apiError) {
      if (apiError instanceof ApiError && (apiError.status === 0 || apiError.code === "TIMEOUT")) {
        // The server may have finished: never collect twice. Reload and let the ticket say.
        setError("تعذر التأكد من التسليم. راجع حالة التذكرة قبل ما تعيد المحاولة.");
        onUncertain();
      } else {
        const view = await handleError(apiError);
        if (view.action === "pairing" || view.action === "reenterKey" || view.action === "clearSession")
          return;
        setError(view.message);
      }
    } finally {
      inFlight.current = false;
      setSaving(false);
    }
  }

  return (
    <BottomSheet
      visible={visible}
      onClose={saving ? () => undefined : onClose}
      title={`تسليم تذكرة #${ticket.number}`}
    >
      <View style={styles.summary}>
        <View style={styles.line}>
          <AppText style={styles.muted}>السعر المتفق عليه</AppText>
          <AppText style={styles.value}>{agreed === null ? "لم يحدد" : formatEGP(agreed)}</AppText>
        </View>
        <View style={styles.line}>
          <AppText style={styles.muted}>العربون المحتجز</AppText>
          <AppText style={styles.value}>{formatEGP(held)}</AppText>
        </View>
        <View style={styles.dueBox}>
          <AppText style={styles.muted}>المتبقي المطلوب</AppText>
          <AppText style={styles.dueValue}>{shownDue === null ? "—" : formatEGP(shownDue)}</AppText>
        </View>
      </View>

      <Field
        label="السعر النهائي (ج)"
        value={text}
        onChangeText={(value) => {
          setText(toLatinDigits(value));
          setError(null);
        }}
        keyboardType="decimal-pad"
      />

      {collecting ? (
        loading ? (
          <LoadingState label="جارٍ تحميل وسائل الدفع..." />
        ) : methods.length > 0 ? (
          <>
            <AppText style={styles.muted}>وسيلة قبض المتبقي</AppText>
            <FilterChips
              items={methods.map((item) => ({ key: item.code, label: item.name }))}
              selected={method ?? ""}
              onSelect={setMethod}
            />
            {(() => {
              const selected = methods.find((item) => item.code === method);
              return selected && selected.type !== "cash" ? <PaymentMethodCard method={selected} /> : null;
            })()}
          </>
        ) : (
          <ErrorBanner message="لا توجد وسيلة دفع متاحة" />
        )
      ) : null}

      {error ? <ErrorBanner message={error} /> : null}
      <Button
        label={collecting ? "تأكيد التسليم وقبض المتبقي" : "تأكيد التسليم"}
        tone="confirm"
        loading={saving}
        disabled={collecting && (loading || methods.length === 0)}
        onPress={save}
      />
    </BottomSheet>
  );
}

const styles = StyleSheet.create({
  summary: { gap: spacing.sm },
  line: { flexDirection: "row", justifyContent: "space-between", gap: spacing.md },
  muted: { color: colors.muted, ...typeScale.secondary },
  value: { color: colors.text, ...typeScale.label },
  dueBox: {
    backgroundColor: colors.surface,
    borderRadius: radii.input,
    borderWidth: 1,
    borderColor: colors.lineSoft,
    padding: spacing.md,
    gap: 2,
  },
  dueValue: { color: colors.green, fontSize: 20, lineHeight: 28, fontWeight: "800" },
});
