import { formatEGP } from "@cashier/shared";
import { useEffect, useState } from "react";
import { BackHandler, Linking, StyleSheet, View } from "react-native";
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
  Stepper,
} from "../components/ui";
import { api } from "../lib/api";
import { useAuth } from "../state/AuthProvider";
import { usePermissions } from "../state/PermissionsProvider";
import { colors, spacing, typeScale } from "../theme";
import { DepositSheet } from "./DepositSheet";
import { LockCode } from "./LockCode";
import {
  agreedPrice,
  canAcceptDeposit,
  canSeeRepairMoney,
  detailPaid,
  formatDateTime,
  PAYMENT_LABEL,
  PRICE_REQUEST_LABEL,
  PROGRESS_STEPS,
  receivedAgoLabel,
  STATUS_LABEL,
  STATUS_TONE,
  type RepairDetail,
  type RepairPart,
} from "./logic";

function Line({ label, value }: { label: string; value: string }) {
  return (
    <View style={styles.line}>
      <AppText style={styles.muted}>{label}</AppText>
      <AppText style={styles.value}>{value}</AppText>
    </View>
  );
}

function partName(part: RepairPart): string {
  const name = part.product_name ?? part.description ?? "—";
  const notes = [
    part.source === "customer" ? "من العميل" : null,
    part.source === "external" ? "من الخارج" : null,
    part.voided_at ? "مُرجعة" : null,
  ].filter(Boolean);
  return notes.length ? `${name} (${notes.join("، ")})` : name;
}

export function RepairDetails({
  id,
  onBack,
  initialDeposit = false,
}: {
  id: number;
  onBack: () => void;
  initialDeposit?: boolean;
}) {
  const { handleError } = useAuth();
  const { can, isOwner } = usePermissions();
  const canSeeMoney = canSeeRepairMoney(isOwner, can);
  const showParts = isOwner || can("action.repair.addPart") || can("action.repair.voidPart");
  const [ticket, setTicket] = useState<RepairDetail | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [version, setVersion] = useState(0);
  const [depositOpen, setDepositOpen] = useState(
    initialDeposit && can("action.repair.collectPayment"),
  );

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
      .getRepair(id)
      .then((result) => {
        if (!cancelled) setTicket(result);
      })
      .catch(async (apiError) => {
        const view = await handleError(apiError);
        if (cancelled) return;
        if (
          view.action === "pairing" ||
          view.action === "reenterKey" ||
          view.action === "clearSession"
        )
          return;
        setError(view.message);
      });
    return () => {
      cancelled = true;
    };
  }, [id, version, handleError]);

  if (!ticket) {
    return (
      <Screen header={<AppBar title="تذكرة" onBack={onBack} />}>
        {error ? (
          <>
            <ErrorBanner message={error} />
            <Button label="إعادة المحاولة" onPress={() => setVersion(version + 1)} />
          </>
        ) : (
          <LoadingState label="جارٍ تحميل التذكرة..." />
        )}
      </Screen>
    );
  }

  const agreed = agreedPrice(ticket);
  const paid = detailPaid(ticket);
  const pending = ticket.price_requests.some((request) => request.status === "pending");

  return (
    <Screen
      header={
        <AppBar
          title={`تذكرة رقم ${ticket.number}`}
          subtitle={receivedAgoLabel(ticket.received_at)}
          onBack={onBack}
          actions={
            <StatusChip tone={STATUS_TONE[ticket.status]} label={STATUS_LABEL[ticket.status]} />
          }
        />
      }
    >
      {error ? <ErrorBanner message={error} /> : null}
      {ticket.status === "cancelled" ? (
        <ErrorBanner
          message={`التذكرة ملغاة${ticket.cancel_reason ? ` — ${ticket.cancel_reason}` : ""}`}
        />
      ) : (
        <Stepper steps={PROGRESS_STEPS} currentKey={ticket.status} />
      )}
      {pending ? <ErrorBanner message="في طلب تعديل سعر بانتظار موافقة العميل" /> : null}

      {can("action.repair.collectPayment") && canAcceptDeposit(ticket.status) ? (
        <Button label="تسجيل عربون" tone="confirm" onPress={() => setDepositOpen(true)} />
      ) : null}

      <Card>
        <SectionHeader title="العميل" />
        <Line label="الاسم" value={ticket.customer_name} />
        <Line label="التليفون" value={ticket.customer_phone} />
        <Button
          label="اتصال بالعميل"
          tone="secondary"
          onPress={() =>
            Linking.openURL(`tel:${ticket.customer_phone}`).catch(() =>
              setError("تعذر فتح الاتصال على هذا الجهاز"),
            )
          }
        />
      </Card>

      <Card>
        <SectionHeader title="الجهاز" />
        <Line label="الموديل" value={ticket.device_model} />
        <Line label="العطل" value={ticket.fault} />
        {ticket.accessories ? <Line label="الملحقات" value={ticket.accessories} /> : null}
        {ticket.notes ? <Line label="ملاحظات" value={ticket.notes} /> : null}
        <LockCode ticket={ticket} />
      </Card>

      {canSeeMoney ? (
        <Card>
          <SectionHeader title="الحساب" />
          <Line
            label={ticket.final_price !== null ? "السعر النهائي" : "السعر التقديري"}
            value={agreed === null ? "لم يحدد" : formatEGP(agreed)}
          />
          <Line label="المدفوع" value={formatEGP(paid)} />
          {ticket.status !== "cancelled" && agreed !== null ? (
            <Line label="المتبقي" value={formatEGP(Math.max(agreed - paid, 0))} />
          ) : null}
          {isOwner && ticket.parts_cost !== undefined ? (
            <Line label="تكلفة القطع" value={formatEGP(ticket.parts_cost)} />
          ) : null}
          {isOwner && typeof ticket.profit === "number" ? (
            <Line label="الربح" value={formatEGP(ticket.profit)} />
          ) : null}
        </Card>
      ) : null}

      {showParts ? (
        <Card>
          <SectionHeader title="القطع المستخدمة" />
          {ticket.parts.length === 0 ? (
            <AppText style={styles.muted}>لا توجد قطع على هذه التذكرة</AppText>
          ) : (
            ticket.parts.map((part) => (
              <View key={part.id} style={styles.item}>
                <AppText style={[styles.name, part.voided_at ? styles.voided : null]}>
                  {partName(part)}
                </AppText>
                <AppText style={styles.muted}>
                  الكمية: {part.qty}
                  {canSeeMoney ? ` · الإجمالي: ${formatEGP(part.unit_price * part.qty)}` : ""}
                </AppText>
              </View>
            ))
          )}
        </Card>
      ) : null}

      {canSeeMoney ? (
        <Card>
          <SectionHeader title="سجل الدفعات" />
          {ticket.payments.length === 0 ? (
            <AppText style={styles.muted}>لا توجد دفعات على هذه التذكرة</AppText>
          ) : (
            ticket.payments.map((payment) => (
              <Line
                key={payment.id}
                label={`${PAYMENT_LABEL[payment.type]} · ${formatDateTime(payment.paid_at)}`}
                value={formatEGP(payment.amount)}
              />
            ))
          )}
        </Card>
      ) : null}

      {canSeeMoney && ticket.price_requests.length > 0 ? (
        <Card>
          <SectionHeader title="طلبات تعديل السعر" />
          {ticket.price_requests.map((request) => (
            <View key={request.id} style={styles.item}>
              <AppText style={styles.name}>
                السعر الجديد: {formatEGP(request.new_price)} · {PRICE_REQUEST_LABEL[request.status]}
              </AppText>
              <AppText style={styles.muted}>{request.reason}</AppText>
            </View>
          ))}
        </Card>
      ) : null}

      <Card>
        <SectionHeader title="المواعيد" />
        <Line label="الاستلام" value={formatDateTime(ticket.received_at)} />
        {ticket.ready_at ? <Line label="جاهز" value={formatDateTime(ticket.ready_at)} /> : null}
        {ticket.delivered_at ? (
          <Line label="التسليم" value={formatDateTime(ticket.delivered_at)} />
        ) : null}
        {ticket.cancelled_at ? (
          <Line label="الإلغاء" value={formatDateTime(ticket.cancelled_at)} />
        ) : null}
      </Card>

      <Button label="تحديث" tone="secondary" onPress={() => setVersion(version + 1)} />

      <DepositSheet
        ticket={ticket}
        visible={depositOpen}
        onClose={() => setDepositOpen(false)}
        onDone={(updated) => {
          setTicket(updated);
          setDepositOpen(false);
        }}
      />
    </Screen>
  );
}

const styles = StyleSheet.create({
  line: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "flex-start",
    gap: spacing.md,
  },
  muted: { color: colors.muted, ...typeScale.secondary },
  value: { color: colors.text, ...typeScale.body, flexShrink: 1 },
  item: { gap: spacing.xs },
  name: { color: colors.text, ...typeScale.body },
  voided: { color: colors.muted, textDecorationLine: "line-through" },
  back: { flexDirection: "row", alignItems: "center", gap: 6, alignSelf: "flex-start" },
  backText: { color: colors.brand, ...typeScale.label },
});
