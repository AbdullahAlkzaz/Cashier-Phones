import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { BackHandler, KeyboardAvoidingView, Platform, Pressable, ScrollView, StyleSheet, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { computeInvoiceTotals, formatEGP } from "@cashier/shared";
import { Icon } from "../components/Icon";
import { AppBar, AppText, Button, Card, ErrorBanner, Field, LoadingState, StatusChip } from "../components/ui";
import { useHideTabBar } from "../navigation/TabBarVisibility";
import { useFeedback } from "../ui/FeedbackProvider";
import { api, type PaymentMethod, type PurchaseDetail, type PurchaseOrderRow } from "../lib/api";
import { FORBIDDEN_SCREEN_MESSAGE } from "../lib/errors";
import { useAuth } from "../state/AuthProvider";
import { usePermissions } from "../state/PermissionsProvider";
import { parseAmountInput, piastersToInput } from "../sales/amountInput";
import { colors, contentBottomPadding, layout, radii, spacing, typeScale } from "../theme";
import { buildPurchasePayments, parsePiastersInput, type PayRow } from "./purchaseForm";
import {
  buildPhoneConvertBody,
  buildProductConvertBody,
  buildReceiveRequestId,
  computeReceiveTotals,
  markProductLineNotArrived,
  restoreProductLineArrived,
  splitProductLinesByRemaining,
  validatePhoneReceiveUnits,
  validateProductReceiveLines,
  type ReceivePhoneUnit,
  type ReceiveProductLine,
} from "./purchaseOrdersLogic";
import { DeviceModelPicker } from "../components/DeviceModelPicker";
import { toLatinDigits } from "../repairs/logic";
import { PurchasePaymentStep } from "./PurchasePaymentStep";

function makePayRow(account = ""): PayRow {
  return { id: `p_${Date.now()}_${Math.random().toString(16).slice(2)}`, account, amount: null };
}
function localId() { return `l_${Date.now()}_${Math.random().toString(16).slice(2)}`; }

type Props = { orderId: number; onCancel: () => void; onDone: (invoiceId: number) => void };

export function PurchaseOrderReceiveScreen({ orderId, onCancel, onDone }: Props) {
  useHideTabBar(true);
  const insets = useSafeAreaInsets();
  const { handleError } = useAuth();
  const { can } = usePermissions();
  const feedback = useFeedback();
  const canManage = can("action.purchase_order.manage");

  const [step, setStep] = useState<"items" | "checkout">("items");
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [order, setOrder] = useState<PurchaseOrderRow | null>(null);
  const [productLines, setProductLines] = useState<ReceiveProductLine[]>([]);
  const [phoneUnits, setPhoneUnits] = useState<ReceivePhoneUnit[]>([]);
  const [notes, setNotes] = useState("");
  const [closeWithReceived, setCloseWithReceived] = useState(false);
  const [invoiceDate, setInvoiceDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [paidNow, setPaidNow] = useState("");
  const [payRows, setPayRows] = useState<PayRow[]>([makePayRow("")]);
  const [amountText, setAmountText] = useState<Record<string, string>>({});
  const [methods, setMethods] = useState<PaymentMethod[]>([]);
  const [methodsError, setMethodsError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const requestIdRef = useRef(buildReceiveRequestId());

  const [showExtraProd, setShowExtraProd] = useState(false);
  const [extraProdQuery, setExtraProdQuery] = useState("");
  const [extraProdResults, setExtraProdResults] = useState<Array<{ id: number; name: string }>>([]);
  const [showExtraPhone, setShowExtraPhone] = useState(false);
  const [extraModelId, setExtraModelId] = useState<number | null>(null);
  const [extraModelLabel, setExtraModelLabel] = useState("");

  const requestClose = useCallback(async () => {
    if (saving) return;
    if (step === "checkout") { setStep("items"); return; }
    const ok = await feedback.confirm({ title: "ترك الاستلام", message: "هل تريد الخروج من شاشة الاستلام؟ البيانات المدخلة ستُفقد.", confirmLabel: "خروج", cancelLabel: "البقاء", tone: "danger" });
    if (ok) onCancel();
  }, [feedback, onCancel, saving, step]);

  useEffect(() => {
    const sub = BackHandler.addEventListener("hardwareBackPress", () => { void requestClose(); return true; });
    return () => sub.remove();
  }, [requestClose]);

  const load = useCallback(async () => {
    setLoading(true); setLoadError(null);
    try {
      const o = await api.getPurchaseOrder(orderId);
      setOrder(o);
      const items = o.items ?? [];
      if (o.kind === "products") {
        setProductLines(items.map((it) => ({
          order_item_id: it.id, product_id: Number(it.product_id), name: it.product_name ?? "صنف",
          qty_ordered: Number(it.qty_ordered), qty_received_before: Number(it.qty_received), qty_remaining: Number(it.qty_remaining),
          qty_now: Number(it.qty_remaining), unit_cost: null, notArrived: false, isExtra: false,
        })));
        setPhoneUnits([]);
      } else {
        const units: ReceivePhoneUnit[] = [];
        for (const it of items) {
          for (let i = 0; i < Number(it.qty_remaining); i++) {
            units.push({
              localId: localId(), order_item_id: it.id, device_model_id: it.device_model_id ?? null,
              description: [it.device_brand_name, it.device_model_name].filter(Boolean).join(" ") || it.description || "هاتف",
              notArrived: false, isExtra: false, unit_cost: null,
              phone: { brand: it.device_brand_name ?? "", model: it.device_model_name ?? "", storage: "", color: "", imei: "", imei2: "", serial: "", condition: "new", condition_notes: "", sale_price: 0, min_sale_price: 0 },
            });
          }
        }
        setPhoneUnits(units);
        setProductLines([]);
      }
    } catch (e) {
      const view = await handleError(e);
      if (view.message) setLoadError(view.message);
    } finally { setLoading(false); }
  }, [handleError, orderId]);

  useEffect(() => { void load(); }, [load]);
  useEffect(() => {
    void (async () => {
      try { const res = await api.listPaymentMethods("shop"); setMethods(Array.isArray(res) ? res : []); setMethodsError(null); }
      catch (e) { setMethods([]); setMethodsError("تعذر تحميل طرق الدفع"); const view = await handleError(e); if (view.action === "pairing" || view.action === "reenterKey" || view.action === "clearSession") return; }
    })();
  }, [handleError]);

  useEffect(() => {
    if (!showExtraProd) return;
    const q = toLatinDigits(extraProdQuery.trim());
    if (!q) { setExtraProdResults([]); return; }
    let alive = true;
    const t = setTimeout(() => { void (async () => { try { const res = await api.listProducts({ search: q, page: 1, page_size: 8, active: "1" }); if (alive) setExtraProdResults((res.items ?? []).map((p) => ({ id: p.id, name: p.name }))); } catch { if (alive) setExtraProdResults([]); } })(); }, 250);
    return () => { alive = false; clearTimeout(t); };
  }, [extraProdQuery, showExtraProd]);

  const totalPiasters = useMemo(() => {
    if (order?.kind === "products") return computeReceiveTotals(productLines.map((l) => ({ qty: l.notArrived ? 0 : l.qty_now, unit_cost: l.unit_cost, notArrived: l.notArrived }))).total;
    return computeReceiveTotals(phoneUnits.map((u) => ({ qty: u.notArrived ? 0 : 1, unit_cost: u.unit_cost, notArrived: u.notArrived }))).total;
  }, [order?.kind, phoneUnits, productLines]);
  const totals = useMemo(() => computeInvoiceTotals([totalPiasters], 0, { enabled: false, rateBp: 0 }), [totalPiasters]);
  const subtotalLabel = formatEGP(totals.subtotal);
  const totalLabel = formatEGP(totals.total);
  const paidNowPiasters = paidNow.trim() === "" ? totals.total : (parseAmountInput(paidNow).amount ?? 0);
  const remainingDebt = Math.max(0, totals.total - paidNowPiasters);

  function onPayAmountInput(rowId: string, text: string) {
    setAmountText((m) => ({ ...m, [rowId]: text }));
    const p = parseAmountInput(text).amount;
    setPayRows((prev) => prev.map((r) => (r.id === rowId ? { ...r, amount: p } : r)));
  }

  function goToCheckout() {
    if (!order) return;
    setFormError(null);
    if (order.kind === "products") {
      const vErr = validateProductReceiveLines(productLines, canManage);
      if (vErr) { setFormError(vErr); return; }
    } else {
      const vErr = validatePhoneReceiveUnits(phoneUnits, canManage);
      if (vErr) { setFormError(vErr); return; }
    }
    if (paidNow.trim() === "" && totals.total > 0) setPaidNow(piastersToInput(totals.total));
    setStep("checkout");
  }

  async function submit() {
    if (saving || !order) return;
    setFormError(null);
    const paid = paidNow.trim() === "" ? totals.total : (parseAmountInput(paidNow).amount ?? null);
    if (paid == null || paid < 0) { setFormError("مبلغ المدفوع غير صحيح"); return; }
    if (paid > totals.total && totals.total > 0) { setFormError("المدفوع أكبر من الإجمالي"); return; }
    const payBuild = buildPurchasePayments({ paidNow: paid, methodsAvailable: methods.length > 0 && !methodsError, rows: payRows });
    if (!payBuild.ok) { setFormError(payBuild.error); return; }

    let body: Record<string, unknown>;
    if (order.kind === "products") {
      const vErr = validateProductReceiveLines(productLines, canManage);
      if (vErr) { setFormError(vErr); setStep("items"); return; }
      const res = buildProductConvertBody({ request_id: requestIdRef.current, invoice_date: invoiceDate, notes, paid_now: paid, payments: payBuild.payments, close_with_received: closeWithReceived, lines: productLines });
      if (!res.ok) { setFormError(res.error === "NO_RECEIVED_ITEMS" ? "لا توجد أصناف مستلمة" : "راجع أسعار الوحدات"); setStep("items"); return; }
      body = res.body;
    } else {
      const vErr = validatePhoneReceiveUnits(phoneUnits, canManage);
      if (vErr) { setFormError(vErr); setStep("items"); return; }
      const orderItemIds = (order.items ?? []).map((it) => it.id);
      const res = buildPhoneConvertBody({ request_id: requestIdRef.current, invoice_date: invoiceDate, notes, paid_now: paid, payments: payBuild.payments, close_with_received: closeWithReceived, units: phoneUnits, orderItemIds });
      if (!res.ok) { setFormError(res.error === "NO_RECEIVED_ITEMS" ? "لا توجد أصناف مستلمة" : res.error === "MISSING_PHONE_DATA" ? "بيانات الهاتف ناقصة (IMEI/الماركة/الموديل)" : "راجع أسعار الوحدات"); setStep("items"); return; }
      body = res.body;
    }

    setSaving(true);
    try {
      const result = await api.convertPurchaseOrder(order.id, body);
      feedback.toast({ message: "تم حفظ فاتورة الاستلام", tone: "success" });
      onDone(Number((result.invoice as PurchaseDetail).id));
    } catch (e) {
      const view = await handleError(e);
      if (view.action === "pairing" || view.action === "reenterKey" || view.action === "clearSession") return;
      if (view.message && view.message !== FORBIDDEN_SCREEN_MESSAGE) setFormError(view.message);
    } finally { setSaving(false); }
  }

  const title = order ? `استلام أمر #${order.number}` : "استلام أمر شراء";
  const { receivable, fullyReceived } = splitProductLinesByRemaining(productLines);

  const contentMax = { maxWidth: 720, width: "100%" as const, alignSelf: "center" as const };

  if (step === "checkout") {
    return (
      <View style={styles.root}>
        <AppBar title={title} onBack={() => void requestClose()} />
        <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === "ios" ? "padding" : undefined}>
          <ScrollView style={{ flex: 1 }} contentContainerStyle={[styles.scrollContent, contentMax]} keyboardShouldPersistTaps="handled" showsVerticalScrollIndicator={false}>
            {formError ? <ErrorBanner message={formError} onPress={() => setFormError(null)} /> : null}

            <PurchasePaymentStep
              paidNowValue={paidNow}
              onPaidNowChange={setPaidNow}
              paidNowPlaceholder={piastersToInput(totals.total)}
              remainingDebtPiasters={remainingDebt}
              methods={methods}
              methodsError={methodsError}
              payRows={payRows}
              amountText={amountText}
              onAmountInput={onPayAmountInput}
              onSelectMethod={(rowId, account) => setPayRows((prev) => prev.map((r) => (r.id === rowId ? { ...r, account } : r)))}
              onAddPayRow={() => setPayRows((prev) => [...prev, makePayRow(methods[0]?.code ?? "")])}
              onRemovePayRow={(rowId) => setPayRows((prev) => prev.filter((r) => r.id !== rowId))}
              paidNowPiasters={paidNowPiasters}
              totalPiasters={totals.total}
              totalLabel={totalLabel}
              paidNowTotalLabel={formatEGP(Math.max(0, paidNowPiasters))}
            />

            <Card>
              <AppText style={styles.sectionLabel}>ملاحظات</AppText>
              <Field label="ملاحظات (اختياري)" value={notes} onChangeText={setNotes} multiline />
            </Card>

            <Card>
              <Pressable onPress={() => setCloseWithReceived((v) => !v)} accessibilityRole="checkbox" accessibilityState={{ checked: closeWithReceived }} style={styles.checkRow}>
                <View style={[styles.check, closeWithReceived ? styles.checkOn : null]}>{closeWithReceived ? <Icon name="check" size={14} color={colors.white} /> : null}</View>
                <View style={{ flex: 1 }}>
                  <AppText style={styles.lineTitle}>اقفل الطلب بالمستلم فقط</AppText>
                  <AppText style={styles.meta}>المتبقي لن يُستكمل في هذا الطلب</AppText>
                </View>
              </Pressable>
            </Card>
          </ScrollView>

          <View style={styles.bottomBar}>
            <View style={contentMax}>
              <Button label={saving ? "جارٍ الحفظ..." : "حفظ الفاتورة"} tone="primary" onPress={() => void submit()} disabled={saving || loading || !order} loading={saving} />
            </View>
          </View>
        </KeyboardAvoidingView>
      </View>
    );
  }

  // items step
  return (
    <View style={styles.root}>
      <AppBar title={title} onBack={() => void requestClose()} />
      <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === "ios" ? "padding" : undefined}>
        <ScrollView style={{ flex: 1 }} contentContainerStyle={[styles.scrollContent, contentMax]} keyboardShouldPersistTaps="handled" showsVerticalScrollIndicator={false}>
          {loading ? <LoadingState variant="form" /> : null}
          {loadError ? <ErrorBanner message={loadError} onPress={() => void load()} /> : null}
          {formError ? <ErrorBanner message={formError} onPress={() => setFormError(null)} /> : null}

          <Card>
            <AppText style={styles.sectionLabel}>بيانات الأمر</AppText>
            <View style={styles.readonlyField}>
              <AppText style={styles.fieldLabel}>المورد</AppText>
              <AppText style={styles.readonlyValue}>{order?.supplier_name ?? "—"}</AppText>
            </View>
            <View style={styles.readonlyField}>
              <AppText style={styles.fieldLabel}>النوع</AppText>
              <AppText style={styles.readonlyValue}>{order?.kind === "phones" ? "هواتف" : "منتجات"}</AppText>
            </View>
            <Field label="تاريخ الفاتورة" value={invoiceDate} onChangeText={setInvoiceDate} placeholder="YYYY-MM-DD" />
          </Card>

          {order?.kind === "products" ? (
            <Card>
              <View style={styles.rowBetween}>
                <AppText style={styles.sectionLabel}>الأصناف المستلمة</AppText>
                {canManage ? (
                  <Pressable onPress={() => setShowExtraProd((v) => !v)} accessibilityRole="button" style={styles.linkBtn}>
                    <AppText style={styles.linkText}>+ أضف صنف (زيادة)</AppText>
                  </Pressable>
                ) : null}
              </View>

              {showExtraProd && canManage ? (
                <View style={{ gap: spacing.sm, marginBottom: spacing.sm }}>
                  <Field label="بحث عن منتج لإضافته" value={extraProdQuery} onChangeText={setExtraProdQuery} placeholder="اسم/باركود..." />
                  {extraProdResults.map((p) => (
                    <Pressable key={p.id} style={styles.pickRow} accessibilityRole="button" onPress={() => {
                      setProductLines((prev) => [...prev, { order_item_id: -1, product_id: p.id, name: p.name, qty_ordered: 0, qty_received_before: 0, qty_remaining: 0, qty_now: 1, unit_cost: null, notArrived: false, isExtra: true }]);
                      setExtraProdQuery(""); setExtraProdResults([]); setShowExtraProd(false);
                    }}>
                      <AppText style={styles.pickName}>{p.name}</AppText>
                    </Pressable>
                  ))}
                </View>
              ) : null}

              {fullyReceived.length > 0 ? (
                <View style={styles.foldedRow}>
                  <Icon name="check" size={16} color={colors.green} />
                  <AppText style={styles.foldedText}>تم استلامه بالكامل ({fullyReceived.length})</AppText>
                </View>
              ) : null}

              {receivable.map((line) => {
                const idx = productLines.indexOf(line);
                return (
                  <View key={`${line.order_item_id}-${idx}-${line.isExtra ? "x" : "n"}`} style={[styles.itemCard, line.notArrived ? styles.itemCardMuted : null]}>
                    <View style={styles.rowBetween}>
                      <View style={{ flex: 1, gap: 2 }}>
                        <View style={styles.nameRow}>
                          <AppText style={styles.lineTitle} numberOfLines={1}>{line.name}</AppText>
                          {line.isExtra ? <StatusChip label="زيادة" tone="in_progress" /> : null}
                          {line.notArrived ? <StatusChip label="ما جاش" tone="out" /> : null}
                        </View>
                        {!line.isExtra ? <AppText style={styles.meta}>مطلوب: {line.qty_ordered} · مستلم قبل كده: {line.qty_received_before} · متبقي: {line.qty_remaining}</AppText> : <AppText style={styles.meta}>صنف إضافي</AppText>}
                      </View>
                      <View style={styles.actionBtns}>
                        {line.isExtra ? (
                          <Pressable onPress={() => setProductLines((prev) => prev.filter((_, i) => i !== idx))} accessibilityRole="button" accessibilityLabel={`حذف ${line.name}`} style={[styles.iconBtn, styles.iconBtnDanger]}>
                            <Icon name="trash-2" size={18} color={colors.red} />
                          </Pressable>
                        ) : line.notArrived ? (
                          <Pressable onPress={() => setProductLines((prev) => prev.map((l, i) => i === idx ? restoreProductLineArrived(l) : l))} accessibilityRole="button" accessibilityLabel={`رجّع ${line.name}`} style={styles.iconBtn}>
                            <Icon name="rotate-ccw" size={18} color={colors.navy} />
                          </Pressable>
                        ) : (
                          <Pressable onPress={() => setProductLines((prev) => prev.map((l, i) => i === idx ? markProductLineNotArrived(l) : l))} accessibilityRole="button" accessibilityLabel={`ما جاش ${line.name}`} style={[styles.iconBtn, styles.iconBtnDanger]}>
                            <Icon name="x" size={18} color={colors.red} />
                          </Pressable>
                        )}
                      </View>
                    </View>

                    {!line.notArrived ? (
                      <View style={styles.twoCol}>
                        <View style={{ flex: 1 }}>
                          <Field label="وصل دلوقتي" value={String(line.qty_now)} onChangeText={(t) => setProductLines((prev) => prev.map((l, i) => i === idx ? { ...l, qty_now: Math.max(0, Math.floor(Number(toLatinDigits(t)) || 0)) } : l))} keyboardType="numeric" />
                        </View>
                        <View style={{ flex: 1 }}>
                          <Field label="سعر الوحدة (ج.م)" value={line.unit_cost == null ? "" : piastersToInput(line.unit_cost)} onChangeText={(t) => { const p = parsePiastersInput(t); setProductLines((prev) => prev.map((l, i) => i === idx ? { ...l, unit_cost: p } : l)); }} keyboardType="decimal-pad" />
                        </View>
                      </View>
                    ) : null}
                  </View>
                );
              })}
            </Card>
          ) : null}

          {order?.kind === "phones" ? (
            <Card>
              <View style={styles.rowBetween}>
                <AppText style={styles.sectionLabel}>الأصناف المستلمة</AppText>
                {canManage ? (
                  <Pressable onPress={() => setShowExtraPhone((v) => !v)} accessibilityRole="button" style={styles.linkBtn}>
                    <AppText style={styles.linkText}>+ أضف هاتف (زيادة)</AppText>
                  </Pressable>
                ) : null}
              </View>

              {showExtraPhone && canManage ? (
                <View style={{ gap: spacing.sm, marginBottom: spacing.sm }}>
                  <DeviceModelPicker label="موديل الزيادة" placeholder="ابحث عن الموديل" value={extraModelLabel} selectedLabel={extraModelId ? extraModelLabel : null} onChangeText={(t) => { setExtraModelLabel(t); setExtraModelId(null); }} onPick={(item) => { setExtraModelLabel(item.label); setExtraModelId(item.model_id); }} />
                  <Button label="إضافة وحدة" tone="secondary" disabled={!extraModelId} onPress={() => {
                    if (!extraModelId) return;
                    const parts = extraModelLabel.split(" ");
                    const brand = parts[0] ?? extraModelLabel;
                    const model = parts.slice(1).join(" ") || extraModelLabel;
                    setPhoneUnits((prev) => [...prev, { localId: localId(), order_item_id: -1, device_model_id: extraModelId, description: extraModelLabel || "هاتف", notArrived: false, isExtra: true, unit_cost: null, phone: { brand, model, storage: "", color: "", imei: "", imei2: "", serial: "", condition: "new", condition_notes: "", sale_price: 0, min_sale_price: 0 } }]);
                    setExtraModelLabel(""); setExtraModelId(null); setShowExtraPhone(false);
                  }} />
                </View>
              ) : null}

              {phoneUnits.map((u) => (
                <View key={u.localId} style={[styles.itemCard, u.notArrived ? styles.itemCardMuted : null]}>
                  <View style={styles.rowBetween}>
                    <View style={{ flex: 1, gap: 2 }}>
                      <View style={styles.nameRow}>
                        <AppText style={styles.lineTitle} numberOfLines={1}>{u.description}</AppText>
                        {u.isExtra ? <StatusChip label="زيادة" tone="in_progress" /> : null}
                        {u.notArrived ? <StatusChip label="ما جاش" tone="out" /> : null}
                      </View>
                      <AppText style={styles.meta}>{u.isExtra ? "وحدة إضافية" : "وحدة مطلوبة"}</AppText>
                    </View>
                    <View style={styles.actionBtns}>
                      {u.isExtra ? (
                        <Pressable onPress={() => setPhoneUnits((prev) => prev.filter((x) => x.localId !== u.localId))} accessibilityRole="button" accessibilityLabel="حذف" style={[styles.iconBtn, styles.iconBtnDanger]}><Icon name="trash-2" size={18} color={colors.red} /></Pressable>
                      ) : u.notArrived ? (
                        <Pressable onPress={() => setPhoneUnits((prev) => prev.map((x) => x.localId === u.localId ? { ...x, notArrived: false } : x))} accessibilityRole="button" accessibilityLabel="رجّع" style={styles.iconBtn}><Icon name="rotate-ccw" size={18} color={colors.navy} /></Pressable>
                      ) : (
                        <Pressable onPress={() => setPhoneUnits((prev) => prev.map((x) => x.localId === u.localId ? { ...x, notArrived: true } : x))} accessibilityRole="button" accessibilityLabel="ما جاش" style={[styles.iconBtn, styles.iconBtnDanger]}><Icon name="x" size={18} color={colors.red} /></Pressable>
                      )}
                    </View>
                  </View>
                  {!u.notArrived ? (
                    <View style={{ gap: spacing.sm }}>
                      <Field label="IMEI" value={u.phone?.imei ?? ""} onChangeText={(t) => setPhoneUnits((prev) => prev.map((x) => x.localId === u.localId ? { ...x, phone: { ...(x.phone!), imei: toLatinDigits(t).replace(/\D/g, "").slice(0, 15) } } : x))} keyboardType="numeric" placeholder="15 رقم" />
                      <View style={styles.twoCol}>
                        <View style={{ flex: 1 }}><Field label="اللون" value={u.phone?.color ?? ""} onChangeText={(t) => setPhoneUnits((prev) => prev.map((x) => x.localId === u.localId ? { ...x, phone: { ...(x.phone!), color: t } } : x))} /></View>
                        <View style={{ flex: 1 }}><Field label="السعة" value={u.phone?.storage ?? ""} onChangeText={(t) => setPhoneUnits((prev) => prev.map((x) => x.localId === u.localId ? { ...x, phone: { ...(x.phone!), storage: t } } : x))} /></View>
                      </View>
                      <View style={styles.twoCol}>
                        <View style={{ flex: 1 }}><Field label="سعر الشراء (ج.م)" value={u.unit_cost == null ? "" : piastersToInput(u.unit_cost)} onChangeText={(t) => { const p = parsePiastersInput(t); setPhoneUnits((prev) => prev.map((x) => x.localId === u.localId ? { ...x, unit_cost: p } : x)); }} keyboardType="decimal-pad" /></View>
                        <View style={{ flex: 1 }}><Field label="سعر البيع (ج.م)" value={piastersToInput(u.phone?.sale_price ?? 0)} onChangeText={(t) => { const p = parsePiastersInput(t); setPhoneUnits((prev) => prev.map((x) => x.localId === u.localId ? { ...x, phone: { ...(x.phone!), sale_price: p ?? 0 } } : x)); }} keyboardType="decimal-pad" /></View>
                      </View>
                    </View>
                  ) : null}
                </View>
              ))}
              {phoneUnits.length === 0 ? <AppText style={styles.meta}>لا توجد وحدات متبقية للاستلام.</AppText> : null}
            </Card>
          ) : null}


          <Card>
            <View style={styles.totalRow}>
              <AppText style={styles.totalLabel}>الإجمالي قبل الضريبة</AppText>
              <AppText style={styles.totalValueSm}>{subtotalLabel}</AppText>
            </View>
            <View style={styles.totalRow}>
              <AppText style={styles.totalLabel}>الإجمالي المتوقع</AppText>
              <AppText style={styles.finalValue}>{totalLabel}</AppText>
            </View>
          </Card>
        </ScrollView>

        <View style={styles.bottomBar}>
          <View style={contentMax}>
            <Button label="متابعة للدفع" icon="banknote" onPress={goToCheckout} disabled={loading || !order} />
          </View>
        </View>
      </KeyboardAvoidingView>
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: "transparent" },
  scrollContent: { padding: layout.screenPaddingHorizontal, paddingBottom: contentBottomPadding({ bottomInset: 0, tabBarHeight: 0, extraGap: 100 }), gap: spacing.md },
  sectionLabel: { color: colors.text, ...typeScale.section, fontWeight: "800", marginBottom: spacing.sm },
  totalRow: { flexDirection: "row", justifyContent: "space-between", alignItems: "center", paddingVertical: 6 },
  totalLabel: { color: colors.muted, ...typeScale.body },
  totalValueSm: { color: colors.text, ...typeScale.body, fontWeight: "700" },
  finalValue: { color: colors.brandDark, ...typeScale.section, fontWeight: "900" },
  fieldLabel: { color: colors.text, ...typeScale.label, marginBottom: 6 },
  bottomBar: { paddingHorizontal: layout.screenPaddingHorizontal, paddingTop: spacing.sm, paddingBottom: spacing.md, borderTopWidth: 1, borderTopColor: colors.line, backgroundColor: colors.white },
  rowBetween: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: spacing.sm },
  linkBtn: { minHeight: 36, justifyContent: "center" },
  linkText: { color: colors.brand, ...typeScale.label, fontWeight: "700" },
  pickRow: { paddingVertical: 10, borderBottomWidth: 1, borderBottomColor: colors.lineSoft },
  pickName: { color: colors.text, ...typeScale.body },
  foldedRow: { flexDirection: "row", alignItems: "center", gap: spacing.sm, paddingVertical: spacing.sm, paddingHorizontal: spacing.sm, borderRadius: radii.input, backgroundColor: colors.graySoft, marginBottom: spacing.sm },
  foldedText: { color: colors.muted, ...typeScale.secondary, fontWeight: "600" },
  itemCard: { borderTopWidth: 1, borderTopColor: colors.lineSoft, paddingTop: spacing.md, marginTop: spacing.sm, gap: spacing.sm },
  itemCardMuted: { opacity: 0.55, backgroundColor: colors.graySoft, borderRadius: radii.input, paddingHorizontal: spacing.sm, paddingBottom: spacing.sm },
  nameRow: { flexDirection: "row", alignItems: "center", gap: spacing.sm, flexWrap: "wrap" },
  lineTitle: { color: colors.text, ...typeScale.body, fontWeight: "700" },
  meta: { color: colors.muted, ...typeScale.secondary },
  actionBtns: { flexDirection: "row", gap: 8, alignItems: "center" },
  iconBtn: { width: 44, height: 44, borderRadius: 12, borderWidth: 1, borderColor: colors.line, backgroundColor: colors.white, alignItems: "center", justifyContent: "center" },
  iconBtnDanger: { borderColor: colors.red, backgroundColor: colors.redSoft },
  readonlyField: { gap: 6, marginBottom: spacing.sm },
  readonlyValue: { color: colors.text, ...typeScale.body, fontWeight: "600", paddingVertical: 10, paddingHorizontal: 12, borderWidth: 1, borderColor: colors.lineSoft, borderRadius: radii.input, backgroundColor: colors.graySoft },
  twoCol: { flexDirection: "row", gap: spacing.sm },
  checkRow: { flexDirection: "row", alignItems: "center", gap: spacing.sm, marginBottom: spacing.sm },
  check: { width: 22, height: 22, borderRadius: 6, borderWidth: 1, borderColor: colors.line, backgroundColor: colors.white, alignItems: "center", justifyContent: "center" },
  checkOn: { backgroundColor: colors.brand, borderColor: colors.brand },
});
