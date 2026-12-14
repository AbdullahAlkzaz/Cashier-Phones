import { useCallback, useEffect, useRef, useState } from "react";
import { ScrollView, StyleSheet, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { formatEGP, paymentAccountLabel } from "@cashier/shared";
import { api, type SaleCreateResponse, type SaleDetail } from "../lib/api";
import { Icon } from "../components/Icon";
import { AppBar, AppText, Button, SectionHeader, StatusChip, colors } from "../components/ui";
import { usePermissions } from "../state/PermissionsProvider";
import { layout, radii, spacing, typeScale } from "../theme";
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
    if (status === "sent") return { icon: "circle-check", color: colors.green, text: "تم إرسال الأمر لطابور الطباعة", sub: null };
    if (status === "unknown") return { icon: "triangle-alert", color: colors.amber, text: "لم نتأكد من الطباعة", sub: message };
    if (status === "failed") return { icon: "circle-alert", color: colors.red, text: "تعذرت الطباعة", sub: message };
    return { icon: "printer", color: colors.muted, text: "في انتظار الطباعة", sub: null };
  })();

  return (
    <View style={styles.root}>
      <AppBar title="تم حفظ الفاتورة" onBack={onNew} />
      <ScrollView
        style={styles.flex}
        contentContainerStyle={styles.scrollContent}
        showsVerticalScrollIndicator={false}
      >
        <View style={styles.column}>
          <View style={styles.hero}>
            <View style={styles.heroHead}>
              <View style={styles.heroIcon}>
                <Icon name="circle-check" size={22} color={colors.green} />
              </View>
              <View style={styles.flex}>
                <AppText style={styles.heroTitle}>فاتورة بيع #{sale.number}</AppText>
                <AppText style={styles.heroMeta}>
                  {detail ? `${detail.invoice_date}${customerName ? ` · ${customerName}` : ""}` : "الفاتورة محفوظة"}
                </AppText>
              </View>
              {owes ? <StatusChip tone="low" label="باقي" /> : <StatusChip tone="available" label="مدفوعة" />}
            </View>
            <View style={styles.heroTotalRow}>
              <AppText style={styles.heroTotalLabel}>الإجمالي</AppText>
              <AppText
                style={styles.heroTotal}
                numberOfLines={1}
                adjustsFontSizeToFit
                minimumFontScale={0.65}
              >
                {formatEGP(sale.total)}
              </AppText>
            </View>
            <View style={styles.heroFoot}>
              <View style={styles.heroCell}>
                <AppText style={styles.heroCellLabel}>المدفوع</AppText>
                <AppText style={styles.heroCellValue} numberOfLines={1}>
                  {formatEGP(paid)}
                </AppText>
              </View>
              <View style={[styles.heroCell, styles.heroCellEnd]}>
                <AppText style={[styles.heroCellLabel, owes ? styles.debt : null]}>
                  {owes ? (customerName ? `باقي على ${customerName}` : "باقي عليه") : "المتبقي"}
                </AppText>
                <AppText style={[styles.heroCellValue, owes ? styles.debt : null]} numberOfLines={1}>
                  {formatEGP(Math.max(0, remaining))}
                </AppText>
              </View>
            </View>
          </View>

          <View style={styles.printRow}>
            <Icon name={banner.icon} size={18} color={banner.color} />
            <View style={styles.flex}>
              <AppText style={[styles.printText, { color: banner.color }]}>{banner.text}</AppText>
              {banner.sub ? <AppText style={styles.printSub}>{banner.sub}</AppText> : null}
              {status === "failed" || status === "unknown" ? (
                <AppText style={styles.printSub}>الفاتورة محفوظة ولن تتكرر عند إعادة الطباعة.</AppText>
              ) : null}
            </View>
            {canPrint && status !== "printing" ? (
              <Button label="طباعة" icon="printer" tone="secondary" onPress={() => void print()} />
            ) : null}
          </View>

          <View style={styles.section}>
            <View style={styles.sectionHead}>
              <SectionHeader title="الأصناف" />
            </View>
            {detailFailed ? (
              <AppText style={styles.sectionEmpty}>تعذر تحميل تفاصيل الأصناف، لكن الفاتورة محفوظة.</AppText>
            ) : detail ? (
              detail.items.map((item, index) => (
                <View
                  key={item.id}
                  style={[styles.itemRow, index === detail.items.length - 1 ? styles.rowLast : null]}
                >
                  <View style={styles.flex}>
                    <AppText style={styles.itemName} numberOfLines={2}>{receiptItemName(item)}</AppText>
                    <AppText style={styles.meta} numberOfLines={1}>
                      {item.qty > 1 ? `${item.qty} × ${formatEGP(item.unit_price)}` : formatEGP(item.unit_price)}
                      {item.imei ? ` · IMEI ${item.imei}` : ""}
                    </AppText>
                  </View>
                  <AppText style={styles.itemTotal}>{formatEGP(item.line_total)}</AppText>
                </View>
              ))
            ) : (
              <AppText style={styles.sectionEmpty}>جارٍ تحميل الأصناف...</AppText>
            )}
          </View>

          <View style={styles.section}>
            <View style={styles.sectionHead}>
              <SectionHeader title="الحساب" />
            </View>
            {tax > 0 ? (
              <View style={styles.line}>
                <AppText style={styles.lineLabel}>الضريبة</AppText>
                <AppText style={styles.lineValue}>{formatEGP(tax)}</AppText>
              </View>
            ) : null}
            <View style={styles.line}>
              <AppText style={styles.lineLabel}>المدفوع</AppText>
              <AppText style={styles.lineValue}>{formatEGP(paid)}</AppText>
            </View>
            <View style={[styles.line, styles.rowLast]}>
              <AppText style={[styles.lineLabel, owes ? styles.debt : null]}>
                {owes ? "الباقي" : "المتبقي"}
              </AppText>
              <AppText style={[styles.lineValue, owes ? styles.debt : null]}>
                {formatEGP(Math.max(0, remaining))}
              </AppText>
            </View>
          </View>

          {payments.length > 0 ? (
            <View style={styles.section}>
              <View style={styles.sectionHead}>
                <SectionHeader title="طريقة الدفع" />
              </View>
              {payments.map((p, index) => (
                <View
                  key={p.account}
                  style={[styles.line, index === payments.length - 1 ? styles.rowLast : null]}
                >
                  <AppText style={styles.lineLabel}>
                    {paymentAccountLabel({ code: p.account, name: p.name, type: p.type })}
                  </AppText>
                  <AppText style={styles.lineValue}>{formatEGP(p.amount)}</AppText>
                </View>
              ))}
            </View>
          ) : null}
        </View>
      </ScrollView>

      <View style={[styles.footer, { paddingBottom: insets.bottom + spacing.sm }]}>
        <View style={styles.column}>
          <Button label="فاتورة جديدة" icon="plus" onPress={onNew} />
          <Button label="رجوع لقايمة الفواتير" icon="list" tone="quiet" onPress={onExit} />
        </View>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: "transparent" },
  flex: { flex: 1 },
  scrollContent: { padding: spacing.lg, paddingBottom: spacing.xxl },
  column: { width: "100%", maxWidth: 720, alignSelf: "center", gap: spacing.md },
  hero: {
    backgroundColor: colors.white,
    borderWidth: 1,
    borderColor: colors.lineSoft,
    borderRadius: radii.input,
    padding: layout.cardPadding,
    gap: spacing.md,
  },
  heroHead: { flexDirection: "row", alignItems: "center", gap: spacing.md },
  heroIcon: {
    width: 40,
    height: 40,
    borderRadius: 12,
    backgroundColor: colors.greenSoft,
    alignItems: "center",
    justifyContent: "center",
  },
  heroTitle: { color: colors.navy, ...typeScale.section },
  heroMeta: { color: colors.muted, ...typeScale.secondary },
  heroTotalRow: { flexDirection: "row", alignItems: "flex-end", justifyContent: "space-between", gap: spacing.md },
  heroTotalLabel: { color: colors.muted, ...typeScale.label },
  heroTotal: { color: colors.navy, ...typeScale.header, fontSize: 28, lineHeight: 36 },
  heroFoot: {
    flexDirection: "row",
    alignItems: "flex-end",
    gap: spacing.md,
    borderTopWidth: 1,
    borderTopColor: colors.lineSoft,
    paddingTop: spacing.sm,
  },
  heroCell: { flex: 1, gap: 2 },
  heroCellEnd: { alignItems: "flex-end" },
  heroCellLabel: { color: colors.muted, ...typeScale.caption },
  heroCellValue: { color: colors.navy, ...typeScale.section },
  printRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: spacing.sm,
    backgroundColor: colors.white,
    borderWidth: 1,
    borderColor: colors.lineSoft,
    borderRadius: radii.input,
    paddingHorizontal: layout.cardPadding,
    paddingVertical: spacing.md,
  },
  printText: { ...typeScale.label },
  printSub: { color: colors.muted, ...typeScale.secondary },
  section: {
    backgroundColor: colors.white,
    borderWidth: 1,
    borderColor: colors.lineSoft,
    borderRadius: radii.input,
    overflow: "hidden",
  },
  sectionHead: { paddingHorizontal: layout.cardPadding, paddingTop: layout.cardPadding, paddingBottom: spacing.sm },
  sectionEmpty: { color: colors.muted, ...typeScale.secondary, paddingHorizontal: layout.cardPadding, paddingBottom: layout.cardPadding },
  itemRow: {
    flexDirection: "row",
    alignItems: "flex-start",
    gap: spacing.md,
    paddingHorizontal: layout.cardPadding,
    paddingVertical: spacing.md,
    borderTopWidth: 1,
    borderTopColor: colors.lineSoft,
    minHeight: 44,
  },
  itemName: { color: colors.navy, ...typeScale.label },
  itemTotal: { color: colors.navy, ...typeScale.label, fontWeight: "800" },
  meta: { color: colors.muted, ...typeScale.secondary },
  line: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: spacing.md,
    paddingHorizontal: layout.cardPadding,
    paddingVertical: spacing.md,
    borderTopWidth: 1,
    borderTopColor: colors.lineSoft,
    minHeight: 44,
  },
  rowLast: { borderBottomWidth: 0 },
  lineLabel: { color: colors.muted, ...typeScale.body, flexShrink: 1 },
  lineValue: { color: colors.navy, ...typeScale.label, fontWeight: "800" },
  debt: { color: colors.red },
  footer: {
    paddingHorizontal: spacing.lg,
    paddingTop: spacing.sm,
    borderTopWidth: 1,
    borderTopColor: colors.line,
    backgroundColor: colors.surface,
  },
});
