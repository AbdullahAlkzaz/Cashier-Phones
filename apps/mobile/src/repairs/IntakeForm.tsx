import { egpToPiasters, formatEGP } from "@cashier/shared";
import { useEffect, useRef, useState } from "react";
import {
  Alert,
  BackHandler,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  View,
  type ScrollViewInstance,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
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
  Stepper,
} from "../components/ui";
import { api, ApiError } from "../lib/api";
import { keyboardLift } from "../lib/keyboardLift";
import { useKeyboardHeight } from "../lib/useKeyboardHeight";
import { makeIdempotencyKey } from "../sales/checkout";
import { useAuth } from "../state/AuthProvider";
import { useFeedback } from "../ui/FeedbackProvider";
import { colors, layout, radii, spacing, typeScale } from "../theme";
import { INTAKE_STEPS, errorsForStep, firstStepWithErrors, type IntakeStepKey } from "./intakeSteps";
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
import { applyCatalogPick, applyCatalogTextInput, type CatalogSuggestion } from "../catalog/logic";
import { DeviceModelPicker } from "../components/DeviceModelPicker";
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

function SummaryLine({ label, value }: { label: string; value: string }) {
  return (
    <View style={styles.summaryLine}>
      <AppText style={styles.muted}>{label}</AppText>
      <AppText style={styles.summaryValue}>{value}</AppText>
    </View>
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
  const insets = useSafeAreaInsets();
  const { confirm: confirmDialog, toast } = useFeedback();
  const keyboardHeight = useKeyboardHeight();
  // Android resizes the window (softwareKeyboardLayoutMode=resize); iOS needs a manual lift.
  const footerLift = Platform.OS === "ios" ? keyboardLift(keyboardHeight, insets.bottom, Platform.OS) : 0;
  const [values, setValues] = useState<IntakeValues>(EMPTY_INTAKE);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [previous, setPrevious] = useState<RepairRow[] | null>(null);
  const [selectedModelLabel, setSelectedModelLabel] = useState<string | null>(null);
  const [step, setStep] = useState<IntakeStepKey>("customer");
  const scrollRef = useRef<ScrollViewInstance>(null);
  // One request id per form: a retry after a timeout can never create a second ticket.
  const requestId = useRef(makeIdempotencyKey());
  const inFlight = useRef(false);
  const dirty = isIntakeDirty(values);
  const stepIndex = Math.max(
    0,
    INTAKE_STEPS.findIndex((item) => item.key === step),
  );
  const isLast = stepIndex === INTAKE_STEPS.length - 1;

  const set = <K extends keyof IntakeValues>(key: K, value: IntakeValues[K]) => {
    setValues((current) => ({ ...current, [key]: value }));
    setErrors((current) => {
      if (!current[key]) return current;
      const { [key]: _removed, ...rest } = current;
      return rest;
    });
  };

  function onDeviceModelChange(text: string) {
    const next = applyCatalogTextInput(text, {
      value: values.device_model,
      catalog_model_id: values.catalog_model_id,
      selectedLabel: selectedModelLabel,
    });
    setSelectedModelLabel(next.selectedLabel);
    setValues((current) => ({ ...current, device_model: next.value, catalog_model_id: next.catalog_model_id }));
    setErrors((current) => {
      if (!current.device_model) return current;
      const { device_model: _removed, ...rest } = current;
      return rest;
    });
  }

  function pickCatalogSuggestion(item: CatalogSuggestion) {
    const picked = applyCatalogPick(item);
    setSelectedModelLabel(picked.selectedLabel);
    setValues((current) => ({ ...current, device_model: picked.value, catalog_model_id: picked.catalog_model_id }));
    setErrors((current) => {
      if (!current.device_model) return current;
      const { device_model: _removed, ...rest } = current;
      return rest;
    });
  }

  const goTo = (key: IntakeStepKey) => {
    setStep(key);
    setSubmitError(null);
    scrollRef.current?.scrollTo({ y: 0, animated: false });
  };

  const leave = async () => {
    if (!dirty) return onCancel();
    const ok = await confirmDialog({
      title: "إلغاء التذكرة",
      message: "البيانات المكتوبة هتتمسح. تكمل؟",
      confirmLabel: "إلغاء التذكرة",
      cancelLabel: "كمّل الكتابة",
      tone: "danger",
    });
    if (ok) onCancel();
  };

  // Back goes to the previous step; on the first step it leaves the form (asking if data was typed).
  const back = () => {
    const target = INTAKE_STEPS[stepIndex - 1];
    if (target) goTo(target.key);
    else leave();
  };

  useEffect(() => {
    const subscription = BackHandler.addEventListener("hardwareBackPress", () => {
      back();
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

  function next() {
    const here = errorsForStep(step, validateIntake(values));
    if (Object.keys(here).length) {
      setErrors((current) => ({ ...current, ...here }));
      return;
    }
    const target = INTAKE_STEPS[stepIndex + 1];
    if (target) goTo(target.key);
  }

  async function submit() {
    if (inFlight.current) return;
    setSubmitError(null);
    const found = validateIntake(values);
    setErrors(found);
    const firstBad = firstStepWithErrors(found);
    if (firstBad) {
      if (firstBad !== step) goTo(firstBad);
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
  const currentLabel = INTAKE_STEPS[stepIndex]?.label ?? "";
  const estimatedPiasters = values.estimated.trim() ? egpToPiasters(values.estimated) : null;
  const lockLabel = LOCK_ITEMS.find((item) => item.key === values.lock_type)?.label ?? "بدون قفل";

  return (
    <Screen
      scroll={false}
      contentStyle={{ paddingBottom: 0 }}
      header={
        <AppBar
          title="استلام جهاز"
          subtitle={`الخطوة ${stepIndex + 1} من ${INTAKE_STEPS.length} — ${currentLabel}`}
          onBack={back}
        />
      }
    >
      <ScrollView
        ref={scrollRef}
        style={styles.body}
        contentContainerStyle={[styles.bodyContent, { paddingBottom: spacing.xl + keyboardLift(keyboardHeight, insets.bottom, Platform.OS) }]}
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode="on-drag"
        showsVerticalScrollIndicator={false}
      >
        <Stepper steps={INTAKE_STEPS} currentKey={step} />

        {submitError ? <ErrorBanner message={submitError} /> : null}

        {step === "customer" ? (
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
        ) : null}

        {step === "device" ? (
          <>
            <Card>
              <SectionHeader title="الجهاز" />
              <DeviceModelPicker
                label="موديل الجهاز"
                value={values.device_model}
                onChangeText={onDeviceModelChange}
                onPick={pickCatalogSuggestion}
                error={errors.device_model}
                selectedLabel={selectedModelLabel}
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
          </>
        ) : null}

        {step === "lock" ? (
          <Card>
            <SectionHeader title="قفل الجهاز" />
            <AppText style={styles.muted}>بدون قفل، أو PIN / كلمة سر، أو نقش — زي ما العميل سلّمه.</AppText>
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
        ) : null}

        {step === "review" ? (
          <>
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

            <Card>
              <SectionHeader title="مراجعة التذكرة" />
              <SummaryLine label="العميل" value={values.customer_name.trim() || "—"} />
              <SummaryLine label="التليفون" value={values.customer_phone.trim() || "—"} />
              <SummaryLine label="الجهاز" value={values.device_model.trim() || "—"} />
              <SummaryLine label="العطل" value={values.fault.trim() || "—"} />
              <SummaryLine label="الملحقات" value={accessories.length ? accessories.join("، ") : "بدون"} />
              <SummaryLine
                label="القفل"
                value={values.lock_type === "none" || !values.lock_code.trim() ? "بدون قفل" : lockLabel}
              />
              <SummaryLine
                label="السعر التقديري"
                value={estimatedPiasters === null ? "لم يحدد" : formatEGP(estimatedPiasters)}
              />
            </Card>
          </>
        ) : null}
      </ScrollView>

      <View style={[styles.footer, { paddingBottom: insets.bottom + spacing.md + footerLift }]}>
        <View style={styles.footerSide}>
          <Button
            label={stepIndex === 0 ? "إلغاء" : "السابق"}
            tone="secondary"
            disabled={saving}
            onPress={back}
          />
        </View>
        <View style={styles.footerMain}>
          {isLast ? (
            <Button label="حفظ التذكرة" tone="confirm" loading={saving} onPress={submit} />
          ) : (
            <Button label="التالي" onPress={next} />
          )}
        </View>
      </View>
    </Screen>
  );
}

const styles = StyleSheet.create({
  body: { flex: 1 },
  bodyContent: {
    padding: layout.screenPaddingHorizontal,
    gap: spacing.md,
    paddingBottom: spacing.xl,
  },
  footer: {
    flexDirection: "row",
    alignItems: "flex-start",
    gap: spacing.md,
    paddingTop: spacing.md,
    paddingHorizontal: layout.screenPaddingHorizontal,
    backgroundColor: colors.white,
    borderTopWidth: 1,
    borderTopColor: colors.lineSoft,
  },
  footerSide: { flex: 1 },
  footerMain: { flex: 2 },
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
  previousText: { color: colors.text, ...typeScale.body, flex: 1 },
  modelWrap: { gap: spacing.xs },
  suggestBox: {
    borderWidth: 1,
    borderColor: colors.lineSoft,
    borderRadius: radii.input,
    backgroundColor: colors.white,
    overflow: "hidden",
  },
  suggestRow: {
    minHeight: 44,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
    flexDirection: "row",
    alignItems: "center",
    gap: spacing.sm,
  },
  suggestItem: {
    minHeight: 44,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
    justifyContent: "center",
    borderBottomWidth: 1,
    borderBottomColor: colors.lineSoft,
  },
  suggestText: { color: colors.text, ...typeScale.body, writingDirection: "ltr", textAlign: "left" },
  suggestMuted: { color: colors.muted, ...typeScale.secondary },
  summaryLine: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "flex-start",
    gap: spacing.md,
  },
  summaryValue: { color: colors.text, ...typeScale.body, flexShrink: 1 },
});
