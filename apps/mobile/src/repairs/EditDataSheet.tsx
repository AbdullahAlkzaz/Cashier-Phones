import { useEffect, useRef, useState } from "react";
import { ActivityIndicator, Platform, Pressable, ScrollView, StyleSheet, View } from "react-native";
import type { LockType } from "@cashier/shared";
import {
  AppText,
  BottomSheet,
  Button,
  ErrorBanner,
  Field,
  FilterChips,
} from "../components/ui";
import { api, ApiError } from "../lib/api";
import { keyboardLift } from "../lib/keyboardLift";
import { useKeyboardHeight } from "../lib/useKeyboardHeight";
import { useAuth } from "../state/AuthProvider";
import { colors, radii, spacing, typeScale } from "../theme";
import { LockPatternInput } from "./LockPatternInput";
import {
  ACCESSORY_OPTIONS,
  accessoryTokens,
  addFaultToken,
  COMMON_FAULTS,
  toLatinDigits,
  toggleAccessory,
  validateIntake,
  type IntakeValues,
  type RepairDetail,
} from "./logic";
import {
  applyCatalogPick,
  applyCatalogTextInput,
  buildRepairEditBody,
  repairEditDevicePatch,
  type CatalogSuggestion,
} from "../catalog/logic";
import { DeviceModelPicker } from "../components/DeviceModelPicker";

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

function valuesFromTicket(ticket: RepairDetail): IntakeValues {
  return {
    customer_name: ticket.customer_name,
    customer_phone: ticket.customer_phone,
    device_model: ticket.device_model,
    catalog_model_id: null,
    fault: ticket.fault,
    accessories: ticket.accessories ?? "",
    lock_type: (ticket.lock_type ?? "none") as LockType,
    lock_code: ticket.lock_code ?? "",
    notes: ticket.notes ?? "",
    estimated: "",
  };
}

export function EditDataSheet({
  ticket,
  visible,
  onClose,
  onSaved,
}: {
  ticket: RepairDetail;
  visible: boolean;
  onClose: () => void;
  onSaved: (next: RepairDetail) => void;
}) {
  const { handleError } = useAuth();
  const keyboardHeight = useKeyboardHeight();
  const [values, setValues] = useState<IntakeValues>(() => valuesFromTicket(ticket));
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [selectedModelLabel, setSelectedModelLabel] = useState<string | null>(null);
  const originalDeviceModelRef = useRef(ticket.device_model);
  const inFlight = useRef(false);

  useEffect(() => {
    if (!visible) return;
    setValues(valuesFromTicket(ticket));
    setErrors({});
    setSubmitError(null);
    setSelectedModelLabel(null);
    originalDeviceModelRef.current = ticket.device_model;
  }, [visible, ticket]);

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

  async function save() {
    if (inFlight.current) return;
    setSubmitError(null);
    const found = validateIntake(values);
    // edit does not use estimated price; ignore estimated error
    const { estimated: _ignored, ...relevant } = found;
    setErrors(relevant);
    if (Object.keys(relevant).length > 0) {
      setSubmitError("راجع الحقول المعلّمة بالأحمر");
      return;
    }
    inFlight.current = true;
    setSaving(true);
    try {
      const baseBody = {
        customer_name: values.customer_name.trim(),
        customer_phone: values.customer_phone.trim(),
        device_model: values.device_model.trim(),
        fault: values.fault.trim(),
        accessories: values.accessories.trim() || null,
        lock_type: values.lock_type,
        lock_code: values.lock_type === "none" ? null : values.lock_code.trim() || null,
        notes: values.notes.trim() || null,
      };
      const patch = repairEditDevicePatch({
        originalDeviceModel: originalDeviceModelRef.current,
        currentDeviceModel: values.device_model,
        catalogModelId: values.catalog_model_id,
        selectedLabel: selectedModelLabel,
      });
      const next = await api.updateRepair(ticket.id, buildRepairEditBody(baseBody, patch));
      onSaved(next);
    } catch (e) {
      if (e instanceof ApiError && (e.status === 0 || e.code === "TIMEOUT")) {
        setSubmitError("تعذر التأكد من حفظ التعديلات. حدّث التذكرة وتأكد قبل ما تعيد المحاولة.");
      } else {
        const view = await handleError(e);
        if (view.action !== "pairing" && view.action !== "reenterKey" && view.action !== "clearSession")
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
    <BottomSheet visible={visible} onClose={saving ? () => undefined : onClose} title="تعديل بيانات التذكرة">
      <ScrollView
        keyboardShouldPersistTaps="handled"
        showsVerticalScrollIndicator={false}
        contentContainerStyle={{ gap: spacing.md, paddingBottom: spacing.md + keyboardLift(keyboardHeight, 0, Platform.OS) }}
      >
      {submitError ? <ErrorBanner message={submitError} /> : null}
      <Field
        label="اسم العميل"
        value={values.customer_name}
        onChangeText={(text) => set("customer_name", text)}
        error={errors.customer_name}
      />
      <Field
        label="رقم التليفون"
        value={values.customer_phone}
        onChangeText={(text) => set("customer_phone", toLatinDigits(text))}
        keyboardType="phone-pad"
        error={errors.customer_phone}
      />
      <DeviceModelPicker
        label="موديل الجهاز"
        value={values.device_model}
        onChangeText={onDeviceModelChange}
        onPick={pickCatalogSuggestion}
        error={errors.device_model}
        selectedLabel={selectedModelLabel}
      />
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
          <Chip key={item} label={item} active={faults.includes(item)} onPress={() => set("fault", addFaultToken(values.fault, item))} />
        ))}
      </View>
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
        label="تفاصيل إضافية للملحقات (اختياري)"
        value={values.accessories}
        onChangeText={(text) => set("accessories", text)}
        maxLength={300}
      />
      <AppText style={styles.label}>قفل الجهاز</AppText>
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
      <Field
        label="ملاحظات (اختياري)"
        value={values.notes}
        onChangeText={(text) => set("notes", text)}
        multiline
        maxLength={500}
      />
      <Button label="حفظ التعديلات" tone="confirm" loading={saving} onPress={() => void save()} />
      </ScrollView>
    </BottomSheet>
  );
}

const styles = StyleSheet.create({
  label: { color: colors.text, ...typeScale.label },
  error: { color: colors.red, ...typeScale.secondary },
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
  chipActive: { borderColor: colors.brand, backgroundColor: colors.brandSoft },
  chipText: { color: colors.text, ...typeScale.secondary },
  chipTextActive: { color: colors.brandDark, ...typeScale.label },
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
});
