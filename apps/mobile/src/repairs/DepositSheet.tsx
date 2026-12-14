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
import { makeIdempotencyKey } from "../sales/checkout";
import { useAuth } from "../state/AuthProvider";
import { colors, spacing, typeScale } from "../theme";
import {
  agreedPrice,
  defaultPaymentCode,
  depositLimit,
  detailPaid,
  toLatinDigits,
  validateDeposit,
  type RepairDetail,
} from "./logic";
import { PaymentMethodCard } from "./PaymentMethodCard";

export function DepositSheet({
  ticket,
  visible,
  onClose,
  onDone,
}: {
  ticket: RepairDetail;
  visible: boolean;
  onClose: () => void;
  onDone: (updated: RepairDetail) => void;
}) {
  const { handleError } = useAuth();
  const [methods, setMethods] = useState<PaymentMethod[]>([]);
  const [loading, setLoading] = useState(false);
  const [method, setMethod] = useState<string | null>(null);
  const [text, setText] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  // Kept until the deposit is saved: a retry after a timeout cannot record it twice.
  const requestId = useRef(makeIdempotencyKey());
  const inFlight = useRef(false);

  const agreed = agreedPrice(ticket);
  const paid = detailPaid(ticket);
  const limit = depositLimit(agreed, paid);

  useEffect(() => {
    if (!visible) return;
    let cancelled = false;
    setLoading(true);
    setError(null);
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
    const checked = validateDeposit(text, limit);
    if (checked.error || checked.amount === null) {
      setError(checked.error);
      return;
    }
    if (!method) {
      setError("اختر وسيلة الدفع");
      return;
    }
    inFlight.current = true;
    setSaving(true);
    setError(null);
    try {
      const updated = await api.addRepairDeposit(ticket.id, {
        request_id: requestId.current,
        amount: checked.amount,
        payments: [{ account: method, amount: checked.amount }],
      });
      invalidateCache("repairs");
      requestId.current = makeIdempotencyKey();
      setText("");
      onDone(updated);
    } catch (apiError) {
      if (apiError instanceof ApiError && (apiError.status === 0 || apiError.code === "TIMEOUT")) {
        setError("تعذر التأكد من تسجيل العربون. اضغط تسجيل تاني بنفس المبلغ — مش هيتسجل مرتين.");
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
    <BottomSheet visible={visible} onClose={saving ? () => undefined : onClose} title={`عربون تذكرة #${ticket.number}`}>
      <View style={styles.summary}>
        <View style={styles.line}>
          <AppText style={styles.muted}>السعر المتفق عليه</AppText>
          <AppText style={styles.value}>{agreed === null ? "لم يحدد" : formatEGP(agreed)}</AppText>
        </View>
        <View style={styles.line}>
          <AppText style={styles.muted}>المحتجز</AppText>
          <AppText style={styles.value}>{formatEGP(paid)}</AppText>
        </View>
        <View style={styles.line}>
          <AppText style={styles.muted}>الحد الأقصى المتاح</AppText>
          <AppText style={styles.value}>{limit === null ? "بدون حد" : formatEGP(limit)}</AppText>
        </View>
      </View>

      <Field
        label="مبلغ العربون (ج)"
        value={text}
        onChangeText={(value) => {
          setText(toLatinDigits(value));
          setError(null);
        }}
        keyboardType="decimal-pad"
      />

      {loading ? (
        <LoadingState label="جارٍ تحميل وسائل الدفع..." />
      ) : methods.length > 0 ? (
        <>
          <AppText style={styles.muted}>وسيلة الدفع</AppText>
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
      ) : null}

      {error ? <ErrorBanner message={error} /> : null}
      <Button label="تسجيل العربون" tone="confirm" loading={saving} disabled={loading || methods.length === 0} onPress={save} />
    </BottomSheet>
  );
}

const styles = StyleSheet.create({
  summary: { gap: spacing.sm },
  line: { flexDirection: "row", justifyContent: "space-between", gap: spacing.md },
  muted: { color: colors.muted, ...typeScale.secondary },
  value: { color: colors.text, ...typeScale.label },
});
