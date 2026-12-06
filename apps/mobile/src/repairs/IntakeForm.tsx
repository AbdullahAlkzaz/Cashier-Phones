import { useEffect, useRef, useState } from "react";
import { Alert, BackHandler, Pressable, StyleSheet, View } from "react-native";
import {
  AppBar,
  AppText,
  Button,
  Card,
  ErrorBanner,
  Field,
  FilterChips,
  Screen,
  SectionHeader,
} from "../components/ui";
import { api, ApiError } from "../lib/api";
import { makeIdempotencyKey } from "../sales/checkout";
import { useAuth } from "../state/AuthProvider";
import { colors, radii, spacing, typeScale } from "../theme";
import { LockPatternInput } from "./LockPatternInput";
import {
  ACCESSORY_OPTIONS,
  COMMON_FAULTS,
  EMPTY_INTAKE,
  accessoryTokens,
  addFaultToken,
  buildIntakeBody,
  formatDateTime,
  isIntakeDirty,
  STATUS_LABEL,
  toLatinDigits,
  toggleAccessory,
  validateIntake,
  type IntakeValues,
  type RepairDetail,
  type RepairRow,
} from "./logic";
import type { LockType } from "@cashier/shared";

const LOCK_ITEMS: Array<{ key: LockType; label: string; icon: string }> = [
  { key: "none", label: "بدون قفل", icon: "x" },
  { key: "text", label: "PIN / كلمة سر", icon: "lock" },
  { key: "pattern", label: "نقش", icon: "sparkles" },
];

function Chip({ label, active, onPress }: { label: string; active: boolean; onPress: () => void }) {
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

export function IntakeForm({
  onCancel,
  onCreated,
}: {
  onCancel: () => void;
  onCreated: (created: RepairDetail) => void;
}) {
  const { handleError } = useAuth();
  const [values, setValues] = useState<IntakeValues>(EMPTY_INTAKE);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [previous, setPrevious] = useState<RepairRow[] | null>(null);
  // One request id per form: a retry after a timeout can never create a second ticket.
  const requestId = useRef(makeIdempotencyKey());
  const inFlight = useRef(false);
  const dirty = isIntakeDirty(values);

  const set = <K extends keyof IntakeValues>(key: K, value: IntakeValues[K]) => {
    setValues((current) => ({ ...current, [key]: value }));
    setErrors((current) => {
      if (!current[key]) return current;
      const { [key]: _removed, ...rest } = current;
      return rest;
    });
  };

  const leave = () => {
    if (!dirty) return onCancel();
    Alert.alert("إلغاء التذكرة", "البيانات المكتوبة هتتمسح. تكمل؟", [
      { text: "كمّل الكتابة", style: "cancel" },
      { text: "إلغاء", style: "destructive", onPress: onCancel },
    ]);
  };

  useEffect(() => {
    const subscription = BackHandler.addEventListener("hardwareBackPress", () => {
      leave();
      return true;
    });
    return () => subscription.remove();
  });

  // Typing a phone shows that number's earlier tickets and fills a still-empty name.
  useEffect(() => {
    const phone = values.customer_phone.trim();
    if (phone.length < 7) {
      setPrevious(null);
      return;
    }
    let cancelled = false;
    const timer = setTimeout(() => {
      api
        .listRepairs({ status: "all", search: phone, page: 1 })
        .then((result) => {
          if (cancelled) return;
          const items = result.items.slice(0, 5);
          setPrevious(items);
          const latest = items[0];
          if (latest)
            setValues((current) =>
              current.customer_name.trim()
                ? current
                : { ...current, customer_name: latest.customer_name },
            );
        })
        // History is a convenience: a failure must not block the intake.
        .catch(() => {
          if (!cancelled) setPrevious(null);
        });
    }, 350);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [values.customer_phone]);

  async function submit() {
    if (inFlight.current) return;
    setSubmitError(null);
    const found = validateIntake(values);
    setErrors(found);
    if (Object.keys(found).length) {
      setSubmitError("راجع الحقول المعلّمة بالأحمر");
      return;
    }
    inFlight.current = true;
    setSaving(true);
    try {
      const created = await api.createRepair(buildIntakeBody(values, requestId.current));
      onCreated(created);
    } catch (error) {
      if (error instanceof ApiError && (error.status === 0 || error.code === "TIMEOUT")) {
        setSubmitError("تعذر التأكد من حفظ التذكرة. اضغط حفظ تاني بنفس البيانات — مش هتتسجل مرتين.");
      } else {
        const view = await handleError(error);
        if (view.action === "pairing" || view.action === "reenterKey" || view.action === "clearSession")
          return;
        setSubmitError(view.message);
      }
    } finally {
      inFlight.current = false;
      setSaving(false);
    }
  }

  const accessories = accessoryTokens(values.accessories);
  const faults = accessoryTokens(values.fault);

  return (
    <Screen
      header={<AppBar title="استلام جهاز" subtitle="اكتب التليفون الأول عشان تظهر تذاكر العميل" onBack={leave} />}
    >

      <Card>
        <SectionHeader title="العميل" />
        <Field
          label="رقم التليفون"
          value={values.customer_phone}
          onChangeText={(text) => set("customer_phone", toLatinDigits(text))}
          keyboardType="phone-pad"
          error={errors.customer_phone}
        />
        {previous ? (
          <View style={styles.previous}>
            <AppText style={styles.previousTitle}>تذاكر سابقة لنفس الرقم</AppText>
            {previous.length === 0 ? (
              <AppText style={styles.muted}>مفيش تذاكر قديمة بالرقم ده.</AppText>
            ) : (
              previous.map((ticket) => (
                <View key={ticket.id} style={styles.previousRow}>
                  <AppText style={styles.previousNumber}>#{ticket.number}</AppText>
                  <AppText style={styles.previousText} numberOfLines={1}>
                    {ticket.device_model} — {ticket.fault}
                  </AppText>
                  <AppText style={styles.muted}>
                    {STATUS_LABEL[ticket.status]} · {formatDateTime(ticket.received_at).slice(0, 10)}
                  </AppText>
                </View>
              ))
            )}
          </View>
        ) : null}
        <Field
          label="اسم العميل"
          value={values.customer_name}
          onChangeText={(text) => set("customer_name", text)}
          error={errors.customer_name}
        />
      </Card>

      <Card>
        <SectionHeader title="الجهاز" />
        <Field
          label="موديل الجهاز"
          value={values.device_model}
          onChangeText={(text) => set("device_model", text)}
          error={errors.device_model}
        />
        <AppText style={styles.label}>الملحقات المستلمة</AppText>
        <View style={styles.chips}>
          {ACCESSORY_OPTIONS.map((item) => (
            <Chip
              key={item}
              label={item}
              active={accessories.includes(item)}
              onPress={() => set("accessories", toggleAccessory(values.accessories, item))}
            />
          ))}
          <Chip label="بدون" active={accessories.length === 0} onPress={() => set("accessories", "")} />
        </View>
        <Field
          label="تفاصيل إضافية (اختياري)"
          value={values.accessories}
          onChangeText={(text) => set("accessories", text)}
          maxLength={300}
        />
      </Card>

      <Card>
        <SectionHeader title="العطل" />
        <Field
          label="وصف العطل"
          value={values.fault}
          onChangeText={(text) => set("fault", text)}
          multiline
          maxLength={500}
          error={errors.fault}
        />
        <View style={styles.chips}>
          {COMMON_FAULTS.map((item) => (
            <Chip
              key={item}
              label={item}
              active={faults.includes(item)}
              onPress={() => set("fault", addFaultToken(values.fault, item))}
            />
          ))}
        </View>
      </Card>

      <Card>
        <SectionHeader title="قفل الجهاز" />
        <FilterChips
          items={LOCK_ITEMS}
          selected={values.lock_type}
          onSelect={(key) => {
            setValues((current) => ({ ...current, lock_type: key as LockType, lock_code: "" }));
            setErrors((current) => {
              const { lock_code: _removed, ...rest } = current;
              return rest;
            });
          }}
        />
        {values.lock_type === "text" ? (
          <Field
            label="الكود أو كلمة السر"
            value={values.lock_code}
            onChangeText={(text) => set("lock_code", toLatinDigits(text))}
            maxLength={32}
            error={errors.lock_code}
          />
        ) : null}
        {values.lock_type === "pattern" ? (
          <>
            <LockPatternInput code={values.lock_code} onChange={(code) => set("lock_code", code)} />
            {errors.lock_code ? <AppText style={styles.error}>{errors.lock_code}</AppText> : null}
          </>
        ) : null}
      </Card>

      <Card>
        <SectionHeader title="السعر والملاحظات" />
        <Field
          label="السعر التقديري (ج) — اختياري"
          value={values.estimated}
          onChangeText={(text) => set("estimated", toLatinDigits(text))}
          keyboardType="decimal-pad"
          error={errors.estimated}
        />
        <Field
          label="ملاحظات (اختياري)"
          value={values.notes}
          onChangeText={(text) => set("notes", text)}
          multiline
          maxLength={500}
        />
      </Card>

      {submitError ? <ErrorBanner message={submitError} /> : null}
      <Button label="حفظ التذكرة" tone="confirm" loading={saving} onPress={submit} />
      <Button label="إلغاء" tone="secondary" disabled={saving} onPress={leave} />
    </Screen>
  );
}

const styles = StyleSheet.create({
  back: { flexDirection: "row", alignItems: "center", gap: 6, alignSelf: "flex-start" },
  backText: { color: colors.brand, ...typeScale.label },
  label: { color: colors.text, ...typeScale.label },
  muted: { color: colors.muted, ...typeScale.secondary },
  error: { color: colors.red, ...typeScale.secondary },
  chips: { flexDirection: "row", flexWrap: "wrap", gap: spacing.sm },
  chip: {
    minHeight: 38,
    paddingHorizontal: spacing.md,
    borderRadius: radii.pill,
    borderWidth: 1,
    borderColor: colors.line,
    backgroundColor: colors.white,
    alignItems: "center",
    justifyContent: "center",
  },
  chipActive: { backgroundColor: colors.brand, borderColor: colors.brand },
  chipText: { color: colors.text, ...typeScale.label },
  chipTextActive: { color: colors.white },
  previous: {
    backgroundColor: colors.surface,
    borderRadius: radii.input,
    padding: spacing.md,
    gap: spacing.sm,
  },
  previousTitle: { color: colors.navy, ...typeScale.label },
  previousRow: { gap: 2 },
  previousNumber: { color: colors.brand, ...typeScale.label },
  previousText: { color: colors.text, ...typeScale.body },
});
