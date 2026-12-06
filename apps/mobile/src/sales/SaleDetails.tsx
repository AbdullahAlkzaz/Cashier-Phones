import { formatEGP } from "@cashier/shared";
import { useEffect, useState } from "react";
import { BackHandler, StyleSheet, View } from "react-native";
import {
  AppBar,
  AppText,
  Button,
  Card,
  ErrorBanner,
  LoadingState,
  Screen,
  SectionHeader,
  StatusChip,
} from "../components/ui";
import { api, type SaleDetail } from "../lib/api";
import { useAuth } from "../state/AuthProvider";
import { colors, spacing, typeScale } from "../theme";
import { customerLabel, invoiceChips, invoiceDay, paymentChip, saleItemName } from "./invoices";

function Line({ label, value, tone }: { label: string; value: string; tone?: "red" | "green" }) {
  return (
    <View style={styles.line}>
      <AppText style={styles.muted}>{label}</AppText>
      <AppText style={[styles.value, tone === "red" ? styles.red : null, tone === "green" ? styles.green : null]}>
        {value}
      </AppText>
    </View>
  );
}

export function SaleDetails({ id, onBack }: { id: number; onBack: () => void }) {
  const { handleError } = useAuth();
  const [sale, setSale] = useState<SaleDetail | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [version, setVersion] = useState(0);

  useEffect(() => {
    const subscription = BackHandler.addEventListener("hardwareBackPress", () => {
      onBack();
      return true;
    });
    return () => subscription.remove();
  }, [onBack]);

  useEffect(() => {
    let cancelled = false;
    setError(null);
    api
      .getSale(id)
      .then((result) => {
        if (!cancelled) setSale(result);
      })
      .catch(async (apiError) => {
        const view = await handleError(apiError);
        if (cancelled) return;
        if (view.action === "pairing" || view.action === "reenterKey" || view.action === "clearSession")
          return;
        setError(view.message);
      });
    return () => {
      cancelled = true;
    };
  }, [id, version, handleError]);

  if (!sale) {
    return (
      <Screen header={<AppBar title="الفاتورة" onBack={onBack} />}>
        {error ? (
          <>
            <ErrorBanner message={error} />
            <Button label="إعادة المحاولة" onPress={() => setVersion(version + 1)} />
          </>
        ) : (
          <LoadingState label="جارٍ تحميل الفاتورة..." />
        )}
      </Screen>
    );
  }

  const chips = invoiceChips(sale);
  const pay = paymentChip(sale.payment_status);
  const items = sale.items ?? [];
  const payments = sale.payments ?? [];

  return (
    <Screen
      header={
        <AppBar
          title={`فاتورة رقم ${sale.number}`}
          subtitle={invoiceDay(sale.invoice_date)}
          onBack={onBack}
          actions={
            <>
              {chips.map((chip) => (
                <StatusChip key={chip.label} tone={chip.tone} label={chip.label} />
              ))}
              {pay && chips.length === 0 ? <StatusChip tone={pay.tone} label={pay.label} /> : null}
            </>
          }
        />
      }
    >
      {error ? <ErrorBanner message={error} /> : null}

      <Card>
        <SectionHeader title="الحساب" />
        <Line label="الإجمالي" value={formatEGP(sale.total)} />
        {typeof sale.paid === "number" ? <Line label="المدفوع" value={formatEGP(sale.paid)} /> : null}
        {typeof sale.remaining === "number" ? (
          <Line
            label={sale.remaining > 0 ? "باقي عليه" : "المتبقي"}
            value={formatEGP(sale.remaining)}
            tone={sale.remaining > 0 ? "red" : undefined}
          />
        ) : null}
        {sale.returned_total > 0 ? <Line label="المرتجع" value={formatEGP(sale.returned_total)} /> : null}
      </Card>

      <Card>
        <SectionHeader title="العميل" />
        <Line label="الاسم" value={customerLabel(sale.customer_name)} />
        {sale.customer_phone ? <Line label="التليفون" value={sale.customer_phone} /> : null}
        {sale.seller_name ? <Line label="البائع" value={sale.seller_name} /> : null}
      </Card>

      <Card>
        <SectionHeader title={`الأصناف (${items.length})`} />
        {items.map((item) => (
          <View key={item.id} style={styles.item}>
            <View style={styles.itemLine}>
              <AppText style={styles.name} numberOfLines={2}>
                {saleItemName(item)}
              </AppText>
              <AppText style={styles.value}>{formatEGP(item.line_total)}</AppText>
            </View>
            <AppText style={styles.muted}>
              {item.qty} × {formatEGP(item.unit_price)}
              {item.imei ? ` · IMEI ${item.imei}` : ""}
            </AppText>
          </View>
        ))}
      </Card>

      {payments.length > 0 ? (
        <Card>
          <SectionHeader title="المدفوعات" />
          {payments.map((payment, index) => (
            <Line key={`${payment.account}-${index}`} label={payment.name} value={formatEGP(payment.amount)} />
          ))}
        </Card>
      ) : null}

      <Button label="تحديث" tone="secondary" onPress={() => setVersion(version + 1)} />
    </Screen>
  );
}

const styles = StyleSheet.create({
  line: { flexDirection: "row", justifyContent: "space-between", alignItems: "flex-start", gap: spacing.md },
  muted: { color: colors.muted, ...typeScale.secondary },
  value: { color: colors.text, ...typeScale.body, flexShrink: 1 },
  red: { color: colors.red, fontWeight: "700" },
  green: { color: colors.green, fontWeight: "700" },
  item: { gap: 2, paddingVertical: spacing.xs },
  itemLine: { flexDirection: "row", justifyContent: "space-between", gap: spacing.md },
  name: { flex: 1, color: colors.text, ...typeScale.label },
});
