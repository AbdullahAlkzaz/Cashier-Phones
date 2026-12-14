import { useEffect, useRef, useState } from "react";
import { BackHandler, KeyboardAvoidingView, Platform, Pressable, ScrollView, StyleSheet, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import {
  AppBar,
  AppText,
  Button,
  Card,
  Field,
} from "../components/ui";
import { useHideTabBar } from "../navigation/TabBarVisibility";
import { colors, spacing, typeScale, radii } from "../theme";
import { api, ApiError } from "../lib/api";
import { useFeedback } from "../ui/FeedbackProvider";
import {
  buildCustomerCreateBody,
  buildCustomerUpdateBody,
  customerFormValuesFromRow,
  hasCustomerFormErrors,
  isCustomerFormDirty,
  normalizeCustomerPhoneInput,
  validateCustomerForm,
  type CreditLimitMode,
  type CustomerFormErrors,
  type CustomerFormValues,
  type CustomerListRow,
} from "./logic";

type ErrorIssue = { key: keyof CustomerFormValues | "form"; message: string };

const LIMIT_MODE_OPTIONS: ReadonlyArray<{ key: CreditLimitMode; label: string }> = [
  { key: "unlimited", label: "بدون حد" },
  { key: "blocked", label: "ممنوع الآجل" },
  { key: "limit", label: "حد معين" },
];

function collectIssues(errors: CustomerFormErrors, formError?: string | null): ErrorIssue[] {
  const issues: ErrorIssue[] = [];
  const order: Array<keyof CustomerFormValues> = ["name", "phone", "creditMode", "creditLimitEgp", "notes"];
  for (const key of order) {
    const msg = errors[key];
    if (msg) issues.push({ key, message: msg });
  }
  if (formError) issues.push({ key: "form", message: formError });
  return issues;
}

export function CustomerFormScreen({
  customer,
  onCancel,
  onSaved,
}: {
  customer: CustomerListRow | null;
  onCancel: () => void;
  onSaved: (saved: { id: number; name: string } & Partial<CustomerListRow>) => void;
}) {
  useHideTabBar(true);
  const insets = useSafeAreaInsets();
  const { confirm: confirmDialog } = useFeedback();
  const isEdit = customer !== null;
  const original = customerFormValuesFromRow(customer);
  const [values, setValues] = useState<CustomerFormValues>(original);
  const [errors, setErrors] = useState<CustomerFormErrors>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const nameRef = useRef<any>(null);
  const phoneRef = useRef<any>(null);
  const limitRef = useRef<any>(null);
  const notesRef = useRef<any>(null);
  const scrollRef = useRef<any>(null);

  const dirty = isCustomerFormDirty(values, original);

  useEffect(() => {
    const sub = BackHandler.addEventListener("hardwareBackPress", () => {
      void requestClose();
      return true;
    });
    return () => sub.remove();
  });

  const setField = <K extends keyof CustomerFormValues>(key: K, value: CustomerFormValues[K]) => {
    setValues((cur) => ({ ...cur, [key]: value }));
    setErrors((cur) => ({ ...cur, [key]: undefined, form: undefined }));
    setFormError(null);
  };

  async function requestClose() {
    if (saving) return;
    if (!dirty) {
      onCancel();
      return;
    }
    const ok = await confirmDialog({
      title: "ترك الصفحة",
      message: "فيه بيانات ما اتحفظتش. هل تريد الخروج؟",
      confirmLabel: "خروج",
      cancelLabel: "البقاء",
      tone: "danger",
    });
    if (ok) onCancel();
  }

  function focusIssue(issue: ErrorIssue) {
    const map: Record<string, any> = { name: nameRef, phone: phoneRef, creditLimitEgp: limitRef, notes: notesRef };
    const ref = map[issue.key];
    if (ref?.current?.focus) ref.current.focus();
    else (scrollRef.current as any)?.scrollTo?.({ y: 0, animated: true });
  }

  async function submit() {
    if (saving) return;
    const nextErrors = validateCustomerForm(values);
    setErrors(nextErrors);
    setFormError(null);
    if (hasCustomerFormErrors(nextErrors)) {
      const first = collectIssues(nextErrors)[0];
      if (first) focusIssue(first);
      return;
    }

    if (isEdit) {
      const built = buildCustomerUpdateBody(values, original);
      if ("noChange" in built) {
        setFormError("لا يوجد تغيير للحفظ.");
        return;
      }
      if ("error" in built) {
        const errs = built.error as CustomerFormErrors;
        setErrors(errs);
        const first = collectIssues(errs)[0];
        if (first) focusIssue(first);
        return;
      }
      const body = built as Record<string, unknown>;
      setSaving(true);
      try {
        const saved = await api.updateCustomer(customer.id, body);
        onSaved(saved as any);
      } catch (e) {
        const err = e as ApiError | null;
        if (err?.code === "DUPLICATE_CUSTOMER") {
          setErrors((cur) => ({ ...cur, name: "اسم العميل ده موجود قبل كده" }));
          nameRef.current?.focus?.();
        } else if (err?.code === "CUSTOMER_NO_CHANGE") {
          setFormError("لا يوجد تغيير للحفظ.");
        } else if (err?.code === "FORBIDDEN") {
          setFormError("ليس لديك صلاحية تعديل العملاء");
        } else {
          setFormError(err?.messageAr ?? err?.message ?? "تعذّر حفظ العميل.");
        }
      } finally {
        setSaving(false);
      }
      return;
    }

    const built = buildCustomerCreateBody(values);
    if ("error" in built) {
      const errs = built.error as CustomerFormErrors;
      setErrors(errs);
      const first = collectIssues(errs)[0];
      if (first) focusIssue(first);
      return;
    }
    const body = built as Record<string, unknown>;
    setSaving(true);
    try {
      const saved = await api.createCustomer(body as any);
      onSaved(saved as any);
    } catch (e) {
      const err = e as ApiError | null;
      if (err?.code === "DUPLICATE_CUSTOMER") {
        setErrors((cur) => ({ ...cur, name: "اسم العميل ده موجود قبل كده" }));
        nameRef.current?.focus?.();
      } else if (err?.code === "FORBIDDEN") {
        setFormError("ليس لديك صلاحية إضافة عميل");
      } else {
        setFormError(err?.messageAr ?? err?.message ?? "تعذّر حفظ العميل.");
      }
    } finally {
      setSaving(false);
    }
  }

  const issues = collectIssues(errors, formError);

  return (
    <View style={styles.root}>
      <AppBar title={isEdit ? "تعديل عميل" : "إضافة عميل"} onBack={() => void requestClose()} />
      <KeyboardAvoidingView style={styles.flex} behavior={Platform.OS === "ios" ? "padding" : undefined}>
        <ScrollView ref={scrollRef} contentContainerStyle={[styles.content, { paddingBottom: spacing.xxxl + insets.bottom }]} keyboardShouldPersistTaps="handled">
          {issues.length > 0 ? (
            <View style={styles.errorSummary}>
              <AppText style={styles.errorSummaryTitle}>راجع البيانات دي:</AppText>
              {issues.map((issue) => (
                <Pressable key={String(issue.key)} onPress={() => focusIssue(issue)} accessibilityRole="button" accessibilityLabel={issue.message}>
                  <AppText style={styles.errorSummaryItem}>• {issue.message}</AppText>
                </Pressable>
              ))}
            </View>
          ) : null}

          <Card>
            <AppText style={styles.sectionTitle}>بيانات العميل</AppText>
            <Field
              label="اسم العميل *"
              value={values.name}
              onChangeText={(t) => setField("name", t)}
              placeholder="اسم العميل"
              error={errors.name}
              inputRef={nameRef}
              maxLength={160}
            />
            <Field
              label="الهاتف"
              value={values.phone}
              onChangeText={(t) => setField("phone", normalizeCustomerPhoneInput(t))}
              placeholder="01xxxxxxxxx"
              keyboardType="phone-pad"
              error={errors.phone}
              inputRef={phoneRef}
              maxLength={40}
            />
          </Card>

          <Card>
            <AppText style={styles.sectionTitle}>حد الآجل</AppText>
            <View style={styles.chips}>
              {LIMIT_MODE_OPTIONS.map((opt) => {
                const selected = values.creditMode === opt.key;
                return (
                  <Pressable
                    key={opt.key}
                    onPress={() => {
                      setField("creditMode", opt.key);
                      if (opt.key !== "limit") setErrors((cur) => ({ ...cur, creditLimitEgp: undefined }));
                    }}
                    accessibilityRole="button"
                    accessibilityLabel={opt.label}
                    accessibilityState={{ selected }}
                    style={[styles.chip, selected ? styles.chipSelected : null]}
                  >
                    <AppText style={[styles.chipText, selected ? styles.chipTextSelected : null]}>{opt.label}</AppText>
                  </Pressable>
                );
              })}
            </View>
            {values.creditMode === "limit" ? (
              <View style={styles.limitField}>
                <Field
                  label="أقصى باقي مسموح (ج.م) *"
                  value={values.creditLimitEgp}
                  onChangeText={(t) => setField("creditLimitEgp", t)}
                  placeholder="0"
                  keyboardType="decimal-pad"
                  error={errors.creditLimitEgp}
                  inputRef={limitRef}
                />
              </View>
            ) : null}
          </Card>

          <Card>
            <AppText style={styles.sectionTitle}>ملاحظات</AppText>
            <Field
              label="ملاحظات"
              value={values.notes}
              onChangeText={(t) => setField("notes", t)}
              placeholder="ملاحظات (اختياري)"
              error={errors.notes}
              inputRef={notesRef}
              maxLength={500}
              multiline
            />
          </Card>

          <View style={styles.actions}>
            <Button label={isEdit ? "حفظ التعديل" : "إضافة العميل"} onPress={() => void submit()} loading={saving} />
            <Button label="إلغاء" onPress={() => void requestClose()} tone="quiet" disabled={saving} />
          </View>
        </ScrollView>
      </KeyboardAvoidingView>
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: "transparent" },
  flex: { flex: 1 },
  content: { paddingHorizontal: spacing.lg, paddingTop: spacing.md, gap: spacing.lg },
  sectionTitle: { ...typeScale.section, color: colors.text, marginBottom: spacing.sm },
  errorSummary: {
    borderWidth: 1,
    borderColor: colors.redSoft,
    backgroundColor: colors.redSoft,
    borderRadius: radii.input,
    padding: spacing.md,
    gap: 4,
  },
  errorSummaryTitle: { ...typeScale.secondary, color: colors.red, fontWeight: "800" },
  errorSummaryItem: { ...typeScale.secondary, color: colors.red },
  fieldError: { ...typeScale.secondary, color: colors.red, marginTop: spacing.xs },
  chips: { flexDirection: "row", flexWrap: "wrap", gap: spacing.sm },
  chip: {
    minHeight: 40,
    paddingHorizontal: spacing.lg,
    borderRadius: radii.pill,
    borderWidth: 1,
    borderColor: colors.line,
    backgroundColor: colors.white,
    alignItems: "center",
    justifyContent: "center",
  },
  chipSelected: { borderColor: colors.brand, backgroundColor: colors.brandSoft },
  chipText: { ...typeScale.body, color: colors.text, fontWeight: "600" },
  chipTextSelected: { color: colors.brand, fontWeight: "800" },
  limitField: { marginTop: spacing.md },
  actions: { gap: spacing.sm, marginTop: spacing.sm },
});
