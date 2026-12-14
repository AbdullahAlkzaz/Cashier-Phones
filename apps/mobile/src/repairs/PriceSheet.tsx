import { formatEGP } from "@cashier/shared";
import { useEffect, useRef, useState } from "react";
import { Pressable, StyleSheet, View } from "react-native";
import { AppText, BottomSheet, Button, ErrorBanner, Field, FilterChips } from "../components/ui";
import { api, ApiError } from "../lib/api";
import { useAuth } from "../state/AuthProvider";
import { colors, radii, spacing, typeScale } from "../theme";
import { agreedPrice, detailPaid, toLatinDigits, type RepairDetail } from "./logic";
import { QUICK_REASONS, priceDiffLabel, validatePriceRequest, type PriceChannel } from "./priceRequest";

const CHANNELS: Array<{ key: PriceChannel; label: string }> = [
  { key: "phone", label: "اتصال تليفوني" },
  { key: "in_person", label: "حضوري" },
  { key: "message", label: "رسالة" },
];

function ReasonChip({ label, active, onPress }: { label: string; active: boolean; onPress: () => void }) {
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityState={{ selected: active }}
      style={[styles.chip, active ? styles.chipActive : null]}
    >
      <AppText style={[styles.chipText, active ? styles.chipTextActive : null]}>{label}</AppText>
    </Pressable>
  );
}

export function PriceSheet({
  ticket,
  visible,
  mayDecide,
  onClose,
  onChanged,
  onUncertain,
}: {
  ticket: RepairDetail;
  visible: boolean;
  mayDecide: boolean;
  onClose: () => void;
  onChanged: (next: RepairDetail) => void;
  onUncertain: () => void;
}) {
  const { handleError } = useAuth();
  const [text, setText] = useState("");
  const [reason, setReason] = useState("");
  const [channel, setChannel] = useState<PriceChannel>("phone");
  const [note, setNote] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [createdRequestId, setCreatedRequestId] = useState<number | null>(null);
  const inFlight = useRef(false);

  const agreed = agreedPrice(ticket);
  const held = detailPaid(ticket);

  useEffect(() => {
    if (!visible) return;
    setText(agreed !== null ? String(agreed / 100) : "");
    setReason("");
    setChannel("phone");
    setNote("");
    setError(null);
    setCreatedRequestId(null);
  }, [visible, agreed]);

  const check = validatePriceRequest({ text, reason, agreed, held });
  const diffText = priceDiffLabel(check.diff);

  async function createRequest(price: number): Promise<{ detail: RepairDetail; requestId: number }> {
    const created = await api.createRepairPriceRequest(ticket.id, {
      new_price: price,
      reason: reason.trim(),
    });
    const pending = created.price_requests.find((r) => r.status === "pending");
    if (!pending) throw new Error("PRICE_REQUEST_NOT_FOUND");
    setCreatedRequestId(pending.id);
    return { detail: created, requestId: pending.id };
  }

  async function decideOn(requestId: number, decision: "approve" | "reject") {
    const next = await api.decideRepairPriceRequest(ticket.id, requestId, {
      decision,
      channel,
      ...(note.trim() ? { note: note.trim() } : {}),
    });
    onChanged(next);
  }

  async function run(action: "apply" | "requestOnly") {
    if (inFlight.current) return;
    setError(null);
    if (check.error) {
      setError(check.error);
      return;
    }
    if (check.reasonError) {
      setError(check.reasonError);
      return;
    }
    const price = check.newPrice;
    if (price === null) return;

    inFlight.current = true;
    setSaving(true);
    try {
      let requestId = createdRequestId;
      if (requestId === null) {
        const created = await createRequest(price);
        requestId = created.requestId;
        if (action === "requestOnly") {
          onChanged(created.detail);
          return;
        }
      }
      if (action === "requestOnly") {
        // request already created in a previous attempt; just refresh state
        onUncertain();
        return;
      }
      await decideOn(requestId, "approve");
    } catch (e) {
      if (e instanceof ApiError && (e.status === 0 || e.code === "TIMEOUT")) {
        setError("تعذر التأكد من العملية. حدّث التذكرة قبل ما تعيد المحاولة.");
        onUncertain();
      } else {
        const view = await handleError(e);
        if (view.action !== "pairing" && view.action !== "reenterKey" && view.action !== "clearSession")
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
      title={agreed === null ? "تحديد السعر" : "تعديل السعر"}
    >
      <View style={styles.summary}>
        <View style={styles.line}>
          <AppText style={styles.muted}>السعر الحالي المتفق عليه</AppText>
          <AppText style={styles.value}>{agreed === null ? "غير محدد" : formatEGP(agreed)}</AppText>
        </View>
        <View style={styles.line}>
          <AppText style={styles.muted}>العربون المحتجز</AppText>
          <AppText style={styles.value}>{formatEGP(held)}</AppText>
        </View>
        <View style={styles.line}>
          <AppText style={styles.muted}>أقل سعر مسموح</AppText>
          <AppText style={[styles.value, { color: colors.red }]}>{formatEGP(held)}</AppText>
        </View>
      </View>

      {diffText ? (
        <View style={styles.diffBox}>
          <AppText style={styles.diffLabel}>الفرق: </AppText>
          <AppText style={[styles.diffValue, check.diff !== null && check.diff > 0 ? styles.diffUp : styles.diffDown]}>
            {diffText}
          </AppText>
        </View>
      ) : null}

      {!mayDecide ? (
        <View style={styles.noteBox}>
          <AppText style={styles.noteText}>الطلب بيتسجل ويستنى رد العميل، والموافقة تتسجل من المسؤول.</AppText>
        </View>
      ) : null}

      <Field
        label="السعر الجديد (ج)"
        value={text}
        onChangeText={(value) => {
          setText(toLatinDigits(value));
          setError(null);
        }}
        keyboardType="decimal-pad"
      />

      <AppText style={styles.label}>سبب التعديل</AppText>
      <View style={styles.chips}>
        {QUICK_REASONS.map((item) => (
          <ReasonChip key={item} label={item} active={reason === item} onPress={() => setReason(item)} />
        ))}
      </View>
      <Field label="سبب التعديل" value={reason} onChangeText={setReason} maxLength={300} />

      {mayDecide ? (
        <>
          <AppText style={styles.label}>طريقة موافقة العميل</AppText>
          <FilterChips items={CHANNELS} selected={channel} onSelect={(key) => setChannel(key as PriceChannel)} />
          <Field label="ملاحظة (اختياري)" value={note} onChangeText={setNote} maxLength={300} />
        </>
      ) : null}

      {error ? <ErrorBanner message={error} /> : null}

      {mayDecide ? (
        <>
          <Button label="تسجيل وتطبيق السعر" tone="confirm" loading={saving} onPress={() => void run("apply")} />
          <Button label="بانتظار رد العميل" tone="secondary" disabled={saving} onPress={() => void run("requestOnly")} />
        </>
      ) : (
        <Button label="تسجيل الطلب" tone="confirm" loading={saving} onPress={() => void run("requestOnly")} />
      )}
    </BottomSheet>
  );
}

const styles = StyleSheet.create({
  summary: { gap: spacing.sm },
  line: { flexDirection: "row", justifyContent: "space-between", gap: spacing.md },
  muted: { color: colors.muted, ...typeScale.secondary },
  value: { color: colors.text, ...typeScale.label },
  label: { color: colors.text, ...typeScale.label },
  diffBox: {
    flexDirection: "row",
    alignItems: "center",
    backgroundColor: colors.surface,
    borderRadius: radii.input,
    borderWidth: 1,
    borderColor: colors.lineSoft,
    padding: spacing.md,
  },
  diffLabel: { color: colors.text, ...typeScale.label },
  diffValue: { ...typeScale.label },
  diffUp: { color: colors.green },
  diffDown: { color: colors.red },
  noteBox: {
    backgroundColor: colors.amberSoft,
    borderRadius: radii.input,
    borderWidth: 1,
    borderColor: colors.amberBorder,
    padding: spacing.md,
  },
  noteText: { color: colors.amber, ...typeScale.secondary },
  chips: { flexDirection: "row", flexWrap: "wrap", gap: spacing.sm },
  chip: {
    borderRadius: 999,
    borderWidth: 1,
    borderColor: colors.line,
    backgroundColor: colors.white,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
    minHeight: 36,
    justifyContent: "center",
  },
  chipActive: { borderColor: colors.brand, backgroundColor: colors.brand },
  chipText: { color: colors.text, ...typeScale.secondary },
  chipTextActive: { color: colors.white, ...typeScale.label },
});
