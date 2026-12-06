import { useCallback, useEffect, useRef, useState } from "react";
import { ScrollView, StyleSheet, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { formatEGP, paymentAccountLabel } from "@cashier/shared";
import { api, type SaleCreateResponse, type SaleDetail } from "../lib/api";
import { Icon } from "../components/Icon";
import { AppBar, AppText, Button, Card, colors } from "../components/ui";
import { usePermissions } from "../state/PermissionsProvider";
import { spacing } from "../theme";
import {
  claimAutoPrint,
  classifyPrintError,
  printButtonLabel,
  receiptItemName,
  type PrintStatus,
} from "./receiptPrint";

export interface SaleReceiptViewProps {
  sale: SaleCreateResponse;
  onNew: () => void;
  onExit: () => void;
}

/**
 * Shown right after an invoice is saved: the receipt, printed automatically once.
 * A print failure never touches the sale (it is already saved); the cashier can reprint.
 */
export function SaleReceiptView({ sale, onNew, onExit }: SaleReceiptViewProps) {
  const insets = useSafeAreaInsets();
  const { can } = usePermissions();
  const canPrint = can("action.print.sale");
  const [detail, setDetail] = useState<SaleDetail | null>(null);
  const [detailFailed, setDetailFailed] = useState(false);
  const [status, setStatus] = useState<PrintStatus>("idle");
  const [message, setMessage] = useState<string | null>(null);
  const busy = useRef(false);
  const alive = useRef(true);

  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);

  useEffect(() => {
    let live = true;
    api
      .getSale(sale.id)
      .then((d) => {
        if (live) setDetail(d);
      })
      .catch(() => {
        if (live) setDetailFailed(true);
      });
    return () => {
      live = false;
    };
  }, [sale.id]);

  const print = useCallback(async () => {
    if (busy.current) return;
    busy.current = true;
    setStatus("printing");
    setMessage(null);
    try {
      await api.printSale(sale.id);
      if (alive.current) setStatus("sent");
    } catch (e) {
      const outcome = classifyPrintError(e);
      if (alive.current) {
        setStatus(outcome.status);
        setMessage(outcome.message);
      }
    } finally {
      busy.current = false;
    }
  }, [sale.id]);

  // Automatic print: once per sale for the whole session. Reprint is always manual.
  useEffect(() => {
    if (!canPrint) return;
    if (claimAutoPrint(sale.id)) void print();
  }, [canPrint, print, sale.id]);

  const paid = detail?.paid ?? sale.paid;
  const remaining = detail?.remaining ?? sale.remaining;
  const owes = remaining > 0;
  const tax = detail?.tax ?? 0;
  const payments = detail?.payments ?? [];
  const customerName = detail?.customer_name ?? sale.customer_name ?? null;

  const banner = (() => {
    if (!canPrint) {
      return { icon: "circle-alert", color: colors.muted, text: "لا تملك صلاحية الطباعة. الفاتورة محفوظة.", sub: null as string | null };
    }
    if (status === "printing") return { icon: "printer", color: colors.brandDark, text: "جارٍ طباعة الإيصال...", sub: null };
    if (status === "sent") return { icon: "circle-check", color: colors.green, text: "تم إرسال الإيصال للطابعة", sub: null };
    if (status === "unknown") return { icon: "triangle-alert", color: colors.amber, text: "لم نتأكد من الطباعة", sub: message };
    if (status === "failed") return { icon: "circle-alert", color: colors.red, text: "تعذرت الطباعة", sub: message };
    return { icon: "printer", color: colors.muted, text: "في انتظار الطباعة", sub: null };
  })();

  return (
    <View style={styles.root}>
      <AppBar title="تم حفظ الفاتورة" subtitle={`فاتورة رقم ${sale.number}`} onBack={onNew} />
      <ScrollView
        style={styles.flex}
        contentContainerStyle={styles.scrollContent}
        showsVerticalScrollIndicator={false}
      >
        <View style={styles.column}>
          <Card>
            <View style={styles.row}>
              <Icon name={banner.icon} size={22} color={banner.color} />
              <View style={styles.flex}>
                <AppText style={[styles.bannerText, { color: banner.color }]}>{banner.text}</AppText>
                {banner.sub ? <AppText style={styles.bannerSub}>{banner.sub}</AppText> : null}
                {status === "failed" || status === "unknown" ? (
                  <AppText style={styles.bannerSub}>الفاتورة محفوظة ولن تتكرر عند إعادة الطباعة.</AppText>
                ) : null}
              </View>
            </View>
          </Card>

          <Card>
            <View style={styles.row}>
              <Icon name="receipt" size={18} color={colors.brandDark} />
              <AppText style={styles.cardTitle}>{`فاتورة بيع #${sale.number}`}</AppText>
              {detail ? <AppText style={styles.meta}>{detail.invoice_date}</AppText> : null}
            </View>
            {detailFailed ? <AppText style={styles.meta}>تعذر تحميل تفاصيل الأصناف، لكن الفاتورة محفوظة.</AppText> : null}
            {detail ? (
              <View style={styles.items}>
                {detail.items.map((item) => (
                  <View key={item.id} style={styles.itemRow}>
                    <View style={styles.flex}>
                      <AppText style={styles.itemName}>{receiptItemName(item)}</AppText>
                      <AppText style={styles.meta}>
                        {item.qty > 1 ? `${item.qty} × ${formatEGP(item.unit_price)}` : formatEGP(item.unit_price)}
                      </AppText>
                      {item.imei ? <AppText style={styles.meta}>{`IMEI ${item.imei}`}</AppText> : null}
                    </View>
                    <AppText style={styles.itemTotal}>{formatEGP(item.line_total)}</AppText>
                  </View>
                ))}
              </View>
            ) : null}
            <View style={styles.divider} />
            {tax > 0 ? (
              <View style={styles.row}>
                <AppText style={[styles.label, styles.flex]}>الضريبة</AppText>
                <AppText style={styles.value}>{formatEGP(tax)}</AppText>
              </View>
            ) : null}
            <View style={styles.row}>
              <AppText style={[styles.totalLabel, styles.flex]}>الإجمالي</AppText>
              <AppText style={styles.totalValue}>{formatEGP(sale.total)}</AppText>
            </View>
            <View style={styles.row}>
              <AppText style={[styles.label, styles.flex]}>المدفوع</AppText>
              <AppText style={styles.value}>{formatEGP(paid)}</AppText>
            </View>
            <View style={styles.row}>
              <AppText style={[styles.label, styles.flex, owes ? styles.debt : null]}>
                {owes ? (customerName ? `باقي على ${customerName}` : "باقي عليه") : "المتبقي"}
              </AppText>
              <AppText style={[styles.value, owes ? styles.debt : null]}>{formatEGP(Math.max(0, remaining))}</AppText>
            </View>
          </Card>

          {payments.length > 0 ? (
            <Card>
              <View style={styles.row}>
                <Icon name="wallet" size={18} color={colors.brandDark} />
                <AppText style={styles.cardTitle}>طريقة الدفع</AppText>
              </View>
              {payments.map((p) => (
                <View key={p.account} style={styles.row}>
                  <AppText style={[styles.label, styles.flex]}>
                    {paymentAccountLabel({ code: p.account, name: p.name, type: p.type })}
                  </AppText>
                  <AppText style={styles.value}>{formatEGP(p.amount)}</AppText>
                </View>
              ))}
            </Card>
          ) : null}
        </View>
      </ScrollView>

      <View style={[styles.footer, { paddingBottom: insets.bottom + spacing.sm }]}>
        <View style={styles.column}>
          <Button
            label={printButtonLabel(status)}
            icon="printer"
            tone="secondary"
            onPress={() => void print()}
            loading={status === "printing"}
            disabled={!canPrint || status === "printing"}
          />
          <Button label="فاتورة جديدة" icon="plus" onPress={onNew} />
          <Button label="رجوع لقايمة الفواتير" icon="list" tone="quiet" onPress={onExit} />
        </View>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: colors.surface },
  flex: { flex: 1 },
  scrollContent: { padding: spacing.lg, paddingBottom: spacing.xxl },
  column: { width: "100%", maxWidth: 720, alignSelf: "center", gap: spacing.md },
  row: { flexDirection: "row", alignItems: "center", gap: spacing.sm },
  cardTitle: { flex: 1, color: colors.navy, fontSize: 15, fontWeight: "700" },
  bannerText: { fontSize: 15, fontWeight: "800" },
  bannerSub: { color: colors.muted, fontSize: 12 },
  items: { gap: spacing.sm },
  itemRow: { flexDirection: "row", alignItems: "flex-start", gap: spacing.md },
  itemName: { color: colors.navy, fontSize: 14, fontWeight: "700" },
  itemTotal: { color: colors.navy, fontSize: 14, fontWeight: "800" },
  meta: { color: colors.muted, fontSize: 12 },
  divider: { height: 1, backgroundColor: colors.lineSoft },
  label: { color: colors.muted, fontSize: 14, fontWeight: "600" },
  value: { color: colors.navy, fontSize: 15, fontWeight: "800" },
  totalLabel: { color: colors.navy, fontSize: 15, fontWeight: "700" },
  totalValue: { color: colors.brandDark, fontSize: 20, fontWeight: "800" },
  debt: { color: colors.red },
  footer: {
    paddingHorizontal: spacing.lg,
    paddingTop: spacing.sm,
    borderTopWidth: 1,
    borderTopColor: colors.line,
    backgroundColor: colors.surface,
  },
});
