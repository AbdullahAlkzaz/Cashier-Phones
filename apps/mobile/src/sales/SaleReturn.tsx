import { formatEGP } from "@cashier/shared";
import { useEffect, useMemo, useRef, useState } from "react";
import {
  BackHandler,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  View,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import {
  AppBar,
  AppText,
  Button,
  Card,
  EmptyState,
  ErrorBanner,
  Field,
  LoadingState,
  Screen,
  SectionHeader,
} from "../components/ui";
import { Icon } from "../components/Icon";
import { api, ApiError, type SaleReturnableItem } from "../lib/api";
import { keyboardLift } from "../lib/keyboardLift";
import { useKeyboardHeight } from "../lib/useKeyboardHeight";
import { useHideTabBar } from "../navigation/TabBarVisibility";
import { invalidateCache } from "../lib/memoryCache";
import { useFeedback } from "../ui/FeedbackProvider";
import { useAuth } from "../state/AuthProvider";
import { colors, layout, radii, spacing, typeScale } from "../theme";
import { makeIdempotencyKey } from "./checkout";
import {
  clampReturnQty,
  defaultReturnDate,
  hasSelectedReturn,
  returnPreviewTotal,
  selectedReturnItems,
  type ReturnPicks,
} from "./returnLogic";

function itemName(item: SaleReturnableItem): string {
  if (item.product_name) return item.product_name;
  const phone = `${item.phone_brand ?? ""} ${item.phone_model ?? ""}`.trim();
  return phone || "صنف";
}

function QtyControl({
  value,
  max,
  onChange,
}: {
  value: number;
  max: number;
  onChange: (next: number) => void;
}) {
  return (
    <View style={styles.qtyControl}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel="تقليل الكمية"
        onPress={() => onChange(Math.max(0, value - 1))}
        style={({ pressed }) => [styles.qtyBtn, pressed ? styles.pressed : null]}
        disabled={value <= 0}
      >
        <Icon name="minus" size={16} color={value <= 0 ? colors.muted : colors.brand} />
      </Pressable>
      <AppText style={styles.qtyValue}>{value}</AppText>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel="زيادة الكمية"
        onPress={() => onChange(Math.min(max, value + 1))}
        style={({ pressed }) => [styles.qtyBtn, pressed ? styles.pressed : null]}
        disabled={value >= max}
      >
        <Icon name="plus" size={16} color={value >= max ? colors.muted : colors.brand} />
      </Pressable>
    </View>
  );
}

export function SaleReturn({
  saleId,
  saleNumber,
  onBack,
  onDone,
}: {
  saleId: number;
  saleNumber?: number;
  onBack: () => void;
  onDone: () => void;
}) {
  useHideTabBar(true);
  const { handleError } = useAuth();
  const insets = useSafeAreaInsets();
  const { confirm: confirmDialog, toast } = useFeedback();
  const keyboardHeight = useKeyboardHeight();
  const footerLift = Platform.OS === "ios" ? keyboardLift(keyboardHeight, insets.bottom, Platform.OS) : 0;

  const [items, setItems] = useState<SaleReturnableItem[] | null>(null);
  const [picks, setPicks] = useState<ReturnPicks>({});
  const [reason, setReason] = useState("");
  const [loadError, setLoadError] = useState<string | null>(null);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [loadVersion, setLoadVersion] = useState(0);
  const requestId = useRef(makeIdempotencyKey());
  const inFlight = useRef(false);

  useEffect(() => {
    const sub = BackHandler.addEventListener("hardwareBackPress", () => {
      onBack();
      return true;
    });
    return () => sub.remove();
  }, [onBack]);

  useEffect(() => {
    let cancelled = false;
    setLoadError(null);
    api
      .getSaleReturnable(saleId)
      .then((res) => {
        if (!cancelled) setItems(res.items);
      })
      .catch(async (e) => {
        const view = await handleError(e);
        if (cancelled) return;
        if (view.action === "pairing" || view.action === "reenterKey" || view.action === "clearSession") return;
        setLoadError(view.message);
      });
    return () => {
      cancelled = true;
    };
  }, [saleId, handleError, loadVersion]);

  const returnable = useMemo(() => (items ?? []).filter((l) => l.returnable_qty > 0), [items]);
  const previewTotal = useMemo(() => returnPreviewTotal(returnable, picks), [returnable, picks]);
  const canSubmit = hasSelectedReturn(returnable, picks);

  function setPick(id: number, patch: Partial<{ qty: number; damaged: boolean }>) {
    setPicks((current) => {
      const prev = current[id] ?? { qty: 0, damaged: false };
      return { ...current, [id]: { ...prev, ...patch } };
    });
  }

  async function confirmSubmit() {
    if (inFlight.current || saving) return;
    setSubmitError(null);
    if (!canSubmit) {
      setSubmitError("اختار صنف واحد على الأقل وكمية للمرتجع.");
      return;
    }
    const ok = await confirmDialog({
      title: "تأكيد المرتجع",
      message: "هيسجّل المرتجع على الفاتورة. متأكد؟",
      confirmLabel: "تأكيد المرتجع",
      cancelLabel: "رجوع",
      tone: "danger",
    });
    if (ok) await submit();
  }

  async function submit() {
    if (inFlight.current) return;
    inFlight.current = true;
    setSaving(true);
    setSubmitError(null);
    try {
      const selected = selectedReturnItems(returnable, picks);
      if (selected.length === 0) {
        setSubmitError("اختار صنف واحد على الأقل وكمية للمرتجع.");
        return;
      }
      await api.createSaleReturn({
        request_id: requestId.current,
        sales_invoice_id: saleId,
        return_date: defaultReturnDate(),
        ...(reason.trim() ? { reason: reason.trim() } : {}),
        items: selected,
      });
      invalidateCache("sales");
      invalidateCache("products");
      invalidateCache("phones");
      toast({ message: "تم تسجيل المرتجع.", tone: "success" });
      onDone();
    } catch (e) {
      if (e instanceof ApiError && (e.status === 0 || e.code === "TIMEOUT")) {
        // Do not retry automatically (money/stock). Reload is the safe next step.
        setSubmitError("الاتصال اتقطع ومش متأكدين المرتجع اتسجل ولا لأ. ارجع للفاتورة وتأكد قبل ما تعيد المحاولة.");
      } else {
        const view = await handleError(e);
        if (view.action !== "pairing" && view.action !== "reenterKey" && view.action !== "clearSession") {
          setSubmitError(view.message);
        }
      }
    } finally {
      inFlight.current = false;
      setSaving(false);
    }
  }

  const title = saleNumber ? `مرتجع فاتورة #${saleNumber}` : "مرتجع بيع";

  if (!items) {
    return (
      <Screen header={<AppBar title={title} onBack={onBack} />}>
        {loadError ? (
          <>
            <ErrorBanner message={loadError} />
            <Button label="إعادة المحاولة" icon="refresh-cw" onPress={() => { setItems(null); setLoadError(null); setLoadVersion((v) => v + 1); }} />
          </>
        ) : (
          <LoadingState variant="details" />
        )}
      </Screen>
    );
  }

  return (
    <Screen
      scroll={false}
      contentStyle={{ paddingBottom: 0 }}
      header={<AppBar title={title} onBack={onBack} />}
    >
      <ScrollView
        style={styles.body}
        contentContainerStyle={styles.bodyContent}
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode="on-drag"
        showsVerticalScrollIndicator={false}
      >
        {loadError ? <ErrorBanner message={loadError} /> : null}

        {returnable.length === 0 ? (
          <EmptyState message="مفيش أصناف متاحة للإرجاع في الفاتورة دي." />
        ) : (
          <View style={styles.section}>
            <View style={styles.sectionHead}>
              <SectionHeader title="الأصناف" />
            </View>
            {returnable.map((item, index) => {
              const pick = picks[item.id] ?? { qty: 0, damaged: false };
              const qty = clampReturnQty(pick.qty, item);
              const isPhone = item.phone_id !== null;
              const selected = qty > 0;
              return (
                <View
                  key={item.id}
                  style={[styles.item, index === returnable.length - 1 ? styles.itemLast : null]}
                >
                  <View style={styles.itemTop}>
                    <View style={styles.itemInfo}>
                      <AppText style={styles.name} numberOfLines={2}>{itemName(item)}</AppText>
                      {item.imei ? <AppText style={styles.muted}>IMEI: {item.imei}</AppText> : null}
                      <AppText style={styles.muted}>
                        المباع: {item.qty} · اترد قبل كده: {item.returned_qty} · المتاح: {item.returnable_qty}
                      </AppText>
                      <AppText style={styles.price}>{formatEGP(item.unit_price)} للقطعة</AppText>
                    </View>
                  </View>

                  <View style={styles.itemActions}>
                    {isPhone ? (
                      <Pressable
                        accessibilityRole="checkbox"
                        accessibilityState={{ checked: selected }}
                        onPress={() => setPick(item.id, { qty: selected ? 0 : 1 })}
                        style={styles.checkRow}
                      >
                        <View style={[styles.checkbox, selected ? styles.checkboxOn : null]}>
                          {selected ? <Icon name="check" size={14} color={colors.white} /> : null}
                        </View>
                        <AppText style={styles.checkLabel}>إرجاع الجهاز</AppText>
                      </Pressable>
                    ) : (
                      <View style={styles.qtyRow}>
                        <AppText style={styles.muted}>كمية المرتجع</AppText>
                        <QtyControl
                          value={qty}
                          max={item.returnable_qty}
                          onChange={(next) => setPick(item.id, { qty: clampReturnQty(next, item) })}
                        />
                      </View>
                    )}
                  </View>

                  {selected ? (
                    <Pressable
                      accessibilityRole="checkbox"
                      accessibilityState={{ checked: !pick.damaged }}
                      onPress={() => setPick(item.id, { damaged: !pick.damaged })}
                      style={styles.checkRow}
                    >
                      <View style={[styles.checkbox, !pick.damaged ? styles.checkboxOn : null]}>
                        {!pick.damaged ? <Icon name="check" size={14} color={colors.white} /> : null}
                      </View>
                      <AppText style={styles.checkLabel}>إرجاع للمخزون (شيل العلامة لو الصنف تالف)</AppText>
                    </Pressable>
                  ) : null}

                  {selected ? (
                    <AppText style={styles.lineTotal}>
                      مبلغ المرتجع للصنف: {formatEGP(qty * item.unit_price)}
                    </AppText>
                  ) : null}
                </View>
              );
            })}
          </View>
        )}

        <Card>
          <SectionHeader title="سبب المرتجع (اختياري)" />
          <Field
            label="السبب"
            value={reason}
            onChangeText={setReason}
            placeholder="مثال: عيب صناعة / العميل غيّر رأيه"
            maxLength={300}
            multiline
          />
        </Card>

        {submitError ? <ErrorBanner message={submitError} /> : null}
      </ScrollView>

      <View style={[styles.footer, { paddingBottom: insets.bottom + spacing.md + footerLift }]}>
        <View style={styles.footerSummary}>
          <AppText style={styles.footerLabel}>الإجمالي المتوقع (قبل الضريبة)</AppText>
          <AppText style={styles.footerValue}>{formatEGP(previewTotal)}</AppText>
        </View>
        <Button
          label="تأكيد المرتجع"
          icon="rotate-ccw"
          tone="confirm"
          onPress={confirmSubmit}
          loading={saving}
          disabled={saving || !canSubmit || returnable.length === 0}
        />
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
  muted: { color: colors.muted, ...typeScale.secondary },
  section: {
    backgroundColor: colors.white,
    borderWidth: 1,
    borderColor: colors.lineSoft,
    borderRadius: radii.input,
    overflow: "hidden",
  },
  sectionHead: {
    paddingHorizontal: layout.cardPadding,
    paddingTop: layout.cardPadding,
    paddingBottom: spacing.sm,
  },
  item: {
    gap: spacing.sm,
    paddingHorizontal: layout.cardPadding,
    paddingVertical: spacing.md,
    borderTopWidth: 1,
    borderTopColor: colors.lineSoft,
  },
  itemLast: { borderBottomWidth: 0 },
  itemTop: { flexDirection: "row", gap: spacing.md },
  itemInfo: { flex: 1, gap: 2 },
  name: { color: colors.text, ...typeScale.label },
  price: { color: colors.navy, ...typeScale.secondary },
  itemActions: { gap: spacing.sm },
  qtyRow: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: spacing.md },
  qtyControl: { flexDirection: "row", alignItems: "center", gap: spacing.sm },
  qtyBtn: {
    width: 44,
    height: 44,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: colors.line,
    backgroundColor: colors.white,
    alignItems: "center",
    justifyContent: "center",
  },
  qtyValue: { minWidth: 28, textAlign: "center", color: colors.text, ...typeScale.label },
  pressed: { opacity: 0.85 },
  checkRow: { flexDirection: "row", alignItems: "center", gap: spacing.sm, minHeight: 44 },
  checkbox: {
    width: 22,
    height: 22,
    borderRadius: 6,
    borderWidth: 1,
    borderColor: colors.line,
    backgroundColor: colors.white,
    alignItems: "center",
    justifyContent: "center",
  },
  checkboxOn: { backgroundColor: colors.brand, borderColor: colors.brand },
  checkLabel: { flex: 1, color: colors.text, ...typeScale.secondary },
  lineTotal: { color: colors.green, ...typeScale.label },
  footer: {
    gap: spacing.sm,
    paddingTop: spacing.md,
    paddingHorizontal: layout.screenPaddingHorizontal,
    backgroundColor: colors.white,
    borderTopWidth: 1,
    borderTopColor: colors.lineSoft,
  },
  footerSummary: { flexDirection: "row", justifyContent: "space-between", alignItems: "center", gap: spacing.md },
  footerLabel: { color: colors.muted, ...typeScale.secondary },
  footerValue: { color: colors.navy, ...typeScale.section },
});
