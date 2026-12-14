import { formatEGP, paymentAccountLabel } from "@cashier/shared";
import { useCallback, useEffect, useRef, useState } from "react";
import { BackHandler, RefreshControl, StyleSheet, View } from "react-native";
import {
  AppBar,
  AppText,
  Button,
  ErrorBanner,
  LoadingState,
  Screen,
  SectionHeader,
  StatusChip,
} from "../components/ui";
import { api, type SaleDetail } from "../lib/api";
import { usePermissions } from "../state/PermissionsProvider";
import { useAuth } from "../state/AuthProvider";
import { useFeedback } from "../ui/FeedbackProvider";
import { colors, spacing, typeScale } from "../theme";
import { classifyPrintError, printButtonLabel, type PrintStatus } from "./receiptPrint";
import {
  customerLabel,
  invoiceChips,
  invoiceDateTime,
  paymentChip,
  saleItemName,
  saleKindLabel,
} from "./invoices";

function Line({
  label,
  value,
  tone,
  last = false,
}: {
  label: string;
  value: string;
  tone?: "debt" | "credit";
  last?: boolean;
}) {
  return (
    <View style={[styles.row, last ? styles.rowLast : null]}>
      <AppText style={styles.rowLabel}>{label}</AppText>
      <AppText
        style={[
          styles.rowValue,
          tone === "debt" ? styles.debt : null,
          tone === "credit" ? styles.credit : null,
        ]}
        numberOfLines={2}
      >
        {value}
      </AppText>
    </View>
  );
}

export function SaleDetails({
  id,
  onBack,
  onReturn,
  refreshKey,
}: {
  id: number;
  onBack: () => void;
  onReturn?: (sale: { id: number; number: number }) => void;
  refreshKey?: number;
}) {
  const { handleError } = useAuth();
  const { can } = usePermissions();
  const [sale, setSale] = useState<SaleDetail | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const [printStatus, setPrintStatus] = useState<PrintStatus>("idle");
  const [printMessage, setPrintMessage] = useState<string | null>(null);
  const printBusy = useRef(false);
  const alive = useRef(true);

  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);

  useEffect(() => {
    const subscription = BackHandler.addEventListener("hardwareBackPress", () => {
      onBack();
      return true;
    });
    return () => subscription.remove();
  }, [onBack]);

  const load = useCallback(async () => {
    try {
      const result = await api.getSale(id);
      if (!alive.current) return;
      setSale(result);
      setError(null);
    } catch (apiError) {
      const view = await handleError(apiError);
      if (!alive.current) return;
      if (view.action === "pairing" || view.action === "reenterKey" || view.action === "clearSession") return;
      setError(view.message);
    }
  }, [id, handleError]);

  useEffect(() => {
    void load();
  }, [load, refreshKey]);

  const onRefresh = useCallback(async () => {
    setRefreshing(true);
    await load();
    if (alive.current) setRefreshing(false);
  }, [load]);

  const print = useCallback(async () => {
    if (printBusy.current) return;
    printBusy.current = true;
    setPrintStatus("printing");
    setPrintMessage(null);
    try {
      await api.printSale(id);
      if (alive.current) setPrintStatus("sent");
    } catch (e) {
      const outcome = classifyPrintError(e);
      if (alive.current) {
        setPrintStatus(outcome.status);
        setPrintMessage(outcome.message);
      }
    } finally {
      printBusy.current = false;
    }
  }, [id]);

  if (!sale) {
    return (
      <Screen header={<AppBar title="الفاتورة" onBack={onBack} />}>
        {error ? (
          <>
            <ErrorBanner message={error} />
            <Button label="إعادة المحاولة" icon="refresh-cw" onPress={() => void load()} />
          </>
        ) : (
          <LoadingState variant="details" />
        )}
      </Screen>
    );
  }

  const chips = invoiceChips(sale);
  const pay = paymentChip(sale.payment_status);
  const items = sale.items ?? [];
  const payments = sale.payments ?? [];
  const returns = sale.returns ?? [];
  const tax = sale.tax ?? 0;
  const remaining = sale.remaining ?? 0;
  const isVoid = sale.status === "void";
  const canPrint = can("action.print.sale") && !isVoid;
  const showProfit = can("view.cost") && typeof sale.profit === "number";
  const { confirm: confirmDialog } = useFeedback();
  const canReturn =
    !isVoid &&
    sale.return_status !== "full" &&
    can("action.sale.return") &&
    typeof onReturn === "function";

  const confirmReturn = async () => {
    if (!onReturn) return;
    const ok = await confirmDialog({
      title: "مرتجع على الفاتورة",
      message: "هتفتح شاشة اختيار الأصناف والكميات. الفاتورة الأصلية مش هتتغير.",
      confirmLabel: "اختيار الأصناف",
      cancelLabel: "رجوع",
      tone: "primary",
    });
    if (ok) onReturn({ id: sale.id, number: sale.number });
  };

  return (
    <Screen
      header={
        <AppBar
          title={`فاتورة رقم ${sale.number}`}
          onBack={onBack}
          actions={
            <>
              {pay && !isVoid ? <StatusChip tone={pay.tone} label={pay.label} /> : null}
              {chips.map((chip) => (
                <StatusChip key={chip.label} tone={chip.tone} label={chip.label} />
              ))}
            </>
          }
        />
      }
      refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => void onRefresh()} colors={[colors.brand]} />}
    >
      {error ? <ErrorBanner message={error} /> : null}

      <View style={styles.hero}>
        <View style={styles.heroTop}>
          <AppText style={styles.heroLabel}>الإجمالي</AppText>
          <AppText style={styles.heroDate}>{invoiceDateTime(sale.created_at, sale.invoice_date)}</AppText>
        </View>
        <AppText
          style={[styles.heroTotal, isVoid ? styles.voided : null]}
          numberOfLines={1}
          adjustsFontSizeToFit
          minimumFontScale={0.65}
        >
          {formatEGP(sale.total)}
        </AppText>
        <View style={styles.heroBottom}>
          <View style={styles.heroCustomer}>
            <AppText style={styles.heroCustomerName} numberOfLines={1}>
              {customerLabel(sale.customer_name)}
            </AppText>
            {sale.customer_phone ? (
              <AppText style={styles.heroMeta} numberOfLines={1}>
                {sale.customer_phone}
              </AppText>
            ) : null}
          </View>
          {remaining > 0 ? (
            <View style={styles.heroRemaining}>
              <AppText style={styles.heroRemainingLabel}>الباقي</AppText>
              <AppText
                style={styles.heroRemainingValue}
                numberOfLines={1}
                adjustsFontSizeToFit
                minimumFontScale={0.7}
              >
                {formatEGP(remaining)}
              </AppText>
            </View>
          ) : !isVoid ? (
            <StatusChip tone="available" label="مدفوعة" />
          ) : null}
        </View>
      </View>

      <View style={styles.section}>
        <SectionHeader title="الحساب" />
        <Line label="المدفوع" value={formatEGP(sale.paid ?? 0)} />
        {showProfit ? <Line label="الربح" value={formatEGP(sale.profit ?? 0)} tone="credit" /> : null}
        {tax > 0 ? <Line label="قبل الضريبة" value={formatEGP(sale.subtotal)} /> : null}
        {tax > 0 ? <Line label="الضريبة" value={formatEGP(tax)} last /> : null}
        <Line label="البائع" value={sale.seller_name || "—"} last={tax === 0} />
        <Line label="النوع" value={saleKindLabel(sale.sale_kind ?? sale.kind)} last />
      </View>

      <View style={styles.section}>
        <SectionHeader title="طرق الدفع" />
        {payments.length > 0 ? (
          payments.map((payment, index) => (
            <Line
              key={`${payment.account}-${index}`}
              label={paymentAccountLabel({ code: payment.account, name: payment.name, type: payment.type })}
              value={formatEGP(payment.amount)}
              last={index === payments.length - 1}
            />
          ))
        ) : (
          <Line label="آجل" value={formatEGP(remaining)} last />
        )}
      </View>

      <View style={styles.section}>
        <SectionHeader title={`الأصناف (${items.length})`} />
        {items.length === 0 ? (
          <AppText style={styles.muted}>لا توجد أصناف</AppText>
        ) : (
          items.map((item, index) => (
            <View key={item.id} style={[styles.itemRow, index === items.length - 1 ? styles.rowLast : null]}>
              <View style={styles.itemBody}>
                <AppText style={styles.itemName} numberOfLines={2}>
                  {saleItemName(item)}
                </AppText>
                <AppText style={styles.itemMeta} numberOfLines={1}>
                  {item.qty} × {formatEGP(item.unit_price)}
                  {item.imei ? ` · IMEI ${item.imei}` : ""}
                </AppText>
              </View>
              <AppText style={styles.itemTotal}>{formatEGP(item.line_total)}</AppText>
            </View>
          ))
        )}
      </View>

      {returns.length > 0 ? (
        <View style={styles.section}>
          <SectionHeader title="المرتجعات" />
          {returns.map((ret, index) => (
            <Line
              key={ret.id}
              label={`مرتجع #${ret.number} · ${ret.return_date}`}
              value={formatEGP(ret.total_refund)}
              last={index === returns.length - 1}
            />
          ))}
          <Line label="صافي المرتجعات" value={formatEGP(sale.returned_total ?? 0)} last />
        </View>
      ) : null}

      {printStatus === "failed" || printStatus === "unknown" ? (
        <ErrorBanner message={printMessage ?? "تعذرت الطباعة."} />
      ) : null}
      {printStatus === "sent" ? (
        <AppText style={styles.sent}>تم إرسال الأمر لطابور الطباعة</AppText>
      ) : null}

      {canPrint ? (
        <Button
          label={printButtonLabel(printStatus)}
          icon="printer"
          tone="secondary"
          onPress={() => void print()}
          loading={printStatus === "printing"}
          disabled={printStatus === "printing"}
        />
      ) : null}

      {canReturn ? (
        <View style={styles.dangerZone}>
          <AppText style={styles.dangerTitle}>إجراء على الفاتورة</AppText>
          <Button label="مرتجع" icon="rotate-ccw" tone="destructive" onPress={confirmReturn} />
        </View>
      ) : null}
    </Screen>
  );
}

const styles = StyleSheet.create({
  hero: {
    backgroundColor: colors.white,
    borderWidth: 1,
    borderColor: colors.lineSoft,
    borderRadius: 16,
    padding: spacing.lg,
    gap: spacing.sm,
  },
  heroTop: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: spacing.md },
  heroLabel: { color: colors.muted, ...typeScale.label },
  heroDate: { color: colors.muted, ...typeScale.caption },
  heroTotal: { color: colors.navy, ...typeScale.header, fontSize: 28, lineHeight: 36 },
  voided: { color: colors.muted, textDecorationLine: "line-through" },
  heroBottom: {
    flexDirection: "row",
    alignItems: "flex-end",
    justifyContent: "space-between",
    gap: spacing.md,
    borderTopWidth: 1,
    borderTopColor: colors.lineSoft,
    paddingTop: spacing.sm,
  },
  heroCustomer: { flex: 1, gap: 2 },
  heroCustomerName: { color: colors.text, ...typeScale.section },
  heroMeta: { color: colors.muted, ...typeScale.secondary },
  heroRemaining: { alignItems: "flex-end", gap: 2 },
  heroRemainingLabel: { color: colors.red, ...typeScale.caption },
  heroRemainingValue: { color: colors.red, ...typeScale.title },
  section: { gap: spacing.xs, backgroundColor: colors.white },
  row: {
    flexDirection: "row",
    alignItems: "flex-start",
    justifyContent: "space-between",
    gap: spacing.md,
    paddingHorizontal: spacing.lg,
    paddingVertical: spacing.md,
    minHeight: 44,
    borderBottomWidth: 1,
    borderBottomColor: colors.lineSoft,
  },
  rowLast: { borderBottomWidth: 0 },
  rowLabel: { color: colors.muted, ...typeScale.secondary, flexShrink: 1 },
  rowValue: { color: colors.text, ...typeScale.label, flexShrink: 1 },
  debt: { color: colors.red },
  credit: { color: colors.green },
  itemRow: {
    flexDirection: "row",
    alignItems: "flex-start",
    justifyContent: "space-between",
    gap: spacing.md,
    paddingHorizontal: spacing.lg,
    paddingVertical: spacing.md,
    borderBottomWidth: 1,
    borderBottomColor: colors.lineSoft,
  },
  itemBody: { flex: 1, gap: 2 },
  itemName: { color: colors.text, ...typeScale.label },
  itemMeta: { color: colors.muted, ...typeScale.secondary },
  itemTotal: { color: colors.navy, ...typeScale.label, fontWeight: "800" },
  muted: { color: colors.muted, ...typeScale.secondary, padding: spacing.lg },
  sent: { color: colors.green, ...typeScale.label },
  dangerZone: {
    gap: spacing.sm,
    marginTop: spacing.sm,
    paddingTop: spacing.lg,
    borderTopWidth: 1,
    borderTopColor: colors.line,
  },
  dangerTitle: { color: colors.red, ...typeScale.label },
});
