import { useCallback, useEffect, useRef, useState } from "react";
import { BackHandler, KeyboardAvoidingView, Platform, Pressable, ScrollView, StyleSheet, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import {
  AppBar,
  AppText,
  Button,
  Card,
  ErrorBanner,
  Field,
} from "../components/ui";
import { useHideTabBar } from "../navigation/TabBarVisibility";
import { colors, spacing, typeScale, radii } from "../theme";
import { Icon } from "../components/Icon";
import { api, ApiError } from "../lib/api";
import { invalidateCache } from "../lib/memoryCache";
import { useFeedback } from "../ui/FeedbackProvider";
import {
  SUPPLIER_CATEGORY_OPTIONS,
  buildSupplierCreateBody,
  buildSupplierUpdateBody,
  hasSupplierFormErrors,
  isSupplierFormDirty,
  normalizeSupplierPhoneInput,
  supplierFormValuesFromRow,
  toggleSupplierCategory,
  validateSupplierForm,
  type SupplierCategory,
  type SupplierFormErrors,
  type SupplierFormValues,
  type SupplierListRow,
} from "./logic";

type ErrorIssue = { key: keyof SupplierFormValues | "form"; message: string };

function collectIssues(errors: SupplierFormErrors, formError?: string | null): ErrorIssue[] {
  const issues: ErrorIssue[] = [];
  const order: Array<keyof SupplierFormValues> = ["name", "phone", "business", "address", "notes", "categories"];
  for (const key of order) {
    const msg = errors[key];
    if (msg) issues.push({ key, message: msg });
  }
  if (formError) issues.push({ key: "form", message: formError });
  return issues;
}

export function SupplierFormScreen({
  supplier,
  onCancel,
  onSaved,
}: {
  supplier: SupplierListRow | null;
  onCancel: () => void;
  onSaved: () => void;
}) {
  useHideTabBar(true);
  const insets = useSafeAreaInsets();
  const { confirm: confirmDialog } = useFeedback();
  const isEdit = supplier !== null;
  const original = supplierFormValuesFromRow(supplier);
  const [values, setValues] = useState<SupplierFormValues>(original);
  const [errors, setErrors] = useState<SupplierFormErrors>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const nameRef = useRef<any>(null);
  const phoneRef = useRef<any>(null);
  const businessRef = useRef<any>(null);
  const addressRef = useRef<any>(null);
  const notesRef = useRef<any>(null);
  const scrollRef = useRef<any>(null);

  const dirty = isSupplierFormDirty(values, original);

  useEffect(() => {
    const sub = BackHandler.addEventListener("hardwareBackPress", () => {
      requestClose();
      return true;
    });
    return () => sub.remove();
  });

  const setField = (key: keyof SupplierFormValues, value: string | SupplierCategory[]) => {
    setValues((cur) => ({ ...cur, [key]: value } as SupplierFormValues));
    setErrors((cur) => ({ ...cur, [key]: undefined }));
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
    const map: Record<string, any> = {
      name: nameRef,
      phone: phoneRef,
      business: businessRef,
      address: addressRef,
      notes: notesRef,
    };
    const ref = map[issue.key];
    if (ref?.current?.focus) ref.current.focus();
    else (scrollRef.current as any)?.scrollTo?.({ y: 0, animated: true });
  }

  async function submit() {
    if (saving) return;
    const nextErrors = validateSupplierForm(values);
    setErrors(nextErrors);
    setFormError(null);
    if (hasSupplierFormErrors(nextErrors)) {
      const first = collectIssues(nextErrors)[0];
      if (first) focusIssue(first);
      return;
    }

    if (isEdit) {
      const body = buildSupplierUpdateBody(values, original);
      if (Object.keys(body).length === 0) {
        setFormError("لا يوجد تغيير للحفظ.");
        return;
      }
      setSaving(true);
      try {
        await api.updateSupplier(supplier.id, body);
        onSaved();
      } catch (e) {
        const err = e as ApiError | null;
        if (err?.code === "DUPLICATE_SUPPLIER") {
          setErrors((cur) => ({ ...cur, name: "اسم المورد ده موجود قبل كده" }));
          nameRef.current?.focus?.();
        } else if (err?.code === "FORBIDDEN") {
          setFormError("ليس لديك صلاحية الموردين");
        } else {
          setFormError(err?.messageAr ?? err?.message ?? "تعذّر حفظ المورد.");
        }
      } finally {
        setSaving(false);
      }
      return;
    }

    const body = buildSupplierCreateBody(values);
    setSaving(true);
    try {
      await api.createSupplier(body);
      onSaved();
    } catch (e) {
      const err = e as ApiError | null;
      if (err?.code === "DUPLICATE_SUPPLIER") {
        setErrors((cur) => ({ ...cur, name: "اسم المورد ده موجود قبل كده" }));
        nameRef.current?.focus?.();
      } else if (err?.code === "FORBIDDEN") {
        setFormError("ليس لديك صلاحية الموردين");
      } else {
        setFormError(err?.messageAr ?? err?.message ?? "تعذّر حفظ المورد.");
      }
    } finally {
      setSaving(false);
    }
  }

  const issues = collectIssues(errors, formError);

  return (
    <View style={styles.root}>
      <AppBar title={isEdit ? "تعديل مورد" : "إضافة مورد"} onBack={requestClose} />
      <KeyboardAvoidingView style={styles.flex} behavior={Platform.OS === "ios" ? "padding" : undefined}>
        <ScrollView ref={scrollRef} contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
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
            <AppText style={styles.sectionTitle}>بيانات المورد</AppText>
            <Field
              label="اسم المورد *"
              value={values.name}
              onChangeText={(t) => setField("name", t)}
              placeholder="اسم المورد"
              error={errors.name}
              inputRef={nameRef}
              maxLength={160}
            />
            <Field
              label="الهاتف"
              value={values.phone}
              onChangeText={(t) => setField("phone", normalizeSupplierPhoneInput(t))}
              placeholder="01xxxxxxxxx"
              keyboardType="phone-pad"
              error={errors.phone}
              inputRef={phoneRef}
              maxLength={40}
            />
            <Field
              label="النشاط (بيشتغل في إيه)"
              value={values.business}
              onChangeText={(t) => setField("business", t)}
              placeholder="مثال: إكسسوارات، قطع غيار، هواتف"
              error={errors.business}
              inputRef={businessRef}
              maxLength={120}
            />
            <Field
              label="العنوان"
              value={values.address}
              onChangeText={(t) => setField("address", t)}
              placeholder="العنوان"
              error={errors.address}
              inputRef={addressRef}
              maxLength={300}
            />
          </Card>

          <Card>
            <AppText style={styles.sectionTitle}>التصنيفات</AppText>
            <View style={styles.chips}>
              {SUPPLIER_CATEGORY_OPTIONS.map((opt) => {
                const selected = values.categories.includes(opt.key);
                return (
                  <Pressable
                    key={opt.key}
                    onPress={() => {
                      setField("categories", toggleSupplierCategory(values.categories, opt.key));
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
            {errors.categories ? <AppText style={styles.fieldError}>{errors.categories}</AppText> : null}
          </Card>

          <Card>
            <AppText style={styles.sectionTitle}>ملاحظات</AppText>
            <Field
              label="ملاحظات"
              value={values.notes}
              onChangeText={(t) => setField("notes", t)}
              placeholder="ملاحظات"
              error={errors.notes}
              inputRef={notesRef}
              multiline
              maxLength={500}
            />
          </Card>
        </ScrollView>

        <View style={[styles.footer, { paddingBottom: Math.max(insets.bottom, spacing.md) }]}>
          <Button label={saving ? "جارٍ الحفظ..." : "حفظ"} icon="check" onPress={() => void submit()} disabled={saving} />
        </View>
      </KeyboardAvoidingView>
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: "transparent" },
  flex: { flex: 1 },
  content: { padding: spacing.lg, gap: spacing.md, paddingBottom: 120 },
  sectionTitle: { color: colors.navy, ...typeScale.body, fontWeight: "700" },
  chips: { flexDirection: "row", flexWrap: "wrap", gap: spacing.sm },
  chip: {
    minHeight: 36,
    paddingHorizontal: spacing.md,
    borderRadius: radii.pill,
    borderWidth: 1,
    borderColor: colors.line,
    backgroundColor: colors.white,
    alignItems: "center",
    justifyContent: "center",
  },
  chipSelected: { backgroundColor: colors.brandSoft, borderColor: colors.brand },
  chipText: { color: colors.muted, ...typeScale.label },
  chipTextSelected: { color: colors.brandDark, fontWeight: "700" },
  fieldError: { color: colors.red, ...typeScale.caption },
  footer: {
    paddingHorizontal: spacing.lg,
    paddingTop: spacing.sm,
    borderTopWidth: 1,
    borderTopColor: colors.line,
    backgroundColor: colors.surface,
  },
  errorSummary: { borderWidth: 1, borderColor: colors.red, backgroundColor: colors.redSoft, borderRadius: radii.card, padding: spacing.md, gap: 4 },
  errorSummaryTitle: { color: colors.red, ...typeScale.label, fontWeight: "700" },
  errorSummaryItem: { color: colors.red, ...typeScale.secondary, minHeight: 28 },
});
