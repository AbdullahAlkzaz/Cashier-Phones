import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Pressable, ScrollView, StyleSheet, View } from "react-native";
import { formatEGP } from "@cashier/shared";
import {
  supplierOverdueAlertSchema,
  supplierPaymentCreateSchema,
  supplierScheduleCancelSchema,
  supplierScheduleCreateSchema,
  supplierScheduleListSchema,
  supplierSchedulePostponeSchema,
  supplierScheduleUpdateSchema,
  supplierStatementSchema,
  type SupplierOverdueAlert,
  type SupplierScheduleRow,
  type SupplierStatement,
} from "@cashier/shared";
import {
  AppBar,
  AppText,
  BottomSheet,
  Button,
  Card,
  EmptyState,
  ErrorBanner,
  Field,
  FilterChips,
  LoadingState,
  SectionHeader,
  StatusChip,
} from "../components/ui";
import { useHideTabBar } from "../navigation/TabBarVisibility";
import { api, ApiError, type PaymentMethod } from "../lib/api";
import { invalidateCache } from "../lib/memoryCache";
import { normalizeCode } from "../sales/scanMatch";
import { useFeedback } from "../ui/FeedbackProvider";
import { usePermissions } from "../state/PermissionsProvider";
import { colors, layout, radii, spacing, typeScale } from "../theme";
import {
  buildSupplierPaymentBody,
  buildSupplierScheduleCancelBody,
  buildSupplierScheduleCreateBody,
  buildSupplierSchedulePostponeBody,
  buildSupplierScheduleUpdateBody,
  buildSupplierStatusBody,
  canShowSupplierPayAction,
  canShowSupplierScheduleManageAction,
  canShowSupplierStatusAction,
  createSupplierPaymentKeys,
  isCommittedSupplierPaymentResponse,
  isSupplierPaymentPlanMismatch,
  parseSupplierCategories,
  resolveSupplierDetailTab,
  rotateSupplierPaymentKeysAfterMismatch,
  rotateSupplierPaymentKeysAfterSuccess,
  supplierActiveChip,
  supplierBalanceLabel,
  supplierDeactivationBalanceWarning,
  supplierIsActive,
  supplierPayDisabledReason,
  supplierPaymentErrorMessage,
  supplierScheduleStatusLabel,
  supplierStatementStatusLabel,
  supplierStatementTypeLabel,
  supplierStatusAction,
  supplierStatusActionLabel,
  supplierStatusActionTone,
  SUPPLIER_CATEGORY_OPTIONS,
  SUPPLIER_DETAIL_TABS,
  visibleSupplierDetailTabs,
  visibleStatementLines,
  validateSupplierStatementDateRange,
  resolveSupplierStatementDateRange,
  type SupplierDetailTab,
  type SupplierListRow,
  type SupplierPaymentKeys,
  type SupplierStatementDatePreset,
} from "./logic";

type StatementLine = SupplierStatement["lines"][number];
type StatementInvoice = SupplierStatement["invoices"][number];

function asRecord(v: unknown): Record<string, unknown> | null {
  return v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : null;
}

function safeParseStatement(raw: unknown): SupplierStatement | null {
  const parsed = supplierStatementSchema.safeParse(raw);
  if (parsed.success) return parsed.data;
  // Safe fallback for older/partial shape: keep required fields only.
  const r = asRecord(raw);
  if (!r) return null;
  const supplier = asRecord(r.supplier);
  const cards = asRecord(r.cards);
  if (!supplier || typeof supplier.id !== "number" || typeof supplier.name !== "string" || !cards) return null;
  const invoicesRaw = Array.isArray(r.invoices) ? r.invoices : [];
  const linesRaw = Array.isArray(r.lines) ? r.lines : [];
  const invoices: StatementInvoice[] = [];
  for (const it of invoicesRaw) {
    const o = asRecord(it);
    if (!o) continue;
    if ([o.id, o.number, o.total, o.paid, o.returned, o.remaining].some((x) => typeof x !== "number") || typeof o.invoice_date !== "string") continue;
    invoices.push({ id: o.id as number, number: o.number as number, invoice_date: o.invoice_date as string, total: o.total as number, paid: o.paid as number, returned: o.returned as number, remaining: o.remaining as number });
  }
  const lines: StatementLine[] = [];
  for (const it of linesRaw) {
    const p = supplierStatementSchema.shape.lines.element.safeParse(it);
    if (p.success) lines.push(p.data);
  }
  const n = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : 0);
  return {
    supplier: { id: supplier.id, name: supplier.name },
    invoices,
    total_remaining: n(r.total_remaining),
    lines,
    cards: { purchases: n(cards.purchases), returns: n(cards.returns), paid: n(cards.paid), remaining: n(cards.remaining) },
  };
}

function safeParseSchedule(raw: unknown): SupplierScheduleRow[] {
  const parsed = supplierScheduleListSchema.safeParse(raw);
  if (parsed.success) return parsed.data;
  if (!Array.isArray(raw)) return [];
  const out: SupplierScheduleRow[] = [];
  for (const item of raw) {
    const p = supplierScheduleListSchema.element.safeParse(item);
    if (p.success) out.push(p.data);
  }
  return out;
}

function safeParseOverdue(raw: unknown): SupplierOverdueAlert | null {
  const parsed = supplierOverdueAlertSchema.safeParse(raw);
  return parsed.success ? parsed.data : null;
}

type PaymentPlan = { allocations: Array<{ doc_id: number; doc_type?: string; number?: number; invoice_number?: number; date?: string; amount: number }>; warning?: { code: string; message_ar: string } };

function asPaymentPlan(raw: unknown): PaymentPlan | null {
  const r = asRecord(raw);
  if (!r || !Array.isArray(r.allocations)) return null;
  const allocations: PaymentPlan["allocations"] = [];
  for (const a of r.allocations) {
    const o = asRecord(a);
    if (!o || typeof o.doc_id !== "number" || typeof o.amount !== "number") continue;
    allocations.push({
      doc_id: o.doc_id,
      doc_type: typeof o.doc_type === "string" ? o.doc_type : undefined,
      number: typeof o.number === "number" ? o.number : undefined,
      invoice_number: typeof o.invoice_number === "number" ? o.invoice_number : undefined,
      date: typeof o.date === "string" ? o.date : undefined,
      amount: o.amount,
    });
  }
  const w = asRecord(r.warning);
  return { allocations, ...(w && typeof w.code === "string" && typeof w.message_ar === "string" ? { warning: { code: w.code, message_ar: w.message_ar } } : {}) };
}

function piastersFromEgpInput(text: string): number | null {
  const normalized = text.trim().replace(/[^\d.]/g, "");
  if (!normalized) return null;
  const n = Number(normalized);
  if (!Number.isFinite(n) || n < 0) return null;
  return Math.round(n * 100);
}

function todayIso(): string {
  const d = new Date();
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

export function SupplierDetailsScreen({
  supplier,
  showBalance,
  canManage,
  onBack,
  onEdit,
  onChanged,
}: {
  supplier: SupplierListRow;
  showBalance: boolean;
  canManage: boolean;
  onBack: () => void;
  onEdit: () => void;
  onChanged: () => void;
}) {
  useHideTabBar(true);
  const { confirm: confirmDialog, toast } = useFeedback();
  const { can } = usePermissions();
  const [row, setRow] = useState<SupplierListRow>(supplier);
  const [statusSaving, setStatusSaving] = useState(false);
  const [statusError, setStatusError] = useState<string | null>(null);

  const tabs = useMemo(() => visibleSupplierDetailTabs(can), [can]);
  const [tab, setTab] = useState<SupplierDetailTab>(() => resolveSupplierDetailTab("statement", visibleSupplierDetailTabs(can)));
  useEffect(() => { setTab((cur) => resolveSupplierDetailTab(cur, tabs)); }, [tabs]);
  useEffect(() => { setRow(supplier); }, [supplier]);

  const canSeeAccount = can("tab.suppliers.account");
  const canPay = can("action.supplier.pay");
  const canManageSchedule = can("action.supplier.schedule.manage");
  const isActive = supplierIsActive(row);

  // statement
  const [stmtStatus, setStmtStatus] = useState<"all" | "paid" | "unpaid">("all");
  const [dateFrom, setDateFrom] = useState("");
  const [dateTo, setDateTo] = useState("");
  const [datePreset, setDatePreset] = useState<SupplierStatementDatePreset>("all");
  const [dateError, setDateError] = useState<string | null>(null);
  const [statement, setStatement] = useState<SupplierStatement | null>(null);
  const [statementLoading, setStatementLoading] = useState(false);
  const [statementError, setStatementError] = useState<string | null>(null);
  const [shownLines, setShownLines] = useState(30);
  const [filtersOpen, setFiltersOpen] = useState(false);

  // schedule
  const [schedule, setSchedule] = useState<SupplierScheduleRow[] | null>(null);
  const [scheduleLoading, setScheduleLoading] = useState(false);
  const [scheduleError, setScheduleError] = useState<string | null>(null);
  const [overdue, setOverdue] = useState<SupplierOverdueAlert | null>(null);

  // purchases/products (simple)
  const [purchases, setPurchases] = useState<any[] | null>(null);
  const [products, setProducts] = useState<any[] | null>(null);
  const [listLoading, setListLoading] = useState(false);
  const [listError, setListError] = useState<string | null>(null);

  // payment flow
  const [payTarget, setPayTarget] = useState<{ scheduleId?: number; suggestedAmount?: number } | null>(null);
  const [payAmount, setPayAmount] = useState("");
  const [payNote, setPayNote] = useState("");
  const [payMethods, setPayMethods] = useState<PaymentMethod[]>([]);
  const [payMethod, setPayMethod] = useState<string>("");
  const [payBusy, setPayBusy] = useState(false);
  const [payError, setPayError] = useState<string | null>(null);
  const [payPlan, setPayPlan] = useState<PaymentPlan | null>(null);
  const [payStep, setPayStep] = useState<"form" | "confirm">("form");
  const payRequestId = useRef(0);
  const payKeysRef = useRef<SupplierPaymentKeys>(createSupplierPaymentKeys());

  // schedule form
  const [schedForm, setSchedForm] = useState<{ mode: "add" | "edit" | "postpone" | "cancel"; row?: SupplierScheduleRow } | null>(null);
  const [schedDueDate, setSchedDueDate] = useState("");
  const [schedAmount, setSchedAmount] = useState("");
  const [schedNote, setSchedNote] = useState("");
  const [schedReason, setSchedReason] = useState("");
  const [schedBusy, setSchedBusy] = useState(false);
  const [schedError, setSchedError] = useState<string | null>(null);

  const loadStatement = useCallback(async () => {
    if (!canSeeAccount) return;
    setStatementLoading(true);
    setStatementError(null);
    try {
      const raw = await api.getSupplierStatement(row.id, {
        status: stmtStatus,
        ...(dateFrom.trim() ? { date_from: dateFrom.trim() } : {}),
        ...(dateTo.trim() ? { date_to: dateTo.trim() } : {}),
      });
      const parsed = safeParseStatement(raw);
      if (!parsed) { setStatementError("تعذّر قراءة كشف الحساب."); setStatement(null); }
      else { setStatement(parsed); setShownLines(30); }
    } catch (e) {
      const err = e as ApiError | null;
      setStatementError(err?.code === "FORBIDDEN" ? "ليس لديك صلاحية الموردين" : (err?.messageAr ?? "تعذّر تحميل كشف الحساب."));
    } finally { setStatementLoading(false); }
  }, [canSeeAccount, dateFrom, dateTo, row.id, stmtStatus]);

  const loadSchedule = useCallback(async () => {
    if (!canManageSchedule && !canPay) return;
    setScheduleLoading(true);
    setScheduleError(null);
    try {
      const raw = await api.getSupplierSchedule(row.id);
      setSchedule(safeParseSchedule(raw));
    } catch (e) {
      const err = e as ApiError | null;
      setScheduleError(err?.code === "FORBIDDEN" ? "ليس لديك صلاحية عرض جدول السداد" : (err?.messageAr ?? "تعذّر تحميل جدول السداد."));
    } finally { setScheduleLoading(false); }
  }, [canManageSchedule, canPay, row.id]);

  const loadOverdue = useCallback(async () => {
    if (!canPay) return;
    try {
      const raw = await api.getSupplierOverdueAlert();
      setOverdue(safeParseOverdue(raw));
    } catch {
      // non-blocking alert
    }
  }, [canPay]);

  const loadListTab = useCallback(async (kind: "purchases" | "products") => {
    setListLoading(true);
    setListError(null);
    try {
      const raw = kind === "purchases"
        ? await api.listSupplierPurchases(row.id, { page: 1, page_size: 50, status: "all" })
        : await api.listSupplierProducts(row.id, { limit: 50 });
      const rec = asRecord(raw);
      const items = Array.isArray(raw) ? raw : Array.isArray(rec?.items) ? rec!.items : [];
      if (kind === "purchases") setPurchases(items as any[]); else setProducts(items as any[]);
    } catch (e) {
      const err = e as ApiError | null;
      setListError(err?.code === "FORBIDDEN" ? "ليس لديك صلاحية العرض" : (err?.messageAr ?? "تعذّر تحميل البيانات."));
    } finally { setListLoading(false); }
  }, [row.id]);

  useEffect(() => { if (tab === "statement") void loadStatement(); }, [tab, loadStatement]);
  useEffect(() => { if (tab === "schedule") { void loadSchedule(); void loadOverdue(); } }, [tab, loadSchedule, loadOverdue]);
  useEffect(() => { if (tab === "invoices") void loadListTab("purchases"); }, [tab, loadListTab]);
  useEffect(() => { if (tab === "products") void loadListTab("products"); }, [tab, loadListTab]);

  const bal = supplierBalanceLabel(statement?.total_remaining ?? row.balance ?? 0);
  const deactivateWarning =
    !isActive ? null : supplierDeactivationBalanceWarning(statement?.total_remaining ?? row.balance ?? null, showBalance);
  const cats = parseSupplierCategories(row.categories)
    .map((k) => SUPPLIER_CATEGORY_OPTIONS.find((o) => o.key === k)?.label ?? null)
    .filter((v): v is string => Boolean(v));

  async function submitStatus() {
    if (statusSaving) return;
    const action = supplierStatusAction(isActive);
    const body = buildSupplierStatusBody(!isActive, "");
    const baseMsg = action === "deactivate"
      ? "المورد هيبقى غير نشط ومش هيظهر في اختيار المورد في الفواتير الجديدة. بياناته وفواتيره القديمة هتفضل محفوظة زي ما هي."
      : "المورد هيرجع نشط وهيظهر تاني في اختيار المورد في الفواتير الجديدة.";
    const message = deactivateWarning ? `${baseMsg}\n${deactivateWarning}` : baseMsg;
    const ok = await confirmDialog({ title: supplierStatusActionLabel(action), message, confirmLabel: supplierStatusActionLabel(action), cancelLabel: "إلغاء", tone: action === "deactivate" ? "danger" : "primary" });
    if (!ok) return;
    setStatusSaving(true);
    setStatusError(null);
    try {
      const raw = await api.setSupplierStatus(row.id, body);
      const next = asRecord(raw);
      const nextActive = typeof next?.is_active === "number" || typeof next?.is_active === "boolean" ? next.is_active : (!isActive ? 1 : 0);
      setRow((cur) => ({ ...cur, is_active: nextActive as SupplierListRow["is_active"] }));
      invalidateCache("suppliers");
      toast({ message: action === "deactivate" ? "تم تعطيل المورد." : "تمت إعادة تفعيل المورد.", tone: "success" });
      onChanged();
    } catch (e) {
      setStatusError(supplierPaymentErrorMessage(e));
    } finally { setStatusSaving(false); }
  }

  async function openPay(scheduleRow?: SupplierScheduleRow) {
    if (!canPay) return;
    const reason = supplierPayDisabledReason(isActive);
    if (reason) { setPayError(reason); setPayTarget({}); return; }
    payKeysRef.current = createSupplierPaymentKeys();
    setPayError(null);
    setPayPlan(null);
    setPayStep("form");
    setPayNote("");
    const suggested = scheduleRow ? scheduleRow.amount : (statement?.total_remaining ?? row.balance ?? 0);
    setPayAmount(suggested > 0 ? String((suggested / 100).toFixed(2)).replace(/\.00$/, "") : "");
    setPayTarget({ scheduleId: scheduleRow?.id, suggestedAmount: suggested });
    try {
      const methods = await api.listPaymentMethods("shop", { includeMain: true });
      setPayMethods(methods);
      setPayMethod((cur) => (cur && methods.some((m) => m.code === cur) ? cur : (methods[0]?.code ?? "")));
    } catch {
      setPayMethods([]);
      setPayMethod("drawer_shop");
    }
  }

  async function previewPay() {
    if (payBusy || !payTarget) return;
    const amount = piastersFromEgpInput(payAmount);
    if (!amount || amount <= 0) { setPayError("اكتب مبلغًا صحيحًا أكبر من صفر"); return; }
    const remaining = statement?.total_remaining ?? row.balance ?? 0;
    if (amount > remaining) { setPayError("المبلغ أكبر من الباقي على المورد"); return; }
    if (!payMethod) { setPayError("اختر طريقة الدفع"); return; }
    const body = buildSupplierPaymentBody({ amount, methodCode: payMethod, note: payNote, dryRun: true, scheduleId: payTarget.scheduleId ?? null });
    const parsed = supplierPaymentCreateSchema.safeParse(body);
    if (!parsed.success) { setPayError("بيانات الدفعة غير صحيحة"); return; }
    setPayBusy(true); setPayError(null);
    try {
      const raw = await api.paySupplier(row.id, body, payKeysRef.current.previewKey);
      const plan = asPaymentPlan(raw);
      if (!plan) { setPayError("تعذّر قراءة خطة التوزيع."); return; }
      setPayPlan(plan);
      setPayStep("confirm");
    } catch (e) {
      setPayError(supplierPaymentErrorMessage(e));
    } finally { setPayBusy(false); }
  }

  async function commitPay() {
    if (payBusy || !payTarget || !payPlan) return;
    const amount = piastersFromEgpInput(payAmount);
    if (!amount || !payMethod) return;
    const requestId = ++payRequestId.current;
    setPayBusy(true); setPayError(null);
    try {
      const body = buildSupplierPaymentBody({ amount, methodCode: payMethod, note: payNote, dryRun: false, scheduleId: payTarget.scheduleId ?? null });
      const raw = await api.paySupplier(row.id, body, payKeysRef.current.commitKey);
      if (requestId !== payRequestId.current) return;
      if (!isCommittedSupplierPaymentResponse(raw)) {
        setPayError("تعذّر تأكيد تسجيل الدفعة. حدّث الكشف وتأكد قبل إعادة المحاولة.");
        return;
      }
      const result = asRecord(raw);
      const warning = asRecord(result?.warning);
      if (warning && typeof warning.message_ar === "string") toast({ message: warning.message_ar, tone: "warning" });
      invalidateCache("suppliers");
      invalidateCache("purchases");
      toast({ message: "تم سداد الدفعة.", tone: "success" });
      payKeysRef.current = rotateSupplierPaymentKeysAfterSuccess();
      setPayTarget(null);
      setPayPlan(null);
      setPayStep("form");
      setPayAmount("");
      setPayNote("");
      await Promise.all([loadStatement(), loadSchedule(), loadOverdue()]);
      onChanged();
    } catch (e) {
      if (requestId !== payRequestId.current) return;
      if (isSupplierPaymentPlanMismatch(e)) {
        // rotate keys, re-run dry_run, show new plan (no auto-commit)
        payKeysRef.current = rotateSupplierPaymentKeysAfterMismatch();
        try {
          const fresh = await api.paySupplier(row.id, buildSupplierPaymentBody({ amount, methodCode: payMethod, note: payNote, dryRun: true, scheduleId: payTarget.scheduleId ?? null }), payKeysRef.current.previewKey);
          const nextPlan = asPaymentPlan(fresh);
          if (nextPlan) { setPayPlan(nextPlan); setPayStep("confirm"); setPayError("تغيّر توزيع الفواتير. راجع الخطة الجديدة ثم أكد."); return; }
        } catch { /* fall through */ }
        setPayPlan(null); setPayStep("form");
        setPayError("تغيّر توزيع الفواتير. راجع ثم أعد المحاولة.");
        return;
      }
      setPayError(supplierPaymentErrorMessage(e));
    } finally {
      if (requestId === payRequestId.current) setPayBusy(false);
    }
  }

  function openScheduleForm(mode: "add" | "edit" | "postpone" | "cancel", schedRow?: SupplierScheduleRow) {
    setSchedError(null);
    setSchedForm({ mode, row: schedRow });
    setSchedDueDate(mode === "add" ? todayIso() : (schedRow?.due_date ?? todayIso()));
    setSchedAmount(schedRow ? String((schedRow.amount / 100).toFixed(2)).replace(/\.00$/, "") : "");
    setSchedNote(schedRow?.note ?? "");
    setSchedReason("");
  }

  async function submitScheduleForm() {
    if (!schedForm || schedBusy) return;
    setSchedBusy(true); setSchedError(null);
    try {
      if (schedForm.mode === "add") {
        const amount = piastersFromEgpInput(schedAmount);
        const body = buildSupplierScheduleCreateBody({ due_date: schedDueDate.trim(), amount: amount ?? 0, note: schedNote });
        const parsed = supplierScheduleCreateSchema.safeParse(body);
        if (!parsed.success) { setSchedError("راجع تاريخ الموعد والمبلغ."); return; }
        await api.createSupplierSchedule(row.id, body);
      } else if (schedForm.mode === "edit" && schedForm.row) {
        const amount = piastersFromEgpInput(schedAmount);
        const body = buildSupplierScheduleUpdateBody({ due_date: schedDueDate.trim(), amount: amount ?? 0, note: schedNote });
        const parsed = supplierScheduleUpdateSchema.safeParse(body);
        if (!parsed.success) { setSchedError("راجع تاريخ الموعد والمبلغ."); return; }
        await api.updateSupplierSchedule(row.id, schedForm.row.id, body);
      } else if (schedForm.mode === "postpone" && schedForm.row) {
        const body = buildSupplierSchedulePostponeBody({ due_date: schedDueDate.trim(), reason: schedReason });
        const parsed = supplierSchedulePostponeSchema.safeParse(body);
        if (!parsed.success) { setSchedError("راجع التاريخ."); return; }
        await api.postponeSupplierSchedule(row.id, schedForm.row.id, body);
      } else if (schedForm.mode === "cancel" && schedForm.row) {
        const body = buildSupplierScheduleCancelBody({ reason: schedReason });
        const parsed = supplierScheduleCancelSchema.safeParse(body);
        if (!parsed.success) { setSchedError("راجع السبب."); return; }
        await api.cancelSupplierSchedule(row.id, schedForm.row.id, body);
      }
      invalidateCache("suppliers");
      toast({ message: schedForm.mode === "cancel" ? "تم إلغاء الموعد." : schedForm.mode === "postpone" ? "تم تأجيل الموعد." : "تم حفظ الموعد.", tone: "success" });
      setSchedForm(null);
      await Promise.all([loadSchedule(), loadStatement()]);
      onChanged();
    } catch (e) {
      setSchedError(supplierPaymentErrorMessage(e));
    } finally { setSchedBusy(false); }
  }

  const visibleLines = visibleStatementLines(statement?.lines ?? [], shownLines);
  const hasMoreLines = (statement?.lines.length ?? 0) > shownLines;

  const scheduleSummary = useMemo(() => {
    const rows = schedule ?? [];
    const scheduled = rows.filter((r) => r.status === "scheduled").reduce((s, r) => s + r.amount, 0);
    const overdueCount = rows.filter((r) => r.status === "scheduled" && r.overdue).length;
    return { scheduled, overdueCount };
  }, [schedule]);

  return (
    <View style={styles.root}>
      <AppBar
        title={row.name}
        onBack={onBack}
        actions={canManage ? <Button label="تعديل" tone="secondary" onPress={onEdit} /> : undefined}
      />
      <ScrollView contentContainerStyle={styles.content}>
        <View style={styles.hero}>
          <View style={styles.heroTop}>
            <AppText style={styles.heroLabel}>المورد</AppText>
            <StatusChip tone={supplierActiveChip(isActive).tone} label={supplierActiveChip(isActive).label} />
          </View>
          <AppText style={styles.heroTitle} numberOfLines={2}>{row.name}</AppText>
          {showBalance ? (
            <View style={styles.heroBottom}>
              <View style={styles.heroParty}>
                <AppText style={styles.heroPartyName}>{bal.text}</AppText>
                <AppText style={styles.heroMeta}>الرصيد الحالي</AppText>
              </View>
              <View style={styles.heroAmountWrap}>
                <AppText style={[styles.heroAmount, bal.tone === "green" ? styles.green : bal.tone === "red" ? styles.red : styles.muted]} numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.7}>
                  {formatEGP(bal.amount)}
                </AppText>
              </View>
            </View>
          ) : null}
        </View>

        <Card>
          <SectionHeader title="بيانات المورد" />
          <InfoRow label="الاسم" value={row.name} />
          {row.phone?.trim() ? <InfoRow label="الهاتف" value={row.phone.trim()} ltr /> : null}
          {row.business?.trim() ? <InfoRow label="النشاط" value={row.business.trim()} /> : null}
          {row.address?.trim() ? <InfoRow label="العنوان" value={row.address.trim()} /> : null}
          {cats.length > 0 ? <InfoRow label="التصنيفات" value={cats.join("، ")} /> : null}
          {row.notes?.trim() ? <InfoRow label="ملاحظات" value={row.notes.trim()} /> : null}
        </Card>

        {canShowSupplierStatusAction(canManage) ? (
          <Card>
            <SectionHeader title="إجراءات" />
            <AppText style={styles.actionHint}>{isActive ? "تعطيل المورد هيمنعه من الظهور في اختيار المورد في الفواتير الجديدة، وبياناته وفواتيره هتفضل زي ما هي." : "إعادة التفعيل هترجع المورد يظهر في اختيار المورد في الفواتير الجديدة."}</AppText>
            {statusError ? <ErrorBanner message={statusError} /> : null}
            <Button label={statusSaving ? "جارٍ الحفظ..." : supplierStatusActionLabel(supplierStatusAction(isActive))} tone={supplierStatusActionTone(supplierStatusAction(isActive))} onPress={() => void submitStatus()} disabled={statusSaving} />
          </Card>
        ) : null}

        {tabs.length > 0 ? (
          <View style={styles.tabs}>
            {SUPPLIER_DETAIL_TABS.filter((t) => tabs.includes(t.key)).map((t) => {
              const active = t.key === tab;
              return (
                <Pressable key={t.key} accessibilityRole="button" accessibilityLabel={t.label} onPress={() => setTab(t.key)} style={[styles.tabBtn, active ? styles.tabBtnActive : null]}>
                  <AppText style={[styles.tabText, active ? styles.tabTextActive : null]} numberOfLines={1}>{t.label}</AppText>
                </Pressable>
              );
            })}
          </View>
        ) : null}

        {tab === "invoices" ? (
          <Card>
            <SectionHeader title="فواتير الشراء" />
            {listLoading ? <LoadingState variant="list" /> : null}
            {listError ? <ErrorBanner message={listError} onPress={() => void loadListTab("purchases")} /> : null}
            {!listLoading && !listError && (purchases?.length ?? 0) === 0 ? <EmptyState message="لا توجد فواتير شراء لهذا المورد." /> : null}
            {!listLoading && !listError ? (purchases ?? []).map((p: any, idx: number) => (
              <View key={String(p.id ?? idx)} style={styles.invoiceRow}>
                <View style={styles.invoiceMain}>
                  <AppText style={styles.invoiceNo}>فاتورة #{String(p.number ?? "—")}</AppText>
                  <AppText style={styles.invoiceDate}>{String(p.invoice_date ?? "")}</AppText>
                </View>
                <View style={styles.invoiceMoney}>
                  <AppText style={styles.invoiceTotal}>{typeof p.total === "number" ? formatEGP(p.total) : "—"}</AppText>
                  {typeof p.remaining === "number" && p.remaining > 0 ? <AppText style={[styles.invoiceRemain, styles.red]}>{`الباقي ${formatEGP(p.remaining)}`}</AppText> : <StatusChip tone="available" label="خالص" />}
                </View>
              </View>
            )) : null}
          </Card>
        ) : null}

        {tab === "products" ? (
          <Card>
            <SectionHeader title="الأصناف" />
            <AppText style={styles.mutedText}>أكثر الأصناف شراءً من هذا المورد (حتى 50 صنف).</AppText>
            {listLoading ? <LoadingState variant="list" /> : null}
            {listError ? <ErrorBanner message={listError} onPress={() => void loadListTab("products")} /> : null}
            {!listLoading && !listError && (products?.length ?? 0) === 0 ? <EmptyState message="لا توجد أصناف مشتراة لهذا المورد." /> : null}
            {!listLoading && !listError ? (products ?? []).map((p: any, idx: number) => (
              <View key={String(p.product_id ?? p.id ?? idx)} style={styles.invoiceRow}>
                <View style={styles.invoiceMain}>
                  <AppText style={styles.invoiceNo} numberOfLines={1}>{String(p.name ?? p.product_name ?? "صنف")}</AppText>
                  <AppText style={styles.invoiceDate}>{`الكمية: ${String(p.total_qty ?? p.qty ?? 0)}`}</AppText>
                </View>
                <View style={styles.invoiceMoney}>
                  <AppText style={styles.invoiceTotal}>{typeof p.total_cost === "number" ? formatEGP(p.total_cost) : "—"}</AppText>
                </View>
              </View>
            )) : null}
          </Card>
        ) : null}
        {tab === "statement" ? (
          <Card>
            <View style={styles.sectionRow}>
              <SectionHeader title="الحساب" />
              {canPay ? <Button label="سداد دفعة" tone="primary" onPress={() => void openPay()} disabled={!isActive || payBusy} /> : null}
            </View>
            {!isActive && canPay ? <AppText style={styles.warningText}>فعّل المورد أولًا لتسجيل دفعة.</AppText> : null}
            {payError && !payTarget ? <ErrorBanner message={payError} /> : null}
            <View style={styles.filterRow}>
              <FilterChips
                items={[{ key: "all", label: "الكل" }, { key: "unpaid", label: "غير مسددة" }, { key: "paid", label: "مسددة" }]}
                selected={stmtStatus}
                onSelect={(k) => setStmtStatus(k as "all" | "paid" | "unpaid")}
              />
              <Button label="تاريخ" tone="secondary" onPress={() => setFiltersOpen(true)} />
            </View>
            {(dateFrom || dateTo) ? <AppText style={styles.mutedText}>{`من ${dateFrom || "—"} إلى ${dateTo || "—"}`}</AppText> : null}
            {statementLoading ? <LoadingState variant="list" /> : null}
            {statementError ? <ErrorBanner message={statementError} onPress={() => void loadStatement()} /> : null}
            {!statementLoading && !statementError && statement ? (
              <View style={styles.statementBlock}>
                {visibleLines.length === 0 ? <EmptyState message="لا توجد حركات في هذه الفترة." /> : null}
                {visibleLines.map((line) => {
                  const st = supplierStatementStatusLabel(line.status);
                  const amt = line.amount;
                  const amtPrefix = line.type === "payment" || line.type === "return" ? "-" : "";
                  return (
                    <View key={line.key} style={styles.lineRow}>
                      <View style={styles.lineMain}>
                        <AppText style={styles.invoiceNo} numberOfLines={1}>{supplierStatementTypeLabel(line.type)}{line.number ? ` #${line.number}` : ""}</AppText>
                        <AppText style={styles.invoiceDate}>{line.date}{line.method ? ` · ${line.method}` : ""}</AppText>
                      </View>
                      <View style={styles.invoiceMoney}>
                        <AppText style={styles.invoiceTotal}>{amtPrefix}{formatEGP(Math.abs(amt))}</AppText>
                        <AppText style={styles.invoiceDate}>{`الرصيد بعده ${formatEGP(line.balance_after)}`}</AppText>
                        <StatusChip tone={st.tone === "available" ? "available" : st.tone === "scheduled" ? "in_progress" : "out"} label={st.label} />
                      </View>
                    </View>
                  );
                })}
                {hasMoreLines ? <Button label="عرض المزيد" tone="secondary" onPress={() => setShownLines((n) => n + 30)} /> : null}
              </View>
            ) : null}
          </Card>
        ) : null}

        {tab === "schedule" ? (
          <Card>
            <View style={styles.sectionRow}>
              <SectionHeader title="جدول السداد" />
              {canManageSchedule ? <Button label="إضافة موعد" tone="secondary" onPress={() => openScheduleForm("add")} /> : null}
            </View>
            {canPay && overdue && overdue.count > 0 ? (
              <View style={styles.overdueBanner}>
                <AppText style={styles.overdueTitle}>مواعيد متأخرة</AppText>
                <AppText style={styles.overdueText}>{`لديك ${overdue.count} موعد متأخر بإجمالي ${formatEGP(overdue.total)}.`}</AppText>
              </View>
            ) : null}
            {scheduleLoading ? <LoadingState variant="list" /> : null}
            {scheduleError ? <ErrorBanner message={scheduleError} onPress={() => { void loadSchedule(); void loadOverdue(); }} /> : null}
            {!scheduleLoading && !scheduleError && (schedule?.length ?? 0) === 0 ? <EmptyState message="لا توجد مواعيد سداد." /> : null}
            {!scheduleLoading && !scheduleError ? (schedule ?? []).map((s) => {
              const st = supplierScheduleStatusLabel(s.status);
              const showPay = canShowSupplierPayAction(canPay, s.status, isActive);
              const showManage = canShowSupplierScheduleManageAction(canManageSchedule, s.status);
              const payDisabledReason = canPay && s.status === "scheduled" && !isActive ? supplierPayDisabledReason(isActive) : null;
              return (
                <View key={s.id} style={styles.scheduleRow}>
                  <View style={styles.invoiceMain}>
                    <AppText style={styles.invoiceNo}>{s.due_date}</AppText>
                    <AppText style={styles.invoiceDate}>{`أول موعد: ${s.original_due_date} · مرات التأجيل: ${s.postpone_count}`}</AppText>
                    {s.note ? <AppText style={styles.invoiceDate} numberOfLines={2}>{s.note}</AppText> : null}
                    {s.overdue && s.status === "scheduled" ? <AppText style={styles.overdueInline}>متأخر</AppText> : null}
                  </View>
                  <View style={styles.invoiceMoney}>
                    <AppText style={styles.invoiceTotal}>{formatEGP(s.amount)}</AppText>
                    <StatusChip tone={st.tone === "available" ? "available" : st.tone === "canceled" ? "canceled" : "in_progress"} label={st.label} />
                  </View>
                  {s.status === "scheduled" ? (
                    <View style={styles.rowActions}>
                      {showPay ? <Button label="سدّد الآن" tone="primary" onPress={() => void openPay(s)} /> : null}
                      {payDisabledReason ? <AppText style={styles.warningText}>{payDisabledReason}</AppText> : null}
                      {showManage ? <Button label="تعديل" tone="secondary" onPress={() => openScheduleForm("edit", s)} /> : null}
                      {showManage ? <Button label="أجّل" tone="secondary" onPress={() => openScheduleForm("postpone", s)} /> : null}
                      {showManage ? <Button label="إلغاء" tone="destructive" onPress={() => openScheduleForm("cancel", s)} /> : null}
                    </View>
                  ) : null}
                </View>
              );
            }) : null}
            {!scheduleLoading && schedule ? <AppText style={styles.mutedText}>{`إجمالي المجدول (المعروض): ${formatEGP(scheduleSummary.scheduled)}${scheduleSummary.overdueCount > 0 ? ` · متأخر: ${scheduleSummary.overdueCount}` : ""}`}</AppText> : null}
          </Card>
        ) : null}
      </ScrollView>

      <BottomSheet visible={filtersOpen} onClose={() => setFiltersOpen(false)} title="فلترة الحساب">
        <View style={styles.sheetBody}>
          <AppText style={styles.fieldLabel}>فترة جاهزة</AppText>
          <FilterChips
            items={[{ key: "all", label: "الكل" }, { key: "today", label: "اليوم" }, { key: "last7", label: "آخر 7 أيام" }, { key: "month", label: "الشهر الحالي" }]}
            selected={datePreset}
            onSelect={(k) => {
              const preset = k as SupplierStatementDatePreset;
              setDatePreset(preset);
              const range = resolveSupplierStatementDateRange(preset);
              setDateFrom(range.date_from ?? "");
              setDateTo(range.date_to ?? "");
              setDateError(null);
            }}
          />
          <Field label="من تاريخ (YYYY-MM-DD)" value={dateFrom} onChangeText={(v) => { setDatePreset("all"); setDateFrom(normalizeCode(v).slice(0, 10)); setDateError(null); }} placeholder="2026-01-01" />
          <Field label="إلى تاريخ (YYYY-MM-DD)" value={dateTo} onChangeText={(v) => { setDatePreset("all"); setDateTo(normalizeCode(v).slice(0, 10)); setDateError(null); }} placeholder="2026-12-31" />
          {dateError ? <ErrorBanner message={dateError} /> : null}
          <View style={styles.sheetActions}>
            <Button label="مسح" tone="secondary" onPress={() => { setDatePreset("all"); setDateFrom(""); setDateTo(""); setDateError(null); }} />
            <Button label="تطبيق" onPress={() => {
              const err = validateSupplierStatementDateRange({ date_from: dateFrom, date_to: dateTo });
              if (err) { setDateError(err); return; }
              setFiltersOpen(false);
              void loadStatement();
            }} />
          </View>
        </View>
      </BottomSheet>

      <BottomSheet visible={!!payTarget} onClose={() => { if (!payBusy) { setPayTarget(null); setPayPlan(null); setPayError(null); setPayStep("form"); } }} title={payStep === "confirm" ? "تأكيد السداد" : "سداد دفعة للمورد"}>
        <View style={styles.sheetBody}>
          {payError ? <ErrorBanner message={payError} /> : null}
          {payStep === "form" ? (
            <>
              <Field label="المبلغ (ج.م)" value={payAmount} onChangeText={setPayAmount} keyboardType="decimal-pad" placeholder="0" />
              <AppText style={styles.fieldLabel}>طريقة الدفع</AppText>
              <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.methodChips}>
                {(payMethods.length ? payMethods : [{ code: "drawer_shop", name: "درج المحل", type: "cash" } as PaymentMethod]).map((m) => {
                  const selected = payMethod === m.code;
                  return (
                    <Pressable key={m.code} style={[styles.methodChip, selected ? styles.methodChipActive : null]} onPress={() => setPayMethod(m.code)} accessibilityRole="button" accessibilityLabel={m.name} accessibilityState={{ selected }}>
                      <AppText style={[styles.methodChipText, selected ? styles.methodChipTextActive : null]}>{m.name}</AppText>
                    </Pressable>
                  );
                })}
              </ScrollView>
              <Field label="ملاحظة (اختياري)" value={payNote} onChangeText={setPayNote} placeholder="ملاحظة" />
              <View style={styles.sheetActions}>
                <Button label="إلغاء" tone="secondary" onPress={() => { if (!payBusy) { setPayTarget(null); setPayError(null); } }} disabled={payBusy} />
                <Button label={payBusy ? "جارٍ الحساب..." : "احسب التوزيع"} onPress={() => void previewPay()} disabled={payBusy} />
              </View>
            </>
          ) : (
            <>
              <AppText style={styles.sheetText}>سيتم توزيع الدفعة على أقدم الفواتير المستحقة:</AppText>
              {(payPlan?.allocations ?? []).map((a, idx) => (
                <View key={`${a.doc_id}-${idx}`} style={styles.invoiceRow}>
                  <AppText style={styles.invoiceNo}>{`فاتورة شراء #${a.invoice_number ?? a.number ?? a.doc_id}`}</AppText>
                  <AppText style={styles.invoiceTotal}>{formatEGP(a.amount)}</AppText>
                </View>
              ))}
              {payPlan?.warning?.message_ar ? <AppText style={styles.warningText}>{payPlan.warning.message_ar}</AppText> : null}
              <View style={styles.sheetActions}>
                <Button label="رجوع" tone="secondary" onPress={() => { if (!payBusy) setPayStep("form"); }} disabled={payBusy} />
                <Button label={payBusy ? "جارٍ الحفظ..." : "تأكيد الدفع"} onPress={() => void commitPay()} disabled={payBusy} />
              </View>
            </>
          )}
        </View>
      </BottomSheet>

      <BottomSheet visible={!!schedForm} onClose={() => { if (!schedBusy) setSchedForm(null); }} title={schedForm?.mode === "add" ? "إضافة موعد سداد" : schedForm?.mode === "edit" ? "تعديل موعد السداد" : schedForm?.mode === "postpone" ? "تأجيل موعد السداد" : "إلغاء موعد السداد"}>
        <View style={styles.sheetBody}>
          {schedError ? <ErrorBanner message={schedError} /> : null}
          {schedForm?.mode === "cancel" ? (
            <AppText style={styles.sheetText}>هل تريد إلغاء هذا الموعد؟</AppText>
          ) : null}
          {schedForm?.mode !== "cancel" ? (
            <Field label="التاريخ (YYYY-MM-DD)" value={schedDueDate} onChangeText={setSchedDueDate} placeholder="2026-12-31" />
          ) : null}
          {(schedForm?.mode === "add" || schedForm?.mode === "edit") ? (
            <Field label="المبلغ (ج.م)" value={schedAmount} onChangeText={setSchedAmount} keyboardType="decimal-pad" placeholder="0" />
          ) : null}
          {(schedForm?.mode === "add" || schedForm?.mode === "edit") ? (
            <Field label="ملاحظة (اختياري)" value={schedNote} onChangeText={setSchedNote} placeholder="ملاحظة" />
          ) : null}
          {(schedForm?.mode === "postpone" || schedForm?.mode === "cancel") ? (
            <Field label="السبب (اختياري)" value={schedReason} onChangeText={setSchedReason} placeholder="السبب" />
          ) : null}
          <View style={styles.sheetActions}>
            <Button label="إلغاء" tone="secondary" onPress={() => { if (!schedBusy) setSchedForm(null); }} disabled={schedBusy} />
            <Button label={schedBusy ? "جارٍ الحفظ..." : "تأكيد"} tone={schedForm?.mode === "cancel" ? "destructive" : "primary"} onPress={() => void submitScheduleForm()} disabled={schedBusy} />
          </View>
        </View>
      </BottomSheet>
    </View>
  );
}

function InfoRow({ label, value, ltr }: { label: string; value: string; ltr?: boolean }) {
  return (
    <View style={styles.infoRow}>
      <AppText style={styles.infoLabel}>{label}</AppText>
      <AppText style={[styles.infoValue, ltr ? styles.ltr : null]}>{value}</AppText>
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: "transparent" },
  content: { padding: spacing.lg, gap: spacing.md, paddingBottom: 40 },
  hero: { backgroundColor: colors.white, borderWidth: 1, borderColor: colors.lineSoft, borderRadius: 16, padding: spacing.lg, gap: spacing.sm },
  heroTop: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: spacing.md },
  heroLabel: { color: colors.muted, ...typeScale.label },
  heroTitle: { color: colors.navy, ...typeScale.header, fontSize: 24, lineHeight: 32 },
  heroBottom: { flexDirection: "row", alignItems: "flex-end", justifyContent: "space-between", gap: spacing.md, borderTopWidth: 1, borderTopColor: colors.lineSoft, paddingTop: spacing.sm },
  heroParty: { flex: 1, gap: 2 },
  heroPartyName: { color: colors.text, ...typeScale.section },
  heroMeta: { color: colors.muted, ...typeScale.secondary },
  heroAmountWrap: { alignItems: "flex-end" },
  heroAmount: { ...typeScale.title, fontWeight: "900" },
  subTitle: { color: colors.navy, ...typeScale.body, fontWeight: "700", marginBottom: spacing.xs },
  infoRow: { flexDirection: "row", justifyContent: "space-between", alignItems: "center", paddingVertical: 8, borderBottomWidth: 1, borderBottomColor: colors.lineSoft, gap: spacing.md },
  infoLabel: { color: colors.muted, ...typeScale.secondary },
  infoValue: { color: colors.text, ...typeScale.label, flexShrink: 1 },
  actionHint: { color: colors.muted, ...typeScale.secondary },
  green: { color: colors.green },
  red: { color: colors.red },
  muted: { color: colors.muted },
  statementBlock: { marginTop: spacing.sm, gap: spacing.sm },
  rows: { gap: 0 },
  invoiceRow: { flexDirection: "row", justifyContent: "space-between", alignItems: "center", paddingVertical: 10, borderBottomWidth: 1, borderBottomColor: colors.lineSoft, gap: spacing.md },
  invoiceMain: { gap: 2, flex: 1 },
  invoiceNo: { color: colors.text, ...typeScale.label },
  invoiceDate: { color: colors.muted, ...typeScale.caption },
  invoiceMoney: { alignItems: "flex-end", gap: 2 },
  invoiceTotal: { color: colors.text, ...typeScale.label },
  invoiceRemain: { ...typeScale.caption, fontWeight: "700" },
  ltr: { writingDirection: "ltr" },
  tabs: { flexDirection: "row", backgroundColor: colors.graySoft, borderRadius: radii.pill, padding: 3, gap: 4 },
  tabBtn: { flex: 1, minHeight: 40, borderRadius: radii.pill, alignItems: "center", justifyContent: "center", paddingHorizontal: 6 },
  tabBtnActive: { backgroundColor: colors.white, borderWidth: 1, borderColor: colors.line },
  tabText: { color: colors.muted, ...typeScale.caption, fontWeight: "700" },
  tabTextActive: { color: colors.navy },
  sectionRow: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: spacing.sm, flexWrap: "wrap" },
  filterRow: { gap: spacing.sm },
  lineRow: { flexDirection: "row", justifyContent: "space-between", alignItems: "flex-start", paddingVertical: 10, borderBottomWidth: 1, borderBottomColor: colors.lineSoft, gap: spacing.md },
  lineMain: { gap: 2, flex: 1 },
  mutedText: { color: colors.muted, ...typeScale.secondary },
  warningText: { color: colors.amber, ...typeScale.secondary, fontWeight: "700" },
  overdueBanner: { backgroundColor: colors.redSoft, borderWidth: 1, borderColor: colors.lineSoft, borderRadius: radii.input, padding: spacing.md, gap: 2 },
  overdueTitle: { color: colors.red, ...typeScale.label },
  overdueText: { color: colors.text, ...typeScale.secondary },
  overdueInline: { color: colors.red, ...typeScale.caption, fontWeight: "800" },
  scheduleRow: { paddingVertical: 10, borderBottomWidth: 1, borderBottomColor: colors.lineSoft, gap: spacing.sm },
  rowActions: { flexDirection: "row", flexWrap: "wrap", gap: spacing.sm, alignItems: "center" },
  sheetBody: { gap: spacing.md },
  sheetText: { color: colors.text, ...typeScale.body },
  sheetActions: { flexDirection: "row", gap: spacing.sm, justifyContent: "flex-start", flexWrap: "wrap" },
  fieldLabel: { color: colors.text, ...typeScale.label },
  methodChips: { gap: spacing.sm, paddingVertical: 4 },
  methodChip: { minHeight: 40, paddingHorizontal: spacing.md, borderRadius: radii.pill, borderWidth: 1, borderColor: colors.line, backgroundColor: colors.white, alignItems: "center", justifyContent: "center" },
  methodChipActive: { backgroundColor: colors.brandSoft, borderColor: colors.brand },
  methodChipText: { color: colors.muted, ...typeScale.secondary },
  methodChipTextActive: { color: colors.brand, fontWeight: "700" },
});
