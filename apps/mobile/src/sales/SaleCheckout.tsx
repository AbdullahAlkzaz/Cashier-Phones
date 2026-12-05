import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { KeyboardAvoidingView, Linking, Platform, Pressable, ScrollView, StyleSheet, View } from "react-native";
import { buildWhatsAppUrl, formatEGP } from "@cashier/shared";
import { api, ApiError, type PaymentMethod, type SaleCreateResponse } from "../lib/api";
import { useAuth } from "../state/AuthProvider";
import {
  AppText,
  Button,
  Card,
  EmptyState,
  ErrorBanner,
  Field,
  LoadingState,
  ScreenHeader,
  Subtitle,
  Title,
  colors,
} from "../components/ui";
import { radii, spacing, typeScale } from "../theme";
import type { CartState } from "./cart";
import {
  buildSaleBody,
  createSaleWithRetry,
  evaluateCheckout,
  shouldRetrySaleSave,
  todayDate,
  type CheckoutMode,
  type PayRow,
  type SaleCustomer,
} from "./checkout";

type CustomerRow = { id: number; name: string; phone: string | null; credit_limit: number | null; remaining?: number };

function makePayRow(account = ""): PayRow {
  return { id: `${Date.now()}-${Math.random()}`, account, amount: null };
}

function toSaleCustomer(c: CustomerRow): SaleCustomer {
  return { id: c.id, name: c.name, phone: c.phone, credit_limit: c.credit_limit, remaining: c.remaining };
}

export interface SaleCheckoutProps {
  cart: CartState;
  total: number;
  idempotencyKey: string;
  onCancel: () => void;
  onSuccess: (result: SaleCreateResponse) => void;
  onSavingChange?: (saving: boolean) => void;
}

export function SaleCheckout({ cart, total, idempotencyKey, onCancel, onSuccess, onSavingChange }: SaleCheckoutProps) {
  const auth = useAuth();
  const [methods, setMethods] = useState<PaymentMethod[]>([]);
  const [methodsLoading, setMethodsLoading] = useState(true);
  const [methodsError, setMethodsError] = useState<string | null>(null);
  const [mode, setMode] = useState<CheckoutMode>("cash");
  const [rows, setRows] = useState<PayRow[]>([makePayRow("")]);
  const [customer, setCustomer] = useState<SaleCustomer | null>(null);
  const [customerQuery, setCustomerQuery] = useState("");
  const [customers, setCustomers] = useState<CustomerRow[]>([]);
  const [customersLoading, setCustomersLoading] = useState(false);
  const [customerError, setCustomerError] = useState<string | null>(null);
  const [newCustomerName, setNewCustomerName] = useState("");
  const [newCustomerPhone, setNewCustomerPhone] = useState("");
  const [creatingCustomer, setCreatingCustomer] = useState(false);
  const [saving, setSaving] = useState(false);
  const [saveMessage, setSaveMessage] = useState<string | null>(null);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const inFlight = useRef(false);

  useEffect(() => {
    onSavingChange?.(saving);
  }, [saving, onSavingChange]);

  useEffect(() => {
    let alive = true;
    setMethodsLoading(true);
    setMethodsError(null);
    api
      .listPaymentMethods("shop")
      .then((list) => {
        if (!alive) return;
        setMethods(list);
        setRows((prev) => {
          const first = prev[0];
          const firstMethod = list[0];
          if (prev.length === 1 && first && !first.account && firstMethod) {
            return [{ ...first, account: firstMethod.code }];
          }
          return prev;
        });
      })
      .catch(async (e) => {
        const view = await auth.handleError(e);
        if (alive) setMethodsError(view.message);
      })
      .finally(() => {
        if (alive) setMethodsLoading(false);
      });
    return () => {
      alive = false;
    };
  }, [auth]);

  useEffect(() => {
    const q = customerQuery.trim();
    if (!q) {
      setCustomers([]);
      return;
    }
    let alive = true;
    setCustomersLoading(true);
    const t = setTimeout(() => {
      api
        .listCustomers({ search: q, page: 1, page_size: 20, status: "active" })
        .then((res) => {
          if (alive) setCustomers(res.items);
        })
        .catch(async (e) => {
          const view = await auth.handleError(e);
          if (alive) setCustomerError(view.message);
        })
        .finally(() => {
          if (alive) setCustomersLoading(false);
        });
    }, 250);
    return () => {
      alive = false;
      clearTimeout(t);
    };
  }, [customerQuery, auth]);

  useEffect(() => {
    if (mode === "cash") {
      setCustomer(null);
    }
  }, [mode]);

  const evaluation = useMemo(
    () => evaluateCheckout({ total, mode, rows, customer }),
    [total, mode, rows, customer],
  );

  const setRow = (id: string, patch: Partial<PayRow>) => {
    setRows((prev) => prev.map((r) => (r.id === id ? { ...r, ...patch } : r)));
  };

  const removeRow = (id: string) => {
    setRows((prev) => {
      const next = prev.filter((r) => r.id !== id);
      return next.length ? next : [makePayRow(methods[0]?.code ?? "")];
    });
  };

  const addRow = () => {
    const used = new Set(rows.map((r) => r.account));
    const free = methods.find((m) => !used.has(m.code));
    if (!free) return;
    if (rows.length === 1 && mode === "cash") {
      const current = rows[0];
      if (!current) return;
      const currentAmount = current.amount ?? total;
      setRows([
        { ...current, amount: currentAmount },
        makePayRow(free.code),
      ]);
      return;
    }
    setRows((prev) => [...prev, makePayRow(free.code)]);
  };

  const selectMode = (next: CheckoutMode) => {
    setFieldErrors({});
    setSubmitError(null);
    setMode(next);
    if (next === "full") {
      setRows([]);
    } else if (next === "cash") {
      setRows([makePayRow(methods[0]?.code ?? "")]);
      setCustomer(null);
    } else {
      setRows([makePayRow(methods[0]?.code ?? "")]);
    }
  };

  const submit = useCallback(async () => {
    if (inFlight.current) return;
    setSubmitError(null);
    setFieldErrors({});

    const ev = evaluateCheckout({ total, mode, rows, customer });
    if (!ev.valid) {
      if (!customer && (mode === "full" || mode === "partial")) {
        setFieldErrors({ customer: ev.error ?? "اختر العميل" });
      }
      setSubmitError(ev.error);
      return;
    }

    let body;
    try {
      body = buildSaleBody({
        idempotencyKey,
        items: cart.items,
        mode,
        customer,
        rows,
        invoiceDate: todayDate(),
      });
    } catch (e) {
      setSubmitError(e instanceof Error ? e.message : "بيانات البيع غير صحيحة");
      return;
    }

    inFlight.current = true;
    setSaving(true);
    setSaveMessage("جاري حفظ الفاتورة...");
    try {
      const result = await createSaleWithRetry({
        create: () => api.createSale(body),
        idempotencyKey,
        maxAttempts: 4,
        onRetry: () => setSaveMessage("جاري التأكد من حفظ الفاتورة"),
      });
      onSuccess(result);
    } catch (e) {
      if (e instanceof ApiError) {
        if (shouldRetrySaleSave(e)) {
          setSubmitError("تعذر التأكد من حفظ الفاتورة. تحقق من الاتصال ثم أعد المحاولة بنفس البيانات.");
        } else {
          setSubmitError(e.messageAr);
          const details = e.details as Record<string, unknown> | undefined;
          if (details && typeof details === "object") {
            const next: Record<string, string> = {};
            for (const [k, v] of Object.entries(details)) {
              if (typeof v === "string") next[k] = v;
            }
            setFieldErrors(next);
          }
        }
      } else {
        setSubmitError("تعذر حفظ الفاتورة");
      }
    } finally {
      inFlight.current = false;
      setSaving(false);
      setSaveMessage(null);
    }
  }, [cart.items, customer, idempotencyKey, mode, onSuccess, rows, total]);

  const createCustomer = async () => {
    const name = newCustomerName.trim();
    if (!name) {
      setCustomerError("اسم العميل مطلوب");
      return;
    }
    setCreatingCustomer(true);
    setCustomerError(null);
    try {
      const created = await api.createCustomer({
        name,
        phone: newCustomerPhone.trim() || undefined,
      });
      const row = {
        id: created.id,
        name: created.name,
        phone: created.phone ?? null,
        credit_limit: created.credit_limit ?? null,
        remaining: created.remaining,
      };
      setCustomer(toSaleCustomer(row));
      setCustomerQuery(created.name);
      setNewCustomerName("");
      setNewCustomerPhone("");
    } catch (e) {
      const view = await auth.handleError(e);
      setCustomerError(view.message);
    } finally {
      setCreatingCustomer(false);
    }
  };

  const showCustomer = mode === "partial" || mode === "full";
  const paidLabel = mode === "full" ? 0 : evaluation.paid;
  const remainingLabel = mode === "full" ? total : evaluation.remaining;

  return (
    <KeyboardAvoidingView style={styles.root} behavior={Platform.OS === "ios" ? "padding" : undefined}>
      <ScrollView
        style={styles.scroll}
        contentContainerStyle={styles.scrollContent}
        keyboardShouldPersistTaps="handled"
        showsVerticalScrollIndicator={false}
      >
        <ScreenHeader icon="✓" title="إتمام البيع" subtitle="راجع المبلغ وحدد طريقة الدفع" />
        <Card>
          <View style={styles.totalRow}>
            <AppText style={styles.totalLabel}>الإجمالي</AppText>
            <AppText style={styles.totalValue}>{formatEGP(total)}</AppText>
          </View>
          <View style={styles.totalRow}>
            <AppText style={styles.totalLabel}>المدفوع الآن</AppText>
            <AppText style={styles.totalValue}>{formatEGP(paidLabel)}</AppText>
          </View>
          <View style={styles.totalRow}>
            <AppText style={[styles.totalLabel, remainingLabel > 0 ? styles.debtText : null]}>
              {remainingLabel > 0 ? "باقي عليه" : "المتبقي"}
            </AppText>
            <AppText style={[styles.totalValue, remainingLabel > 0 ? styles.debtText : null]}>
              {formatEGP(Math.max(0, remainingLabel))}
            </AppText>
          </View>
        </Card>

        <Card>
          <Title>طريقة السداد</Title>
          <View style={styles.modeRow}>
            {([
              ["cash", "نقدي كامل"],
              ["partial", "دفع جزئي"],
              ["full", "آجل بالكامل"],
            ] as const).map(([key, label]) => (
              <Pressable
                key={key}
                style={[styles.modeBtn, mode === key ? styles.modeBtnActive : null]}
                onPress={() => selectMode(key)}
                accessibilityRole="button"
              >
                <AppText style={[styles.modeText, mode === key ? styles.modeTextActive : null]}>{label}</AppText>
              </Pressable>
            ))}
          </View>
        </Card>

        {showCustomer ? (
          <Card>
            <Title>العميل</Title>
            <Subtitle>مطلوب عند وجود باقي على العميل.</Subtitle>
            {customer ? (
              <View style={styles.selectedCustomer}>
                <AppText style={styles.customerName}>{customer.name}</AppText>
                {customer.phone ? (
                  <Pressable
                    onPress={() => {
                      const url = buildWhatsAppUrl(customer.phone);
                      if (url) void Linking.openURL(url);
                    }}
                    accessibilityRole="link"
                    accessibilityLabel={`فتح واتساب للرقم ${customer.phone}`}
                  >
                    <AppText style={[styles.customerMeta, styles.phoneLink]}>{customer.phone} · واتساب</AppText>
                  </Pressable>
                ) : (
                  <AppText style={styles.customerMeta}>بدون رقم</AppText>
                )}
                {typeof customer.remaining === "number" ? (
                  <AppText style={[styles.customerMeta, customer.remaining > 0 ? styles.debtText : styles.creditText]}>
                    {customer.remaining > 0 ? `عليه ${formatEGP(customer.remaining)}` : customer.remaining < 0 ? `له ${formatEGP(Math.abs(customer.remaining))}` : "لا يوجد رصيد"}
                  </AppText>
                ) : null}
                <Button label="تغيير العميل" onPress={() => setCustomer(null)} tone="quiet" />
              </View>
            ) : (
              <>
                <Field label="بحث عن عميل" value={customerQuery} onChangeText={setCustomerQuery} placeholder="اسم العميل أو رقم الهاتف" error={fieldErrors.customer ?? null} />
                {customersLoading ? <LoadingState label="جارٍ البحث..." /> : null}
                {customerError ? <ErrorBanner message={customerError} /> : null}
                {customerQuery.trim() && !customersLoading ? (
                  <View style={styles.customerList}>
                    {customers.map((c) => (
                      <Pressable key={c.id} style={styles.customerRow} onPress={() => setCustomer(toSaleCustomer(c))} accessibilityRole="button">
                        <AppText style={styles.customerName}>{c.name}</AppText>
                        {c.phone ? (
                          <Pressable
                            onPress={(e) => {
                              e.stopPropagation?.();
                              const url = buildWhatsAppUrl(c.phone);
                              if (url) void Linking.openURL(url);
                            }}
                            accessibilityRole="link"
                            accessibilityLabel={`فتح واتساب للرقم ${c.phone}`}
                          >
                            <AppText style={[styles.customerMeta, styles.phoneLink]}>{c.phone}</AppText>
                          </Pressable>
                        ) : null}
                      </Pressable>
                    ))}
                    {customers.length === 0 ? <EmptyState message="لا يوجد عميل بهذا الاسم" /> : null}
                  </View>
                ) : null}
                <View style={styles.newCustomerBox}>
                  <AppText style={styles.sectionLabel}>عميل جديد</AppText>
                  <Field label="اسم العميل" value={newCustomerName} onChangeText={setNewCustomerName} />
                  <Field label="رقم الهاتف (اختياري)" value={newCustomerPhone} onChangeText={setNewCustomerPhone} keyboardType="phone-pad" />
                  {buildWhatsAppUrl(newCustomerPhone) ? (
                    <Pressable
                      onPress={() => {
                        const url = buildWhatsAppUrl(newCustomerPhone);
                        if (url) void Linking.openURL(url);
                      }}
                      accessibilityRole="link"
                      accessibilityLabel="فتح واتساب لهذا الرقم"
                    >
                      <AppText style={styles.phoneLink}>فتح واتساب لهذا الرقم</AppText>
                    </Pressable>
                  ) : null}
                  <Button label="إضافة العميل" onPress={createCustomer} loading={creatingCustomer} tone="secondary" />
                </View>
              </>
            )}
          </Card>
        ) : null}

        {mode !== "full" ? (
          <Card>
            <Title>الدفع</Title>
            {methodsLoading ? <LoadingState label="جارٍ تحميل وسائل الدفع..." /> : null}
            {methodsError ? <ErrorBanner message={methodsError} /> : null}
            {!methodsLoading && !methodsError && methods.length === 0 ? (
              <EmptyState message="لا توجد وسيلة دفع متاحة" />
            ) : null}
            {rows.map((row, idx) => (
              <View key={row.id} style={styles.payRow}>
                <AppText style={styles.sectionLabel}>وسيلة {idx + 1}</AppText>
                <View style={styles.methodList}>
                  {methods.map((m) => {
                    const active = row.account === m.code;
                    return (
                      <Pressable
                        key={m.code}
                        style={[styles.methodChip, active ? styles.methodChipActive : null]}
                        onPress={() => setRow(row.id, { account: m.code })}
                        accessibilityRole="button"
                      >
                        <AppText style={[styles.methodChipText, active ? styles.methodChipTextActive : null]}>
                          {m.identifier ? `${m.name} — ${m.identifier}` : m.name}
                        </AppText>
                      </Pressable>
                    );
                  })}
                </View>
                <Field
                  label="المبلغ (ج.م)"
                  value={row.amount === null ? "" : String(row.amount / 100)}
                  onChangeText={(v) => {
                    const clean = v.replace(/[^\d.]/g, "");
                    if (!clean) { setRow(row.id, { amount: null }); return; }
                    const n = Number(clean);
                    if (!Number.isFinite(n)) return;
                    setRow(row.id, { amount: Math.round(n * 100) });
                  }}
                  keyboardType="decimal-pad"
                  placeholder={mode === "cash" && rows.length === 1 ? formatEGP(total).replace(" ج.م", "") : "0"}
                />
                {rows.length > 1 ? (
                  <Button label="حذف الوسيلة" onPress={() => removeRow(row.id)} tone="quiet" />
                ) : null}
              </View>
            ))}
            <Button label="إضافة وسيلة دفع" onPress={addRow} tone="secondary" disabled={methods.every((m) => rows.some((r) => r.account === m.code))} />
            {mode === "partial" ? (
              <AppText style={styles.hint}>المدفوع يجب أن يكون أقل من الإجمالي، والباقي يُسجل على العميل.</AppText>
            ) : null}
          </Card>
        ) : null}

        {submitError ? <ErrorBanner message={submitError} /> : null}
        {saveMessage ? <Card><AppText style={styles.saveMsg}>{saveMessage}</AppText></Card> : null}
      </ScrollView>

      <View style={styles.stickyFooter}>
        <View style={styles.footerRow}>
          <AppText style={styles.footerLabel}>المتبقي</AppText>
          <AppText style={[styles.footerValue, remainingLabel > 0 ? styles.debtText : null]}>{formatEGP(Math.max(0, remainingLabel))}</AppText>
        </View>
        <Button
          label={saving ? "جارٍ الحفظ..." : "تأكيد البيع"}
          onPress={submit}
          loading={saving}
          disabled={saving || methodsLoading || (!methodsError && methods.length === 0)}
          disabledReason={saving ? "انتظر حتى اكتمال حفظ الفاتورة" : undefined}
        />
        <Button label="رجوع للسلة" onPress={onCancel} tone="secondary" disabled={saving} disabledReason={saving ? "انتظر حتى اكتمال حفظ الفاتورة" : undefined} />
      </View>
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1 },
  scroll: { flex: 1 },
  scrollContent: { gap: spacing.sm, paddingBottom: spacing.md },
  totalRow: { flexDirection: "row", justifyContent: "space-between", alignItems: "center" },
  totalLabel: { color: colors.text, fontSize: 14, fontWeight: "600" },
  totalValue: { color: colors.navy, fontSize: 16, fontWeight: "800" },
  debtText: { color: colors.red },
  creditText: { color: colors.green },
  modeRow: { flexDirection: "row", gap: spacing.sm, flexWrap: "wrap" },
  modeBtn: {
    flex: 1,
    minHeight: 44,
    borderRadius: radii.pill,
    borderWidth: 1,
    borderColor: colors.line,
    alignItems: "center",
    justifyContent: "center",
    paddingHorizontal: spacing.md,
    backgroundColor: colors.white,
  },
  modeBtnActive: { backgroundColor: colors.brandSoft, borderColor: colors.brand },
  modeText: { color: colors.text, fontSize: 12, fontWeight: "700" },
  modeTextActive: { color: colors.brandDark },
  selectedCustomer: { gap: spacing.xs },
  customerList: { gap: spacing.sm },
  customerRow: {
    borderWidth: 1,
    borderColor: colors.line,
    borderRadius: radii.input,
    padding: spacing.md,
    minHeight: 44,
    justifyContent: "center",
  },
  customerName: { color: colors.navy, fontSize: 14, fontWeight: "700", textAlign: "right" },
  customerMeta: { color: colors.muted, fontSize: 12, textAlign: "right" },
  phoneLink: { color: colors.green, textDecorationLine: "underline" },
  newCustomerBox: { gap: spacing.sm, borderTopWidth: 1, borderTopColor: colors.line, paddingTop: spacing.md },
  sectionLabel: { color: colors.navy, ...typeScale.label, textAlign: "right" },
  payRow: { gap: spacing.sm, borderTopWidth: 1, borderTopColor: colors.line, paddingTop: spacing.md },
  methodList: { flexDirection: "row", flexWrap: "wrap", gap: spacing.sm },
  methodChip: {
    minHeight: 40,
    paddingHorizontal: spacing.md,
    borderRadius: radii.pill,
    borderWidth: 1,
    borderColor: colors.line,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: colors.white,
  },
  methodChipActive: { backgroundColor: colors.brandSoft, borderColor: colors.brand },
  methodChipText: { color: colors.text, fontSize: 12, fontWeight: "600" },
  methodChipTextActive: { color: colors.brandDark },
  hint: { color: colors.muted, fontSize: 12, textAlign: "right" },
  saveMsg: { color: colors.brandDark, fontSize: 14, fontWeight: "700", textAlign: "center" },
  stickyFooter: {
    borderTopWidth: 1,
    borderTopColor: colors.line,
    paddingTop: spacing.sm,
    gap: spacing.sm,
    backgroundColor: colors.surface,
  },
  footerRow: { flexDirection: "row", justifyContent: "space-between", alignItems: "center" },
  footerLabel: { color: colors.text, fontSize: 14, fontWeight: "700" },
  footerValue: { color: colors.navy, fontSize: 18, fontWeight: "800" },
});
