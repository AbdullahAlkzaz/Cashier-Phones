import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  BackHandler,
  KeyboardAvoidingView,
  Linking,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  View,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { buildWhatsAppUrl, formatEGP } from "@cashier/shared";
import { invalidateCache } from "../lib/memoryCache";
import { api, ApiError, type PaymentMethod, type SaleCreateResponse } from "../lib/api";
import { useAuth } from "../state/AuthProvider";
import { usePermissions } from "../state/PermissionsProvider";
import { Icon } from "../components/Icon";
import {
  AppBar,
  AppText,
  Button,
  Card,
  EmptyState,
  ErrorBanner,
  Field,
  LoadingState,
  SearchBar,
  colors,
} from "../components/ui";
import { radii, spacing, typeScale } from "../theme";
import { parseAmountInput, piastersToInput } from "./amountInput";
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
import { balanceNote, creditLimitNote } from "./customerInfo";
import { useFeedback } from "../ui/FeedbackProvider";

type CustomerRow = { id: number; name: string; phone: string | null; credit_limit: number | null; remaining?: number };

const MODES: ReadonlyArray<{ key: CheckoutMode; label: string; icon: string }> = [
  { key: "cash", label: "نقدي كامل", icon: "banknote" },
  { key: "partial", label: "دفع جزئي", icon: "coins" },
  { key: "full", label: "آجل بالكامل", icon: "clock" },
];

function methodIcon(type: string): string {
  if (type === "cash") return "banknote";
  if (type === "wallet") return "wallet";
  return "credit-card";
}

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

/** New sale, step 2 of 2: settlement type, customer, payment methods, confirm. The sale logic is unchanged. */
export function SaleCheckout({ cart, total, idempotencyKey, onCancel, onSuccess, onSavingChange }: SaleCheckoutProps) {
  const auth = useAuth();
  const { can } = usePermissions();
  const insets = useSafeAreaInsets();
  const { confirm: confirmDialog } = useFeedback();
  const canCredit = can("action.sale.credit");
  const canManageCustomers = can("action.customer.manage");
  const [methods, setMethods] = useState<PaymentMethod[]>([]);
  const [methodsLoading, setMethodsLoading] = useState(true);
  const [methodsError, setMethodsError] = useState<string | null>(null);
  const [mode, setMode] = useState<CheckoutMode>("cash");
  const [rows, setRows] = useState<PayRow[]>([makePayRow("")]);
  const [amountText, setAmountText] = useState<Record<string, string>>({});
  const [customer, setCustomer] = useState<SaleCustomer | null>(null);
  const [customerQuery, setCustomerQuery] = useState("");
  const [customers, setCustomers] = useState<CustomerRow[]>([]);
  const [customersLoading, setCustomersLoading] = useState(false);
  const [customerError, setCustomerError] = useState<string | null>(null);
  const [newCustomerOpen, setNewCustomerOpen] = useState(false);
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

  // Going back to the cart keeps the items, but anything typed here is lost.
  const dirty =
    mode !== "cash" ||
    customer !== null ||
    customerQuery.trim() !== "" ||
    newCustomerOpen ||
    newCustomerName.trim() !== "" ||
    newCustomerPhone.trim() !== "" ||
    rows.some((row) => row.amount !== null);

  const requestCancel = useCallback(async () => {
    if (saving) return;
    if (!dirty) {
      onCancel();
      return;
    }
    const ok = await confirmDialog({
      title: "ترك الدفع",
      message: "هترجع للسلة، وبيانات الدفع اللي كتبتها مش هتتحفظ.",
      confirmLabel: "رجوع",
      cancelLabel: "البقاء",
      tone: "danger",
    });
    if (ok) onCancel();
  }, [confirmDialog, dirty, onCancel, saving]);

  useEffect(() => {
    const subscription = BackHandler.addEventListener("hardwareBackPress", () => {
      requestCancel();
      return true;
    });
    return () => subscription.remove();
  }, [requestCancel]);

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

  const onAmountChange = (id: string, raw: string) => {
    const parsed = parseAmountInput(raw);
    setAmountText((prev) => ({ ...prev, [id]: parsed.text }));
    setRow(id, { amount: parsed.amount });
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
    if (next !== "cash" && !canCredit) return;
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
      invalidateCache("products");
      invalidateCache("phones");
      invalidateCache("sales");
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
      setNewCustomerOpen(false);
    } catch (e) {
      const view = await auth.handleError(e);
      setCustomerError(view.message);
    } finally {
      setCreatingCustomer(false);
    }
  };

  const openWhatsApp = (phone: string | null) => {
    const url = buildWhatsAppUrl(phone);
    if (url) void Linking.openURL(url);
  };

  const showCustomer = mode === "partial" || mode === "full";
  const paidLabel = mode === "full" ? 0 : evaluation.paid;
  const remainingLabel = mode === "full" ? total : evaluation.remaining;
  const owes = remainingLabel > 0;
  const balance = customer ? balanceNote(customer.remaining) : null;
  const limit = customer ? creditLimitNote(customer.credit_limit) : null;
  const customerLabel = mode === "cash" ? "عميل نقدي" : customer ? customer.name : "لم يُختر بعد";

  return (
    <View style={styles.root}>
      <AppBar title="إتمام البيع" onBack={requestCancel} />
      <KeyboardAvoidingView style={styles.flex} behavior={Platform.OS === "ios" ? "padding" : undefined}>
        <ScrollView
          style={styles.flex}
          contentContainerStyle={styles.scrollContent}
          keyboardShouldPersistTaps="handled"
          showsVerticalScrollIndicator={false}
        >
          <View style={styles.column}>
            <Card>
              <View style={styles.totalRow}>
                <AppText style={styles.finalLabel}>الإجمالي</AppText>
                <AppText style={styles.finalValue}>{formatEGP(total)}</AppText>
              </View>
              <View style={styles.divider} />
              <View style={styles.totalRow}>
                <AppText style={styles.totalLabel}>العميل</AppText>
                <AppText style={styles.totalValueSmall} numberOfLines={1}>{customerLabel}</AppText>
              </View>
              <View style={styles.totalRow}>
                <AppText style={styles.totalLabel}>المدفوع الآن</AppText>
                <AppText style={styles.totalValueSmall}>{formatEGP(paidLabel)}</AppText>
              </View>
              <View style={styles.totalRow}>
                <AppText style={[styles.totalLabel, owes ? styles.debtText : null]}>{owes ? "باقي عليه" : "المتبقي"}</AppText>
                <AppText style={[styles.totalValueSmall, owes ? styles.debtText : null]}>{formatEGP(Math.max(0, remainingLabel))}</AppText>
              </View>
            </Card>

            <Card>
              <AppText style={styles.sectionLabel}>نوع السداد</AppText>
              <View style={styles.modeRow}>
                {MODES.map((m) => {
                  const active = mode === m.key;
                  const locked = m.key !== "cash" && !canCredit;
                  return (
                    <Pressable
                      key={m.key}
                      style={[styles.modeBtn, active ? styles.modeBtnActive : null, locked ? styles.modeBtnLocked : null]}
                      onPress={() => selectMode(m.key)}
                      disabled={locked || saving}
                      accessibilityRole="button"
                      accessibilityLabel={m.label}
                      accessibilityState={{ selected: active, disabled: locked }}
                    >
                      <Icon name={m.icon} size={20} color={active ? colors.brandDark : colors.muted} />
                      <AppText style={[styles.modeText, active ? styles.modeTextActive : null]}>{m.label}</AppText>
                    </Pressable>
                  );
                })}
              </View>
              {!canCredit ? <AppText style={styles.hint}>الدفع الآجل يحتاج صلاحية من المالك.</AppText> : null}
            </Card>

            {showCustomer ? (
              <Card>
                <View style={styles.cardHead}>
                  <Icon name="user" size={18} color={colors.brandDark} />
                  <AppText style={styles.cardTitle}>العميل</AppText>
                  <AppText style={styles.required}>مطلوب</AppText>
                </View>
                {customer ? (
                  <>
                    <View style={styles.customerBox}>
                      <View style={styles.avatar}>
                        <Icon name="user" size={20} color={colors.brand} />
                      </View>
                      <View style={styles.customerBody}>
                        <AppText style={styles.customerName}>{customer.name}</AppText>
                        {customer.phone ? (
                          <Pressable
                            style={styles.phoneRow}
                            onPress={() => openWhatsApp(customer.phone)}
                            accessibilityRole="link"
                            accessibilityLabel={`فتح واتساب للرقم ${customer.phone}`}
                          >
                            <Icon name="message-circle" size={14} color={colors.green} />
                            <AppText style={styles.phoneLink}>{customer.phone}</AppText>
                          </Pressable>
                        ) : (
                          <AppText style={styles.customerMeta}>بدون رقم</AppText>
                        )}
                        {balance ? (
                          <AppText
                            style={[
                              styles.customerMeta,
                              balance.tone === "debt" ? styles.debtText : balance.tone === "credit" ? styles.creditText : null,
                            ]}
                          >
                            {balance.text}
                          </AppText>
                        ) : null}
                        {limit ? (
                          <AppText style={[styles.customerMeta, limit.blocked ? styles.debtText : null]}>{limit.text}</AppText>
                        ) : null}
                      </View>
                    </View>
                    <Button label="تغيير العميل" icon="user" onPress={() => setCustomer(null)} tone="quiet" />
                  </>
                ) : (
                  <>
                    <SearchBar value={customerQuery} onChangeText={setCustomerQuery} placeholder="اسم العميل أو رقم الهاتف" />
                    {fieldErrors.customer ? <AppText style={styles.fieldError}>{fieldErrors.customer}</AppText> : null}
                    {customersLoading ? <LoadingState label="جارٍ البحث..." /> : null}
                    {customerError ? <ErrorBanner message={customerError} /> : null}
                    {customerQuery.trim() && !customersLoading ? (
                      <View style={styles.customerList}>
                        {customers.map((c) => (
                          <Pressable
                            key={c.id}
                            style={styles.customerRow}
                            onPress={() => setCustomer(toSaleCustomer(c))}
                            accessibilityRole="button"
                            accessibilityLabel={c.name}
                          >
                            <View style={styles.avatar}>
                              <Icon name="user" size={18} color={colors.brand} />
                            </View>
                            <View style={styles.customerBody}>
                              <AppText style={styles.customerName}>{c.name}</AppText>
                              <AppText style={styles.customerMeta}>{c.phone ?? "بدون رقم"}</AppText>
                            </View>
                          </Pressable>
                        ))}
                        {customers.length === 0 ? <EmptyState message="لا يوجد عميل بهذا الاسم" /> : null}
                      </View>
                    ) : null}
                    {canManageCustomers ? (
                      newCustomerOpen ? (
                        <View style={styles.newCustomerBox}>
                          <AppText style={styles.sectionLabel}>عميل جديد</AppText>
                          <Field label="اسم العميل" value={newCustomerName} onChangeText={setNewCustomerName} />
                          <Field label="رقم الهاتف (اختياري)" value={newCustomerPhone} onChangeText={setNewCustomerPhone} keyboardType="phone-pad" />
                          <Button label="إضافة العميل" icon="user-plus" onPress={createCustomer} loading={creatingCustomer} tone="secondary" />
                        </View>
                      ) : (
                        <Button label="عميل جديد" icon="user-plus" onPress={() => setNewCustomerOpen(true)} tone="secondary" />
                      )
                    ) : null}
                  </>
                )}
              </Card>
            ) : null}

            {mode === "full" ? (
              <Card>
                <View style={styles.cardHead}>
                  <Icon name="clock" size={18} color={colors.amber} />
                  <AppText style={styles.cardTitle}>بيع آجل بالكامل</AppText>
                </View>
                <AppText style={styles.hint}>
                  {`سيُسجّل كامل المبلغ على ${customer?.name ?? "العميل"}، ويمكن استلامه لاحقًا من كشف حسابه.`}
                </AppText>
              </Card>
            ) : (
              <Card>
                <View style={styles.cardHead}>
                  <Icon name="wallet" size={18} color={colors.brandDark} />
                  <AppText style={styles.cardTitle}>طريقة الدفع</AppText>
                </View>
                {methodsLoading ? <LoadingState label="جارٍ تحميل وسائل الدفع..." /> : null}
                {methodsError ? <ErrorBanner message={methodsError} /> : null}
                {!methodsLoading && !methodsError && methods.length === 0 ? (
                  <EmptyState message="لا توجد وسيلة دفع متاحة" />
                ) : null}
                {rows.map((row, idx) => (
                  <View key={row.id} style={[styles.payRow, idx > 0 ? styles.payRowSplit : null]}>
                    <View style={styles.payRowHead}>
                      <AppText style={styles.sectionLabel}>{`وسيلة ${idx + 1}`}</AppText>
                      {rows.length > 1 ? (
                        <Pressable
                          style={styles.removeBtn}
                          onPress={() => removeRow(row.id)}
                          accessibilityRole="button"
                          accessibilityLabel="حذف وسيلة الدفع"
                          hitSlop={8}
                        >
                          <Icon name="trash-2" size={18} color={colors.red} />
                        </Pressable>
                      ) : null}
                    </View>
                    <View style={styles.methodList}>
                      {methods.map((m) => {
                        const active = row.account === m.code;
                        return (
                          <Pressable
                            key={m.code}
                            style={[styles.methodChip, active ? styles.methodChipActive : null]}
                            onPress={() => setRow(row.id, { account: m.code })}
                            accessibilityRole="button"
                            accessibilityState={{ selected: active }}
                          >
                            <Icon name={methodIcon(m.type)} size={16} color={active ? colors.brandDark : colors.muted} />
                            <AppText style={[styles.methodChipText, active ? styles.methodChipTextActive : null]}>
                              {m.identifier ? `${m.name} — ${m.identifier}` : m.name}
                            </AppText>
                          </Pressable>
                        );
                      })}
                    </View>
                    <Field
                      label="المبلغ (ج.م)"
                      value={amountText[row.id] ?? (row.amount === null ? "" : piastersToInput(row.amount))}
                      onChangeText={(v) => onAmountChange(row.id, v)}
                      keyboardType="decimal-pad"
                      placeholder={mode === "cash" && rows.length === 1 ? formatEGP(total).replace(" ج.م", "") : "0"}
                    />
                  </View>
                ))}
                <Button
                  label="إضافة وسيلة دفع"
                  icon="plus"
                  onPress={addRow}
                  tone="secondary"
                  disabled={methods.every((m) => rows.some((r) => r.account === m.code))}
                />
                {mode === "partial" ? (
                  <AppText style={styles.hint}>المدفوع يجب أن يكون أقل من الإجمالي، والباقي يُسجل على العميل.</AppText>
                ) : null}
              </Card>
            )}

            {submitError ? <ErrorBanner message={submitError} /> : null}
            {saveMessage ? <Card><AppText style={styles.saveMsg}>{saveMessage}</AppText></Card> : null}
          </View>
        </ScrollView>

        <View style={[styles.footer, { paddingBottom: insets.bottom + spacing.sm }]}>
          <View style={styles.column}>
            <View style={styles.footerRow}>
              <AppText style={styles.footerLabel}>{owes ? "باقي عليه" : "المتبقي"}</AppText>
              <AppText style={[styles.footerValue, owes ? styles.debtText : null]}>{formatEGP(Math.max(0, remainingLabel))}</AppText>
            </View>
            <Button
              label={saving ? "جارٍ الحفظ..." : "تأكيد البيع"}
              icon="circle-check"
              tone="confirm"
              onPress={submit}
              loading={saving}
              disabled={saving || methodsLoading || (!methodsError && methods.length === 0)}
              disabledReason={saving ? "انتظر حتى اكتمال حفظ الفاتورة" : undefined}
            />
          </View>
        </View>
      </KeyboardAvoidingView>
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: "transparent" },
  flex: { flex: 1 },
  scrollContent: { padding: spacing.lg, paddingBottom: spacing.xxl },
  column: { width: "100%", maxWidth: 720, alignSelf: "center", gap: spacing.md },
  totalRow: { flexDirection: "row", justifyContent: "space-between", alignItems: "center", gap: spacing.md },
  totalLabel: { color: colors.muted, ...typeScale.body, fontWeight: "600" },
  totalValueSmall: { color: colors.navy, ...typeScale.body, fontWeight: "800", flexShrink: 1 },
  finalLabel: { color: colors.navy, ...typeScale.section },
  finalValue: { color: colors.brandDark, ...typeScale.header },
  divider: { height: 1, backgroundColor: colors.lineSoft },
  debtText: { color: colors.red },
  creditText: { color: colors.green },
  sectionLabel: { color: colors.navy, ...typeScale.body, fontWeight: "700" },
  modeRow: { flexDirection: "row", gap: spacing.sm },
  modeBtn: {
    flex: 1,
    minHeight: 72,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: colors.line,
    alignItems: "center",
    justifyContent: "center",
    gap: spacing.xs,
    paddingHorizontal: spacing.sm,
    backgroundColor: colors.white,
  },
  modeBtnActive: { backgroundColor: colors.brandSoft, borderColor: colors.brand },
  modeBtnLocked: { opacity: 0.45 },
  modeText: { color: colors.muted, ...typeScale.label, fontWeight: "700", textAlign: "center" },
  modeTextActive: { color: colors.brandDark },
  hint: { color: colors.muted, ...typeScale.secondary },
  cardHead: { flexDirection: "row", alignItems: "center", gap: spacing.sm },
  cardTitle: { flex: 1, color: colors.navy, ...typeScale.section },
  required: { color: colors.red, ...typeScale.caption },
  fieldError: { color: colors.red, ...typeScale.caption },
  customerBox: { flexDirection: "row", alignItems: "center", gap: spacing.md },
  avatar: {
    width: 40,
    height: 40,
    borderRadius: 12,
    backgroundColor: colors.brandSoft,
    alignItems: "center",
    justifyContent: "center",
  },
  customerBody: { flex: 1, gap: 2 },
  customerName: { color: colors.navy, ...typeScale.label },
  customerMeta: { color: colors.muted, ...typeScale.secondary },
  phoneRow: { flexDirection: "row", alignItems: "center", gap: spacing.xs },
  phoneLink: { color: colors.green, ...typeScale.secondary, textDecorationLine: "underline" },
  customerList: { gap: spacing.sm },
  customerRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: spacing.md,
    borderWidth: 1,
    borderColor: colors.lineSoft,
    borderRadius: 12,
    backgroundColor: colors.white,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
    minHeight: 56,
  },
  newCustomerBox: { gap: spacing.sm, borderTopWidth: 1, borderTopColor: colors.lineSoft, paddingTop: spacing.md },
  payRow: { gap: spacing.sm },
  payRowSplit: { borderTopWidth: 1, borderTopColor: colors.lineSoft, paddingTop: spacing.md },
  payRowHead: { flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
  removeBtn: {
    width: 36,
    height: 36,
    borderRadius: 12,
    backgroundColor: colors.redSoft,
    alignItems: "center",
    justifyContent: "center",
  },
  methodList: { flexDirection: "row", flexWrap: "wrap", gap: spacing.sm },
  methodChip: {
    minHeight: 44,
    flexDirection: "row",
    alignItems: "center",
    gap: spacing.sm,
    paddingHorizontal: spacing.md,
    borderRadius: radii.pill,
    borderWidth: 1,
    borderColor: colors.line,
    backgroundColor: colors.white,
  },
  methodChipActive: { backgroundColor: colors.brandSoft, borderColor: colors.brand },
  methodChipText: { color: colors.text, ...typeScale.label },
  methodChipTextActive: { color: colors.brandDark },
  saveMsg: { color: colors.brandDark, ...typeScale.body, fontWeight: "700", textAlign: "center" },
  footer: {
    paddingHorizontal: spacing.lg,
    paddingTop: spacing.sm,
    borderTopWidth: 1,
    borderTopColor: colors.line,
    backgroundColor: colors.surface,
  },
  footerRow: { flexDirection: "row", justifyContent: "space-between", alignItems: "center" },
  footerLabel: { color: colors.text, ...typeScale.body, fontWeight: "700" },
  footerValue: { color: colors.navy, ...typeScale.title },
});
