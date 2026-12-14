import { formatEGP } from "@cashier/shared";
import { useCallback, useEffect, useRef, useState } from "react";
import { BackHandler, Linking, Pressable, RefreshControl, StyleSheet, View } from "react-native";
import { Icon } from "../components/Icon";
import {
  AppBar,
  AppText,
  Button,
  Card,
  ErrorBanner,
  Field,
  FilterChips,
  LoadingState,
  Screen,
  SectionHeader,
  StatusChip,
  Stepper,
} from "../components/ui";
import { api, ApiError } from "../lib/api";
import { useAuth } from "../state/AuthProvider";
import { useFeedback } from "../ui/FeedbackProvider";
import { usePermissions } from "../state/PermissionsProvider";
import { colors, radii, spacing, typeScale } from "../theme";
import { telUrl, whatsappUrl } from "./contact";
import { DeliverSheet } from "./DeliverSheet";
import { DepositSheet } from "./DepositSheet";
import { EditDataSheet } from "./EditDataSheet";
import { LockCode } from "./LockCode";
import { PartsCard } from "./PartsCard";
import { PriceSheet } from "./PriceSheet";
import { RepairPrintCard } from "./RepairPrintCard";
import { useRepairPrint } from "./useRepairPrint";
import {
  agreedPrice,
  canSeeRepairMoney,
  detailPaid,
  formatDateTime,
  PAYMENT_LABEL,
  PRICE_REQUEST_LABEL,
  PROGRESS_STEPS,
  receivedAgoLabel,
  repairActionAllowed,
  technicianDisplayName,
  STATUS_LABEL,
  STATUS_TONE,
  type RepairDetail,
  type RepairPriceRequest,
} from "./logic";

function Line({ label, value }: { label: string; value: string }) {
  return (
    <View style={styles.line}>
      <AppText style={styles.muted}>{label}</AppText>
      <AppText style={styles.value}>{value}</AppText>
    </View>
  );
}

export function RepairDetails({
  id,
  onBack,
  initialDeposit = false,
  initialDeliver = false,
  justCreated = false,
}: {
  id: number;
  onBack: () => void;
  initialDeposit?: boolean;
  initialDeliver?: boolean;
  /** The ticket was taken in a moment ago: print the sticker now and the receipt after the deposit step. */
  justCreated?: boolean;
}) {
  const { handleError } = useAuth();
  const { can, isOwner } = usePermissions();
  const canSeeMoney = canSeeRepairMoney(isOwner, can);
  const mayDecidePrice = can("action.repair.decidePrice");
  const mayVoidPart = can("action.repair.voidPart");
  const canPrint = can("action.print.repair");
  const { confirm: confirmDialog } = useFeedback();

  const [ticket, setTicket] = useState<RepairDetail | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [version, setVersion] = useState(0);
  const [refreshing, setRefreshing] = useState(false);
  const [depositOpen, setDepositOpen] = useState(initialDeposit);
  const [deliverOpen, setDeliverOpen] = useState(false);
  const [editOpen, setEditOpen] = useState(false);
  const [priceOpen, setPriceOpen] = useState(false);
  const [statusBusy, setStatusBusy] = useState(false);
  const [decideBusyId, setDecideBusyId] = useState<number | null>(null);
  const [decideChannel, setDecideChannel] = useState<"phone" | "in_person" | "message">("phone");
  const [decideNote, setDecideNote] = useState("");
  const statusInFlight = useRef(false);
  const decideInFlight = useRef(false);

  const printer = useRepairPrint(id, canPrint);
  const { autoPrint } = printer;
  // Just taken in: the sticker prints at once; the receipt waits for the deposit step (saved or
  // skipped) so it shows what was really paid. Each prints once per ticket (see claimRepairAutoPrint).
  useEffect(() => {
    if (justCreated) autoPrint("sticker");
  }, [justCreated, autoPrint]);
  useEffect(() => {
    if (justCreated && !depositOpen) autoPrint("receipt");
  }, [justCreated, depositOpen, autoPrint]);

  const didAutoDeliver = useRef(false);
  useEffect(() => {
    if (!ticket || !initialDeliver || didAutoDeliver.current) return;
    didAutoDeliver.current = true;
    const pendingPrice = ticket.price_requests.some((r) => r.status === "pending");
    if (repairActionAllowed(ticket, "deliver") && !pendingPrice) setDeliverOpen(true);
  }, [ticket, initialDeliver]);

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
        if (view.action === "pairing" || view.action === "reenterKey" || view.action === "clearSession")
          return;
        setError(view.message);
      })
      .finally(() => {
        if (!cancelled) setRefreshing(false);
      });
    return () => {
      cancelled = true;
    };
  }, [id, version, handleError]);

  const reload = useCallback(() => {
    setRefreshing(true);
    setVersion((v) => v + 1);
  }, []);

  async function runStatus(next: "in_progress" | "ready") {
    if (statusInFlight.current || !ticket) return;
    statusInFlight.current = true;
    setStatusBusy(true);
    setError(null);
    try {
      const updated = await api.setRepairStatus(ticket.id, next);
      setTicket(updated);
    } catch (e) {
      if (e instanceof ApiError && (e.status === 0 || e.code === "TIMEOUT")) {
        setError("تعذر التأكد من تغيير الحالة. حدّث التذكرة قبل ما تعيد المحاولة.");
        reload();
      } else if (e instanceof ApiError && e.code === "REPAIR_ASSIGNED_TO_OTHER") {
        setError(e.messageAr || "التذكرة دي على فني تاني");
        reload();
      } else {
        const view = await handleError(e);
        if (view.action !== "pairing" && view.action !== "reenterKey" && view.action !== "clearSession")
          setError(view.message);
      }
    } finally {
      statusInFlight.current = false;
      setStatusBusy(false);
    }
  }

  async function confirmFinish() {
    const ok = await confirmDialog({
      title: "إنهاء الصيانة",
      message: "بعد الإنهاء مش هتقدر تضيف أو تلغي قطع. كمّل؟",
      confirmLabel: "إنهاء الصيانة",
      cancelLabel: "رجوع",
      tone: "danger",
    });
    if (ok) await runStatus("ready");
  }

  async function decidePending(request: RepairPriceRequest, decision: "approve" | "reject") {
    if (decideInFlight.current || !ticket) return;
    decideInFlight.current = true;
    setDecideBusyId(request.id);
    setError(null);
    try {
      const updated = await api.decideRepairPriceRequest(ticket.id, request.id, {
        decision,
        channel: decideChannel,
        ...(decideNote.trim() ? { note: decideNote.trim() } : {}),
      });
      setTicket(updated);
      setDecideNote("");
    } catch (e) {
      if (e instanceof ApiError && (e.status === 0 || e.code === "TIMEOUT")) {
        setError("تعذر التأكد من تسجيل رد العميل. حدّث التذكرة قبل ما تعيد المحاولة.");
        reload();
      } else if (e instanceof ApiError && e.code === "REPAIR_ASSIGNED_TO_OTHER") {
        setError(e.messageAr || "التذكرة دي على فني تاني");
        reload();
      } else {
        const view = await handleError(e);
        if (view.action !== "pairing" && view.action !== "reenterKey" && view.action !== "clearSession")
          setError(view.message);
      }
    } finally {
      decideInFlight.current = false;
      setDecideBusyId(null);
    }
  }

  if (!ticket) {
    return (
      <Screen header={<AppBar title="تذكرة" onBack={onBack} />}>
        {error ? (
          <>
            <ErrorBanner message={error} />
            <Button label="إعادة المحاولة" onPress={() => setVersion(version + 1)} />
          </>
        ) : (
          <LoadingState variant="details" />
        )}
      </Screen>
    );
  }

  const agreed = agreedPrice(ticket);
  const paid = detailPaid(ticket);
  const remaining = agreed === null ? null : Math.max(agreed - paid, 0);
  const pending = ticket.price_requests.find((request) => request.status === "pending") ?? null;
  const techName = technicianDisplayName(ticket);
  const showParts = isOwner || repairActionAllowed(ticket, "add_part") || mayVoidPart;
  const canEditData = repairActionAllowed(ticket, "edit");
  const canChangePrice = repairActionAllowed(ticket, "price_change") && !pending;
  const canDepositNow = repairActionAllowed(ticket, "deposit");
  const canDeliverNow = repairActionAllowed(ticket, "deliver") && !pending;

  const openLink = (url: string | null) => {
    if (!url) return;
    Linking.openURL(url).catch(() => setError("التطبيق المطلوب مش متاح على الجهاز ده"));
  };

  return (
    <Screen
      header={
        <AppBar
          title={`تذكرة صيانة #${ticket.number}`}
          onBack={onBack}
          actions={<StatusChip tone={STATUS_TONE[ticket.status]} label={STATUS_LABEL[ticket.status]} />}
        />
      }
      refreshControl={<RefreshControl refreshing={refreshing} onRefresh={reload} colors={[colors.brand]} />}
    >
      {error ? <ErrorBanner message={error} /> : null}

      {ticket.status === "cancelled" ? (
        <ErrorBanner message={`التذكرة ملغاة${ticket.cancel_reason ? ` — ${ticket.cancel_reason}` : ""}`} />
      ) : (
        <Card>
          <Stepper steps={PROGRESS_STEPS} currentKey={ticket.status} />
        </Card>
      )}

      {pending ? <ErrorBanner message="في طلب تعديل سعر بانتظار موافقة العميل" /> : null}
      {techName ? (
        <View style={styles.assignedBanner}>
          <Icon name="user" size={16} color={colors.amber} />
          <AppText style={styles.assignedBannerText}>على الجهاز: {techName}</AppText>
        </View>
      ) : null}

      <View style={styles.hero}>
        <View style={styles.heroHead}>
          <View style={styles.heroIcon}>
            <Icon name="wrench" size={20} color={colors.brand} />
          </View>
          <View style={styles.flex}>
            <AppText style={styles.heroName} numberOfLines={1}>
              {ticket.customer_name}
            </AppText>
            <AppText style={styles.heroMeta} numberOfLines={1}>
              {ticket.device_model} · {ticket.customer_phone}
            </AppText>
          </View>
          <AppText style={styles.heroAge} numberOfLines={1}>
            {receivedAgoLabel(ticket.received_at)}
          </AppText>
        </View>
        {canSeeMoney && agreed !== null && remaining !== null ? (
          <View style={styles.heroFoot}>
            <View style={styles.heroCell}>
              <AppText style={styles.heroCellLabel}>السعر المتفق</AppText>
              <AppText
                style={styles.heroCellValue}
                numberOfLines={1}
                adjustsFontSizeToFit
                minimumFontScale={0.7}
              >
                {formatEGP(agreed)}
              </AppText>
            </View>
            <View style={[styles.heroCell, styles.heroCellEnd]}>
              <AppText style={styles.heroCellLabel}>المتبقي على العميل</AppText>
              <AppText
                style={[styles.heroCellValue, remaining > 0 ? styles.remainingDue : styles.remainingPaid]}
                numberOfLines={1}
                adjustsFontSizeToFit
                minimumFontScale={0.7}
              >
                {remaining > 0 ? formatEGP(remaining) : "مدفوعة"}
              </AppText>
            </View>
          </View>
        ) : null}
      </View>

      <View style={styles.fault}>
        <Icon name="triangle-alert" size={22} color={colors.amber} />
        <View style={styles.faultText}>
          <AppText style={styles.faultLabel}>العطل</AppText>
          <AppText style={styles.faultValue}>{ticket.fault}</AppText>
        </View>
      </View>

      {(() => {
        const secondary: Array<{ key: string; label: string; icon: string; onPress: () => void }> = [];
        if (canDepositNow) secondary.push({ key: "deposit", label: "عربون", icon: "wallet", onPress: () => setDepositOpen(true) });
        if (canChangePrice) secondary.push({ key: "price", label: "تعديل السعر", icon: "banknote", onPress: () => setPriceOpen(true) });
        if (canEditData) secondary.push({ key: "edit", label: "تعديل البيانات", icon: "pencil-line", onPress: () => setEditOpen(true) });
        return secondary.length > 0 ? (
          <View style={styles.actionRow}>
            {secondary.map((action) => (
              <Pressable
                key={action.key}
                onPress={action.onPress}
                accessibilityRole="button"
                accessibilityLabel={action.label}
                style={({ pressed }) => [styles.actionTile, pressed ? styles.actionTilePressed : null]}
              >
                <Icon name={action.icon} size={18} color={colors.brand} />
                <AppText style={styles.actionTileLabel}>{action.label}</AppText>
              </Pressable>
            ))}
          </View>
        ) : null;
      })()}

      {repairActionAllowed(ticket, "start") ? (
        <Button label="بدء الصيانة" icon="wrench" loading={statusBusy} onPress={() => void runStatus("in_progress")} />
      ) : null}
      {repairActionAllowed(ticket, "finish") ? (
        <Button
          label="إنهاء الصيانة"
          icon="circle-check"
          tone="confirm"
          loading={statusBusy}
          onPress={confirmFinish}
        />
      ) : null}
      {canDeliverNow ? (
        <Button
          label="تسليم للعميل"
          icon="package-check"
          tone="confirm"
          onPress={() => setDeliverOpen(true)}
        />
      ) : null}

      {canSeeMoney ? (
        <Card>
          <SectionHeader title="الحساب" />
          <Line label="التقدير" value={ticket.estimated_price === null ? "—" : formatEGP(ticket.estimated_price)} />
          <Line label="السعر النهائي" value={ticket.final_price === null ? "—" : formatEGP(ticket.final_price)} />
          <Line
            label={ticket.status === "received" || ticket.status === "in_progress" || ticket.status === "ready" ? "العربون المحتجز" : "العربون"}
            value={formatEGP(ticket.deposits_paid)}
          />
          {ticket.final_paid > 0 ? <Line label="المدفوع عند التسليم" value={formatEGP(ticket.final_paid)} /> : null}
          {ticket.refunded > 0 ? <Line label="المُرجَع" value={formatEGP(ticket.refunded)} /> : null}
          <Line label="سعر القطع للعميل" value={formatEGP(ticket.parts_price)} />
          {ticket.status !== "cancelled" && remaining !== null ? (
            <View style={styles.remainingBox}>
              <AppText style={styles.remainingLabel}>المتبقي على العميل</AppText>
              <AppText style={remaining > 0 ? styles.remainingDue : styles.remainingPaid}>
                {remaining > 0 ? formatEGP(remaining) : "مدفوعة بالكامل"}
              </AppText>
            </View>
          ) : null}
          {isOwner && ticket.parts_cost !== undefined ? <Line label="تكلفة القطع (للمالك)" value={formatEGP(ticket.parts_cost)} /> : null}
          {isOwner && typeof ticket.profit === "number" ? <Line label="الربح (للمالك)" value={formatEGP(ticket.profit)} /> : null}
          {isOwner && typeof ticket.profit !== "number" && ticket.final_price === null ? <Line label="الربح (للمالك)" value="بعد تحديد السعر النهائي" /> : null}
        </Card>
      ) : null}

      <Card>
        <SectionHeader title="بيانات الجهاز والعميل" />
        <Line label="العميل" value={ticket.customer_name} />
        <View style={styles.line}>
          <AppText style={styles.muted}>التليفون</AppText>
          <View style={styles.phoneRow}>
            <AppText style={styles.value}>{ticket.customer_phone}</AppText>
            <Pressable
              onPress={() => openLink(telUrl(ticket.customer_phone))}
              accessibilityRole="button"
              accessibilityLabel={`اتصال بـ ${ticket.customer_name}`}
              hitSlop={6}
              style={styles.contactButton}
            >
              <Icon name="phone" size={16} color={colors.brand} />
            </Pressable>
            <Pressable
              onPress={() => openLink(whatsappUrl(ticket.customer_phone))}
              accessibilityRole="button"
              accessibilityLabel={`واتساب ${ticket.customer_name}`}
              hitSlop={6}
              style={[styles.contactButton, styles.whatsappButton]}
            >
              <Icon name="message-circle" size={16} color={colors.green} />
            </Pressable>
          </View>
        </View>
        <Line label="الجهاز" value={ticket.device_model} />
        {ticket.accessories ? <Line label="الملحقات" value={ticket.accessories} /> : null}
        {ticket.notes ? <Line label="ملاحظات" value={ticket.notes} /> : null}
        {techName ? <Line label="الفني المسؤول" value={techName} /> : null}
        <Line label="الاستلام" value={formatDateTime(ticket.received_at)} />
        {ticket.ready_at ? <Line label="جاهز" value={formatDateTime(ticket.ready_at)} /> : null}
        {ticket.delivered_at ? <Line label="التسليم" value={formatDateTime(ticket.delivered_at)} /> : null}
        {ticket.cancelled_at ? <Line label="الإلغاء" value={formatDateTime(ticket.cancelled_at)} /> : null}
        <LockCode ticket={ticket} />
      </Card>

      {showParts ? (
        <PartsCard
          ticket={ticket}
          canSeeMoney={canSeeMoney}
          isOwner={isOwner}
          canAdd={repairActionAllowed(ticket, "add_part")}
          canVoid={mayVoidPart}
          onChanged={setTicket}
        />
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
            <View key={request.id} style={styles.requestItem}>
              <AppText style={styles.name}>
                السعر الجديد: {formatEGP(request.new_price)} · {PRICE_REQUEST_LABEL[request.status]}
              </AppText>
              <AppText style={styles.muted}>{request.reason}</AppText>
              {request.status === "pending" && mayDecidePrice ? (
                <View style={styles.requestActions}>
                  <AppText style={styles.muted}>طريقة الموافقة</AppText>
                  <FilterChips
                    items={[
                      { key: "phone", label: "اتصال تليفوني" },
                      { key: "in_person", label: "حضوري" },
                      { key: "message", label: "رسالة" },
                    ]}
                    selected={decideChannel}
                    onSelect={(key) => setDecideChannel(key as "phone" | "in_person" | "message")}
                  />
                  <Field
                    label="ملاحظة (اختياري)"
                    value={decideNote}
                    onChangeText={setDecideNote}
                    maxLength={300}
                  />
                  <Button
                    label="وافق العميل"
                    tone="confirm"
                    loading={decideBusyId === request.id}
                    disabled={decideBusyId !== null}
                    onPress={() => void decidePending(request, "approve")}
                  />
                  <Button
                    label="رفض العميل"
                    tone="secondary"
                    disabled={decideBusyId !== null}
                    onPress={() => void decidePending(request, "reject")}
                  />
                </View>
              ) : null}
            </View>
          ))}
        </Card>
      ) : null}

      {canPrint ? <RepairPrintCard printer={printer} /> : null}

      <DeliverSheet
        ticket={ticket}
        visible={deliverOpen}
        onClose={() => setDeliverOpen(false)}
        onUncertain={reload}
        onDone={(updated) => {
          setTicket(updated);
          setDeliverOpen(false);
          // The server prints the delivery receipt (title by status). Once; reprint stays in the print card.
          printer.autoPrintAgain("receipt");
        }}
      />

      <DepositSheet
        ticket={ticket}
        visible={depositOpen}
        onClose={() => setDepositOpen(false)}
        onDone={(updated) => {
          setTicket(updated);
          setDepositOpen(false);
        }}
      />

      <EditDataSheet
        ticket={ticket}
        visible={editOpen}
        onClose={() => setEditOpen(false)}
        onSaved={(updated) => {
          setTicket(updated);
          setEditOpen(false);
        }}
      />

      <PriceSheet
        ticket={ticket}
        visible={priceOpen}
        mayDecide={mayDecidePrice}
        onClose={() => setPriceOpen(false)}
        onUncertain={reload}
        onChanged={(updated) => {
          setTicket(updated);
          setPriceOpen(false);
        }}
      />
    </Screen>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  hero: {
    backgroundColor: colors.white,
    borderWidth: 1,
    borderColor: colors.lineSoft,
    borderRadius: radii.input,
    padding: spacing.lg,
    gap: spacing.md,
  },
  heroHead: { flexDirection: "row", alignItems: "center", gap: spacing.md },
  heroIcon: {
    width: 40,
    height: 40,
    borderRadius: 12,
    backgroundColor: colors.brandSoft,
    alignItems: "center",
    justifyContent: "center",
  },
  heroName: { color: colors.navy, ...typeScale.title },
  heroMeta: { color: colors.muted, ...typeScale.secondary },
  heroAge: { color: colors.muted, ...typeScale.caption, flexShrink: 1 },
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
  heroCellValue: { color: colors.navy, ...typeScale.header },
  assignedBanner: {
    flexDirection: "row",
    alignItems: "center",
    gap: spacing.sm,
    backgroundColor: colors.amberSoft ?? colors.brandSoft,
    borderRadius: radii.card,
    borderWidth: 1,
    borderColor: colors.amber,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
  },
  assignedBannerText: { color: colors.amber, ...typeScale.label, flex: 1 },
  fault: {
    flexDirection: "row",
    alignItems: "center",
    gap: spacing.md,
    padding: spacing.lg,
    borderRadius: radii.card,
    borderWidth: 1,
    borderColor: colors.amberBorder,
    backgroundColor: colors.amberSoft,
  },
  faultText: { flex: 1, gap: 2 },
  faultLabel: { color: colors.amber, ...typeScale.caption },
  faultValue: { color: colors.navy, ...typeScale.section },
  actionRow: { flexDirection: "row", gap: spacing.sm },
  actionTile: {
    flex: 1,
    minHeight: 64,
    borderRadius: radii.input,
    backgroundColor: colors.white,
    borderWidth: 1,
    borderColor: colors.line,
    alignItems: "center",
    justifyContent: "center",
    gap: spacing.xs,
    paddingVertical: spacing.sm,
    paddingHorizontal: spacing.xs,
  },
  actionTilePressed: { opacity: 0.85, backgroundColor: colors.brandSoft },
  actionTileLabel: { color: colors.brandDark, ...typeScale.label, textAlign: "center" },
  line: { flexDirection: "row", justifyContent: "space-between", gap: spacing.md },
  muted: { color: colors.muted, ...typeScale.secondary },
  value: { color: colors.text, ...typeScale.label, flexShrink: 1 },
  phoneRow: { flexDirection: "row", alignItems: "center", gap: spacing.sm, flexShrink: 1 },
  contactButton: {
    width: 44,
    height: 44,
    borderRadius: 12,
    backgroundColor: colors.brandSoft,
    alignItems: "center",
    justifyContent: "center",
  },
  whatsappButton: { backgroundColor: colors.greenSoft },
  remainingBox: {
    marginTop: spacing.sm,
    paddingTop: spacing.md,
    borderTopWidth: 1,
    borderTopColor: colors.lineSoft,
    gap: spacing.xs,
  },
  remainingLabel: { color: colors.muted, ...typeScale.label },
  remainingDue: { color: colors.red },
  remainingPaid: { color: colors.green },
  requestItem: {
    gap: spacing.xs,
    paddingVertical: spacing.md,
    borderTopWidth: 1,
    borderTopColor: colors.lineSoft,
  },
  requestActions: { gap: spacing.sm, marginTop: spacing.xs },
  name: { color: colors.text, ...typeScale.label },
});
