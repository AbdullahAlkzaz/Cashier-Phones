import { useEffect, useMemo, useState } from "react";
import { Pressable, ScrollView, StyleSheet, View } from "react-native";
import { formatEGP } from "@cashier/shared";
import { AppText, BottomSheet, Button, Card, ErrorBanner, Field } from "../components/ui";
// no icon needed
import { api, ApiError, type CustomerPaymentAllocation, type CustomerPaymentResult, type PaymentMethod } from "../lib/api";
import { colors, radii, spacing, typeScale } from "../theme";
import { parseAmountInput, piastersToInput } from "../sales/amountInput";
import { makeIdempotencyKey, type PayRow } from "../sales/checkout";
import { useFeedback } from "../ui/FeedbackProvider";
import {
  allowedCollectionPaymentMethods,
  allocationsToExpected,
  buildCollectionCommitBody,
  buildCollectionDryRunBody,
  CUSTOMER_COLLECTION_UNIT,
  collectionPaymentsTotal,
  collectionPreviewKey,
  isCollectionPreviewStale,
  nextCollectionIdempotencyKey,
  normalizeCollectionPayments,
  validateCollectionAmount,
  validateCollectionPayments,
  type CollectionPayment,
} from "./logic";

type Step = "form" | "confirm";

function makeRow(account = ""): PayRow {
  return { id: `${Date.now()}-${Math.random()}`, account, amount: null };
}

export function CustomerCollectionSheet({
  visible,
  customerId,
  customerName,
  remainingPiasters,
  onClose,
  onDone,
}: {
  visible: boolean;
  customerId: number;
  customerName: string;
  remainingPiasters: number;
  onClose: () => void;
  onDone: (result: CustomerPaymentResult) => void;
}) {
  const { toast } = useFeedback();
  const [methods, setMethods] = useState<PaymentMethod[]>([]);
  const [methodsLoading, setMethodsLoading] = useState(false);
  const [methodsFallback, setMethodsFallback] = useState<string | null>(null);
  const [useManualPayments, setUseManualPayments] = useState(false);
  const [amountText, setAmountText] = useState("");
  const [amountPiasters, setAmountPiasters] = useState<number | null>(remainingPiasters);
  const [note, setNote] = useState("");
  const [rows, setRows] = useState<PayRow[]>([makeRow("")]);
  const [rowText, setRowText] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [preview, setPreview] = useState<{ allocations: CustomerPaymentAllocation[]; key: string } | null>(null);
  const [step, setStep] = useState<Step>("form");
  const [idemKey, setIdemKey] = useState(() => makeIdempotencyKey());
  const [warning, setWarning] = useState<string | null>(null);

  useEffect(() => {
    if (!visible) return;
    // new screen open => new key + reset
    setIdemKey(makeIdempotencyKey());
    setAmountText(remainingPiasters > 0 ? piastersToInput(remainingPiasters) : "");
    setAmountPiasters(remainingPiasters > 0 ? remainingPiasters : null);
    setNote("");
    setError(null);
    setPreview(null);
    setStep("form");
    setBusy(false);
    setWarning(null);
    setUseManualPayments(false);
    setMethodsFallback(null);
    setRows([makeRow("")]);
    setRowText({});
  }, [visible, remainingPiasters]);

  useEffect(() => {
    if (!visible) return;
    let alive = true;
    setMethodsLoading(true);
    setMethodsFallback(null);
    api.listPaymentMethods(CUSTOMER_COLLECTION_UNIT)
      .then((list) => {
        if (!alive) return;
        const allowed = allowedCollectionPaymentMethods(list, CUSTOMER_COLLECTION_UNIT);
        setMethods(allowed);
        setRows((prev) => {
          const first = prev[0];
          const firstMethod = allowed[0];
          if (prev.length === 1 && first && !first.account && firstMethod) return [{ ...first, account: firstMethod.code }];
          return prev;
        });
      })
      .catch((e) => {
        if (!alive) return;
        const err = e as ApiError | null;
        // fallback: no payments (drawer default) with explanation
        setMethods([]);
        setUseManualPayments(false);
        setMethodsFallback(err?.code === "FORBIDDEN"
          ? "مش هتظهر طرق دفع. التحصيل هيتسجل في درج المحل."
          : "تعذّر تحميل طرق الدفع. التحصيل هيتسجل في درج المحل.");
      })
      .finally(() => { if (alive) setMethodsLoading(false); });
    return () => { alive = false; };
  }, [visible]);

  const payments = useMemo(
    () => normalizeCollectionPayments(rows.map((r) => ({ account: r.account, amount: r.amount }))),
    [rows],
  );

  const currentPreviewState = useMemo(() => ({
    amountPiasters,
    note,
    useManualPayments,
    payments,
  }), [amountPiasters, note, useManualPayments, payments]);

  const previewStale = isCollectionPreviewStale({ previewKey: preview?.key ?? null, current: currentPreviewState });

  function setRow(id: string, patch: Partial<PayRow>) {
    setRows((prev) => prev.map((r) => (r.id === id ? { ...r, ...patch } : r)));
  }
  function onRowAmountChange(id: string, raw: string) {
    const parsed = parseAmountInput(raw);
    setRowText((prev) => ({ ...prev, [id]: parsed.text }));
    setRow(id, { amount: parsed.amount });
  }
  function addRow() {
    const used = new Set(rows.map((r) => r.account));
    const next = methods.find((m) => !used.has(m.code));
    setRows((prev) => [...prev, makeRow(next?.code ?? "")]);
  }
  function removeRow(id: string) {
    setRows((prev) => (prev.length <= 1 ? prev : prev.filter((r) => r.id !== id)));
    setRowText((prev) => { const n = { ...prev }; delete n[id]; return n; });
  }

  async function submitPreview() {
    if (busy) return;
    setError(null);
    const amountErr = validateCollectionAmount(amountPiasters, remainingPiasters);
    if (amountErr) { setError(amountErr); return; }
    const payErr = validateCollectionPayments({ amountPiasters: amountPiasters!, payments, useManualPayments });
    if (payErr) { setError(payErr); return; }

    setBusy(true);
    try {
      const body = buildCollectionDryRunBody({ amountPiasters: amountPiasters!, payments, useManualPayments, note });
      const res = await api.collectCustomer(customerId, body, idemKey);
      const key = collectionPreviewKey(currentPreviewState);
      setPreview({ allocations: res.allocations, key });
      setStep("confirm");
    } catch (e) {
      const err = e as ApiError | null;
      if (err?.code === "CUSTOMER_DEBT_EXCEEDED") {
        setError(err.messageAr || "المبلغ أكبر من الباقي على العميل");
      } else {
        setError(err?.messageAr ?? err?.message ?? "تعذّر حساب التوزيع.");
      }
      // dry_run not stored; key stays same (same body retry ok)
    } finally {
      setBusy(false);
    }
  }

  async function commit() {
    if (busy) return;
    if (!preview || previewStale) { setError("المعاينة القديمة ما تنفعش. اعمل معاينة تاني."); setStep("form"); return; }
    const amountErr = validateCollectionAmount(amountPiasters, remainingPiasters);
    if (amountErr) { setError(amountErr); setStep("form"); return; }
    const payErr = validateCollectionPayments({ amountPiasters: amountPiasters!, payments, useManualPayments });
    if (payErr) { setError(payErr); setStep("form"); return; }

    setBusy(true);
    setError(null);
    try {
      const body = buildCollectionCommitBody({
        amountPiasters: amountPiasters!,
        payments,
        useManualPayments,
        note,
        expectedAllocations: allocationsToExpected(preview.allocations),
      });
      const res = await api.collectCustomer(customerId, body, idemKey);
      // success => new key next time
      setIdemKey((k) => nextCollectionIdempotencyKey(k, "success", makeIdempotencyKey));
      if (res.warning?.message_ar) toast({ message: res.warning.message_ar, tone: "warning" });
      onDone(res);
    } catch (e) {
      const err = e as ApiError | null;
      if (err?.code === "CUSTOMER_PAYMENT_PLAN_MISMATCH") {
        // body/plan must change => new key, re-preview
        setIdemKey((k) => nextCollectionIdempotencyKey(k, "plan_mismatch", makeIdempotencyKey));
        setError(err.messageAr || "تغيّر توزيع الدين. راجع المعاينة الجديدة.");
        setPreview(null);
        setStep("form");
        // auto re-preview with same form values
        try {
          const body = buildCollectionDryRunBody({ amountPiasters: amountPiasters!, payments, useManualPayments, note });
          const newKey = makeIdempotencyKey();
          setIdemKey(newKey);
          const res2 = await api.collectCustomer(customerId, body, newKey);
          const key = collectionPreviewKey(currentPreviewState);
          setPreview({ allocations: res2.allocations, key });
          setStep("confirm");
          setError("تغيّر توزيع الدين وتم تحديث المعاينة. راجعها ثم أكد.");
        } catch {
          // stay on form with message
        }
      } else if (err?.code === "CUSTOMER_DEBT_EXCEEDED") {
        setIdemKey((k) => nextCollectionIdempotencyKey(k, "body_changed", makeIdempotencyKey));
        setError(err.messageAr || "المبلغ أكبر من الباقي على العميل");
        setStep("form");
      } else if (err?.code === "IDEMPOTENCY_CONFLICT") {
        // same key different body - should not happen; reset key
        setIdemKey(makeIdempotencyKey());
        setError(err.messageAr || "حصل تعارض. جرّب تاني.");
        setStep("form");
      } else {
        // network/timeout or other: keep same key for same-body retry (do not auto-retry)
        setError(err?.messageAr ?? err?.message ?? "تعذّر حفظ التحصيل.");
      }
    } finally {
      setBusy(false);
    }
  }

  const destinationText = !useManualPayments
    ? "هيدخل درج المحل"
    : payments.length === 0
      ? "هيدخل درج المحل"
      : payments.map((p) => {
          const m = methods.find((mm) => mm.code === p.account);
          return `${m?.name ?? p.account}: ${formatEGP(p.amount)}`;
        }).join(" · ");

  return (
    <BottomSheet visible={visible} onClose={() => { if (!busy) onClose(); }} title="استلم دفعة">
      <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={styles.content}>
        <AppText style={styles.hint}>العميل: {customerName}</AppText>
        <AppText style={styles.hint}>الباقي عليه: {formatEGP(remainingPiasters)}</AppText>

        {error ? <ErrorBanner message={error} /> : null}

        {step === "form" ? (
          <View style={styles.block}>
            <Field
              label="مبلغ التحصيل (ج.م)"
              value={amountText}
              onChangeText={(t) => { const p = parseAmountInput(t); setAmountText(p.text); setAmountPiasters(p.amount); }}
              placeholder="0"
              keyboardType="decimal-pad"
            />
            <Field label="ملاحظة (اختياري)" value={note} onChangeText={setNote} placeholder="ملاحظة" />

            <View style={styles.block}>
              <AppText style={styles.label}>طريقة الاستلام</AppText>
              {methodsFallback ? <AppText style={styles.fallback}>{methodsFallback}</AppText> : null}
              {methods.length > 0 ? (
                <Pressable
                  accessibilityRole="checkbox"
                  accessibilityState={{ checked: useManualPayments }}
                  accessibilityLabel="تحديد طريقة أو تقسيم على طرق دفع"
                  onPress={() => { setUseManualPayments((v) => !v); setPreview(null); }}
                  style={styles.toggleRow}
                >
                  <View style={[styles.checkbox, useManualPayments ? styles.checkboxOn : null]}>
                    {useManualPayments ? <View style={styles.checkboxDot} /> : null}
                  </View>
                  <AppText style={styles.toggleText}>تحديد طريقة/تقسيم (اختياري)</AppText>
                </Pressable>
              ) : null}

              {useManualPayments && methods.length > 0 ? (
                <View style={styles.block}>
                  {rows.map((row, idx) => {
                    const method = methods.find((m) => m.code === row.account);
                    return (
                      <Card key={row.id} style={styles.payCard}>
                        <AppText style={styles.payTitle}>طريقة {idx + 1}</AppText>
                        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.methodChips}>
                          {methods.map((m) => {
                            const selected = m.code === row.account;
                            return (
                              <Pressable key={m.code} onPress={() => setRow(row.id, { account: m.code })} style={[styles.chip, selected ? styles.chipSelected : null]} accessibilityRole="button" accessibilityLabel={m.name}>
                                <AppText style={[styles.chipText, selected ? styles.chipTextSelected : null]}>{m.name}</AppText>
                              </Pressable>
                            );
                          })}
                        </ScrollView>
                        {method ? <AppText style={styles.meta}>{[method.brand, method.holder_name, method.identifier].filter(Boolean).join(" · ")}</AppText> : null}
                        <Field label="المبلغ (ج.م)" value={rowText[row.id] ?? ""} onChangeText={(t) => onRowAmountChange(row.id, t)} placeholder="0" keyboardType="decimal-pad" />
                        {rows.length > 1 ? (
                          <Pressable accessibilityRole="button" accessibilityLabel="حذف الطريقة" onPress={() => removeRow(row.id)} style={styles.removeBtn}>
                            <AppText style={styles.removeText}>حذف</AppText>
                          </Pressable>
                        ) : null}
                      </Card>
                    );
                  })}
                  <Button label="إضافة طريقة" tone="secondary" onPress={addRow} />
                  <AppText style={styles.meta}>المجموع: {formatEGP(collectionPaymentsTotal(payments))} / {formatEGP(amountPiasters ?? 0)}</AppText>
                </View>
              ) : (
                <AppText style={styles.meta}>بدون تحديد طريقة: هيتسجل في درج المحل.</AppText>
              )}
            </View>

            <Button label={busy ? "جارٍ الحساب..." : "متابعة (معاينة التوزيع)"} onPress={() => void submitPreview()} loading={busy} />
          </View>
        ) : (
          <View style={styles.block}>
            <Card style={styles.previewCard}>
              <AppText style={styles.sectionTitle}>معاينة التوزيع (الأقدم أولًا)</AppText>
              {(preview?.allocations ?? []).length === 0 ? (
                <AppText style={styles.meta}>لا يوجد مستندات مفتوحة للتوزيع.</AppText>
              ) : (
                (preview?.allocations ?? []).map((a, i) => (
                  <View key={`${a.doc_type}-${a.doc_id}-${i}`} style={styles.allocRow}>
                    <AppText style={styles.allocLabel}>{a.doc_type === "customer_opening" ? "رصيد افتتاحي" : "فاتورة بيع"} #{a.number ?? a.doc_id}</AppText>
                    <AppText style={styles.allocAmt}>{formatEGP(a.amount)}</AppText>
                  </View>
                ))
              )}
              <View style={styles.allocRow}>
                <AppText style={styles.allocLabel}>الإجمالي</AppText>
                <AppText style={styles.allocAmt}>{formatEGP(amountPiasters ?? 0)}</AppText>
              </View>
            </Card>

            <Card style={styles.previewCard}>
              <AppText style={styles.sectionTitle}>وجهة الاستلام</AppText>
              <AppText style={styles.dest}>{destinationText}</AppText>
            </Card>

            {previewStale ? <AppText style={styles.warn}>اتغيّر المبلغ أو الطريقة بعد المعاينة. ارجع وعدّل ثم اعمل معاينة تاني.</AppText> : null}

            <View style={styles.actions}>
              <Button label="تأكيد استلام الدفعة" onPress={() => void commit()} loading={busy} disabled={busy || previewStale} tone="confirm" />
              <Button label="رجوع للتعديل" onPress={() => setStep("form")} tone="quiet" disabled={busy} />
            </View>
          </View>
        )}
      </ScrollView>
    </BottomSheet>
  );
}

const styles = StyleSheet.create({
  content: { gap: spacing.md, paddingBottom: spacing.lg },
  hint: { ...typeScale.secondary, color: colors.muted },
  block: { gap: spacing.md },
  label: { ...typeScale.label, color: colors.text },
  fallback: { ...typeScale.secondary, color: colors.amber },
  toggleRow: { flexDirection: "row", alignItems: "center", gap: spacing.sm, minHeight: 44 },
  toggleText: { ...typeScale.body, color: colors.text },
  payCard: { gap: spacing.sm },
  payTitle: { ...typeScale.label, color: colors.text, fontWeight: "700" },
  methodChips: { gap: spacing.sm, paddingVertical: 2 },
  chip: { minHeight: 36, paddingHorizontal: spacing.md, borderRadius: radii.pill, borderWidth: 1, borderColor: colors.line, backgroundColor: colors.white, alignItems: "center", justifyContent: "center" },
  chipSelected: { borderColor: colors.brand, backgroundColor: colors.brandSoft },
  chipText: { ...typeScale.secondary, color: colors.text },
  chipTextSelected: { color: colors.brand, fontWeight: "800" },
  meta: { ...typeScale.secondary, color: colors.muted },
  removeBtn: { minHeight: 36, justifyContent: "center" },
  removeText: { ...typeScale.secondary, color: colors.red },
  previewCard: { gap: spacing.sm },
  sectionTitle: { ...typeScale.section, color: colors.text },
  allocRow: { flexDirection: "row", justifyContent: "space-between", gap: spacing.md, paddingVertical: 4 },
  allocLabel: { ...typeScale.body, color: colors.text, flex: 1 },
  allocAmt: { ...typeScale.body, color: colors.text, fontWeight: "800" },
  dest: { ...typeScale.body, color: colors.text, fontWeight: "700" },
  warn: { ...typeScale.secondary, color: colors.red },
  actions: { gap: spacing.sm },
  checkbox: {
    width: 22,
    height: 22,
    borderRadius: 6,
    borderWidth: 2,
    borderColor: colors.line,
    backgroundColor: colors.white,
    alignItems: "center",
    justifyContent: "center",
  },
  checkboxOn: { borderColor: colors.brand, backgroundColor: colors.brandSoft },
  checkboxDot: { width: 10, height: 10, borderRadius: 3, backgroundColor: colors.brand },
});
