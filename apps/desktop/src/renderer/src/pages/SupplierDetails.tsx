import { Fragment, useCallback, useEffect, useState, type ReactNode } from "react";
import { api, apiParsed, ApiRequestError } from "../lib/api";
import {
  egpToPiasters,
  paymentAccountLabel,
  supplierStatementSchema,
  supplierSummarySchema,
  supplierScheduleListSchema,
  supplierOverdueAlertSchema,
  type SupplierStatement as Statement,
  type SupplierStatementLine,
  type SupplierOverdueAlert as OverdueAlert,
} from "@cashier/shared";
import { ar } from "../lib/ar";
import { usePermissions, useVisibleTabs } from "../lib/usePermissions";
import { useToast } from "../components/Toast";
import {
  Button,
  Card,
  Field,
  IconButton,
  Input,
  Modal,
  Money,
  Select,
  StatCard,
  Table,
  arabicDate,
  arabicDateTime,
  arabicDateShort,
  cairoDay,
  dueHint,
  formatCount,
  formatAmount,
  formatAmountNumber,
} from "../components/ui";
import {
  SupplierSchedule,
  type SupplierScheduleRow,
} from "./SupplierSchedule";
import { ArrowRight, FilePlus2, Pencil } from "lucide-react";
import { ErrorSummary } from "../components/forms/ErrorSummary";
import { FormField } from "../components/forms/FormField";
import { serverErrorsToFormErrors } from "../components/forms/serverErrors";
import { useFormValidation, type FieldSpec, type FormError } from "../components/forms/useFormValidation";

type SupplierInfo = {
  id: number;
  name: string;
  phone: string | null;
  address: string | null;
  business: string | null;
  notes: string | null;
  categories?: string | null;
  has_phone_purchases?: number;
  is_active: number;
};
type Stats = {
  invoice_count: number;
  void_count: number;
  total_purchases: number;
  first_invoice_date: string | null;
  last_invoice_date: string | null;
};
type Paged<T> = { items: T[]; page: number; page_size: number; total: number };
type Invoice = {
  id: number;
  number: number;
  kind: string;
  invoice_date: string;
  total: number;
  status: string;
};
type InvoiceItem = {
  id: number;
  product_name: string | null;
  phone_brand: string | null;
  phone_model: string | null;
  imei: string | null;
  qty: number;
  unit_cost: number;
  line_total: number;
};
type TopProduct = {
  product_id: number;
  name: string;
  total_qty: number;
  total_cost: number;
  invoice_count: number;
  last_unit_cost: number;
  last_invoice_date: string;
};
type PhoneRow = {
  phone_id: number;
  brand: string;
  model: string;
  storage: string | null;
  color: string | null;
  imei: string;
  status: string;
  unit_cost: number;
  invoice_id: number;
  invoice_number: number;
  invoice_date: string;
  invoice_status: string;
};
type Tab = "invoices" | "products" | "phones" | "statement" | "schedule";

type StatementInvoice = {
  id: number;
  number: number;
  invoice_date: string;
  total: number;
  paid: number;
  returned: number;
  remaining: number;
};
type StatementLine = {
  key: string;
  date: string;
  /** Read-only extras from the statement API; older responses simply omit them. */
  at?: string;
  created_at?: string | null;
  refund_amount?: number;
  /** Read-only return metadata: its own number and how much reduced the debt. */
  return_number?: number;
  debt_reduction?: number;
  item_count?: number;
  /** transactions.ref_type; "purchase_invoice" is the reliable at-creation marker. */
  origin?: string | null;
  type: "purchase" | "payment" | "return" | "schedule";
  number: number | null;
  amount: number;
  balance_after: number;
  method: string | null;
  method_code?: string | null;
  status: "paid" | "unpaid" | "scheduled";
  recorder: string | null;
  note: string | null;
  schedule_date: string | null;
};
type StatementViewLine = StatementLine & {
  typeLabel: string;
  displayAmount: number;
  displayMethod: string;
  statusText: string;
  foldedPayments: StatementLine[];
};
type SupplierPaymentPlan = {
  allocations: Array<{ doc_id: number; invoice_number: number; amount: number }>;
  warning?: { code?: string; message_ar?: string };
  schedule_id?: number;
};

const digits = formatCount;

function lowBalanceTitle(code: string | undefined): string {
  return code && code !== "generic" && code in ar.accounts.lowBalance
    ? ar.accounts.lowBalance[code as "SAFE_LOW" | "DRAWER_LOW" | "WALLET_LOW"]
    : ar.accounts.lowBalance.generic;
}

const PAGE_SIZE = 20;
const SCHEDULE_TAB: { key: Tab; label: string } = {
  key: "schedule",
  label: "جدول السداد",
};
const TABS: Array<{ key: Tab; label: string }> = [
  { key: "invoices", label: "فواتير الشراء" },
  { key: "products", label: "الأصناف المشتراة" },
  { key: "phones", label: "الهواتف" },
  { key: "statement", label: "الحساب" },
  SCHEDULE_TAB,
];
const TAB_RULES: Record<Tab, string> = {
  invoices: "tab.suppliers.purchases",
  products: "tab.suppliers.products",
  phones: "tab.suppliers.phones",
  statement: "tab.suppliers.account",
  schedule: "action.supplier.schedule.manage",
};
const INVOICE_STATUS: Record<string, { label: string; cls: string }> = {
  posted: { label: "معتمدة", cls: "bg-emerald-50 text-emerald-700" },
  void: { label: "ملغاة", cls: "bg-red-50 text-red-700" },
  draft: { label: "مسودة", cls: "bg-slate-100 text-slate-600" },
};
const CATEGORY_LABELS: Record<string, string> = {
  phones: "هواتف",
  accessories: "إكسسوارات",
  parts: "قطع غيار",
};
const STATEMENT_STATUS: Record<StatementLine["status"], string> = {
  paid: "مسددة",
  unpaid: "غير مسددة",
  scheduled: "مجدول",
};
const parseDetailCategories = (value: string | null | undefined) =>
  value
    ? value.split(",").map((part) => part.trim()).filter(Boolean)
    : [];

function statementTypeLabel(line: StatementLine): string {
  if (line.type === "return") {
    // Older replies only carry the invoice number; newer ones carry both document numbers.
    const returnNumber = line.return_number !== undefined ? digits(line.return_number) : null;
    const invoiceNumber = line.number !== null ? digits(line.number) : null;
    let label =
      returnNumber && invoiceNumber
        ? `مرتجع #${returnNumber} · فاتورة #${invoiceNumber}`
        : returnNumber
          ? `مرتجع #${returnNumber}`
          : invoiceNumber
            ? `مرتجع #${invoiceNumber}`
            : "مرتجع";
    if (
      (line.refund_amount ?? 0) === 0 &&
      line.item_count &&
      line.item_count > 0
    ) {
      label += ` · ${digits(line.item_count)} قطعة`;
    }
    return label;
  }
  const label =
    line.type === "purchase"
      ? "فاتورة شراء"
      : line.type === "payment"
        ? "دفعة"
        : "دفعة مجدولة";
  return line.type === "schedule" || line.number === null
    ? label
    : `${label} #${digits(line.number)}`;
}

/** Arabic alias folding: "الإكسسوارات" and "إكسسوارات" compare as one name. */
function normalizeArabic(value: string): string {
  return value
    .replace(/[\u0640]/g, "")
    .replace(/[أإآ]/g, "ا")
    .replace(/ة/g, "ه")
    .split(/\s+/)
    .map((part) => part.replace(/^و?ال/, ""))
    .join(" ")
    .replace(/[^\u0600-\u06FFa-zA-Z0-9\s]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/** Display labels use the stable account code/type, never an Arabic name comparison. */
function paymentRef(line: StatementLine) {
  if (!line.method && !line.method_code) return null;
  const code = line.method_code ?? undefined;
  const type = code?.startsWith("instapay")
    ? "instapay"
    : code?.startsWith("wallet")
      ? "wallet"
      : undefined;
  return { code, name: line.method ?? undefined, type };
}

function paymentMethodLabel(line: StatementLine): string {
  const ref = paymentRef(line);
  return ref ? paymentAccountLabel(ref) : "—";
}

/** A return either refunded cash into a drawer/wallet or simply reduced what we owe. */
function statementMethodLabel(line: StatementLine): string {
  if (line.type === "return") {
    const ref = paymentRef(line);
    if ((line.refund_amount ?? 0) > 0)
      return ref ? paymentAccountLabel(ref, { prefix: "استرداد نقدي" }) : "استرداد نقدي";
    if ((line.debt_reduction ?? -line.amount) > 0) return "خصم من الحساب";
    return "—";
  }
  if (line.type === "payment") return paymentMethodLabel(line);
  return line.method ?? "—";
}

/** Compact "نقدي 1,200 · فودافون 1,000" used inside a partially paid invoice row. */
function shortMethodLabel(line: StatementLine): string {
  const ref = paymentRef(line);
  if (!ref) return "—";
  const label = paymentAccountLabel(ref);
  if (label === "نقدي") return label;
  return label.replace(/^محفظة\s*/, "").trim();
}
function timestamp(value: string | null | undefined): number | null {
  if (!value) return null;
  const raw = value.length === 10 ? `${value}T00:00:00Z` : value.replace(" ", "T");
  const normalized = /[Zz]|[+-]\d{2}:?\d{2}$/.test(raw) ? raw : `${raw}Z`;
  const ms = new Date(normalized).getTime();
  return Number.isNaN(ms) ? null : ms;
}

/**
 * A payment belongs to the purchase operation when its transaction origin says so.
 * Older responses may omit the origin; then a payment linked to the same invoice
 * within 120 seconds of its creation is treated as purchase-time.
 */
function paidAtPurchase(payment: StatementLine, invoice: StatementLine): boolean {
  if (payment.origin) return payment.origin === "purchase_invoice";
  const at = timestamp(payment.at);
  const anchor =
    timestamp(payment.created_at) ??
    timestamp(invoice.created_at) ??
    timestamp(invoice.at) ??
    timestamp(invoice.date);
  return at !== null && anchor !== null && Math.abs(at - anchor) <= 120_000;
}

/**
 * Presentation-only: purchase-time payments fold into their invoice row.
 * The API still returns every row; balances and cards stay untouched.
 */
function statementViewLines(
  lines: StatementLine[],
  invoiceRemaining: Map<number, number>,
): StatementViewLine[] {
  const payments = lines.filter((line) => line.type === "payment");
  const purchasePayments = (invoice: StatementLine) =>
    payments.filter(
      (payment) => payment.number === invoice.number && paidAtPurchase(payment, invoice),
    );
  const folded = new Set<string>();
  const view: StatementViewLine[] = [];
  for (const line of lines) {
    if (line.type === "purchase" && line.number !== null) {
      const paidNow = purchasePayments(line);
      const paidSum = paidNow.reduce((sum, payment) => sum - payment.amount, 0);
      const remaining =
        invoiceRemaining.get(line.number) ?? line.amount - paidSum;
      const last = paidNow[paidNow.length - 1];
      if (paidSum > 0 && paidSum === line.amount) {
        paidNow.forEach((payment) => folded.add(payment.key));
        view.push({
          ...line,
          at: last?.at ?? line.at,
          statusText: "مسددة",
          typeLabel: statementTypeLabel(line),
          displayAmount: line.amount,
          displayMethod: paidNow.map((payment) => paymentMethodLabel(payment)).join(" + "),
          balance_after: last?.balance_after ?? line.balance_after,
          foldedPayments: [],
        });
        continue;
      }
      if (paidSum > 0) {
        paidNow.forEach((payment) => folded.add(payment.key));
        view.push({
          ...line,
          at: last?.at ?? line.at,
          statusText: `مسددة جزئيًا · باقي ${formatAmount(remaining)}`,
          typeLabel: statementTypeLabel(line),
          displayAmount: line.amount,
          displayMethod: paidNow
            .map(
              (payment) =>
                `${shortMethodLabel(payment)} ${formatAmount(-payment.amount)}`,
            )
            .join(" · "),
          balance_after: last?.balance_after ?? line.balance_after,
          foldedPayments: paidNow,
        });
        continue;
      }
      view.push({
        ...line,
        statusText: "غير مسددة",
        typeLabel: statementTypeLabel(line),
        displayAmount: line.amount,
        displayMethod: "آجل",
        foldedPayments: [],
      });
      continue;
    }
    view.push({
      ...line,
      statusText: STATEMENT_STATUS[line.status] ?? "—",
      typeLabel: statementTypeLabel(line),
      displayAmount:
        line.type === "return" && line.refund_amount !== undefined
          ? line.refund_amount
          : Math.abs(line.amount),
      displayMethod: statementMethodLabel(line),
      foldedPayments: [],
    });
  }
  return view.filter((line) => !folded.has(line.key));
}
const PHONE_STATUS: Record<string, string> = {
  in_stock: "متاح",
  sold: "مباع",
  damaged: "تالف",
  returned_to_supplier: "مرتجع للمورد",
  reserved: "محجوز",
};

const join = (...parts: string[]) => parts.filter(Boolean).join("&");
function errorText(error: unknown): string {
  if (error instanceof ApiRequestError) return error.messageAr;
  if (error instanceof Error && error.name === "ZodError")
    return "الرد القادم من السيرفر غير مطابق للصيغة المتوقعة";
  return "حدث خطأ غير متوقع";
}

/** A failed read stays inside its tab; the rest of the page keeps working. */
function TabState({
  loading,
  error,
  empty,
  onRetry,
  children,
}: {
  loading: boolean;
  error: string;
  empty: boolean;
  onRetry?: () => void;
  children: ReactNode;
}) {
  // Refetching keeps the previous rows on screen; only the first load uses a skeleton.
  if (loading && empty)
    return (
      <div className="space-y-3 p-4" data-testid="supplier-tab-skeleton">
        {[0, 1, 2].map((i) => (
          <div key={i} className="h-12 animate-pulse rounded-xl bg-slate-100" />
        ))}
      </div>
    );
  if (error)
    return (
      <div
        role="alert"
        className="m-3 rounded-xl border border-red-200 bg-red-50 p-4 text-red-800"
      >
        <p className="font-semibold">تعذّر تحميل بيانات هذا التبويب</p>
        <p className="mt-1 text-sm">{error}</p>
        <Button
          type="button"
          variant="ghost"
          className="mt-3 h-9 px-3 text-sm"
          onClick={onRetry}
        >
          إعادة المحاولة
        </Button>
      </div>
    );
  if (empty)
    return <p className="p-6 text-center text-slate-500">لا توجد بيانات مطابقة</p>;
  return (
    <>
      {loading && (
        <p className="px-4 pt-2 text-xs text-slate-500">جاري التحديث…</p>
      )}
      {children}
    </>
  );
}

function Pager({
  page,
  total,
  onChange,
}: {
  page: number;
  total: number;
  onChange: (page: number) => void;
}) {
  const pages = Math.max(1, Math.ceil(total / PAGE_SIZE));
  return (
    <div className="mt-4 flex items-center justify-between text-sm text-slate-600">
      <span>
        الصفحة {page} من {pages} ({total} نتيجة)
      </span>
      <div className="flex gap-2">
        <Button
          type="button"
          variant="ghost"
          className="h-9 px-3 text-sm"
          disabled={page <= 1}
          onClick={() => onChange(page - 1)}
        >
          السابق
        </Button>
        <Button
          type="button"
          variant="ghost"
          className="h-9 px-3 text-sm"
          disabled={page >= pages}
          onClick={() => onChange(page + 1)}
        >
          التالي
        </Button>
      </div>
    </div>
  );
}

function StatusBadge({ status }: { status: string }) {
  const info = INVOICE_STATUS[status] ?? {
    label: status,
    cls: "bg-slate-100 text-slate-600",
  };
  return (
    <span
      className={`rounded-full px-2.5 py-1 text-xs font-semibold ${info.cls}`}
    >
      {info.label}
    </span>
  );
}

export function SupplierDetails({
  supplier,
  onBack,
  onEdit,
  onNewPurchase,
  now = Date.now,
}: {
  supplier: SupplierInfo;
  onBack: () => void;
  onEdit: () => void;
  onNewPurchase?: () => void;
  /** Injected Cairo clock; tests and the app can pass a stable instant. */
  now?: () => number;
}) {
  const { can } = usePermissions();
  const canManage = can("action.supplier.manage");
  const canPay = can("action.supplier.pay");
  const canAccount = can("tab.suppliers.account");
  const canPurchases = can("tab.suppliers.purchases");
  const canProducts = can("tab.suppliers.products");
  const canPhones = can("tab.suppliers.phones");
  const canSchedule = can("action.supplier.schedule.manage");
  const supplierHasPhones =
    (supplier.categories ?? "").split(",").includes("phones") ||
    supplier.has_phone_purchases === 1;
  const baseTabs = useVisibleTabs(
    TABS.filter(
      (item) =>
        item.key !== "schedule" &&
        (item.key !== "phones" || (canPhones && supplierHasPhones)),
    ),
    TAB_RULES,
  );
  // The schedule tab is a shared space: managers edit it, payers can act on overdue rows.
  const tabs =
    canSchedule || canPay ? [...baseTabs, SCHEDULE_TAB] : baseTabs;
  const canViewTab = (key: Tab) => tabs.some((t) => t.key === key);
  const { toast } = useToast();
  const [tab, setTab] = useState<Tab>(() => tabs[0]?.key ?? "invoices");
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [stats, setStats] = useState<Stats | null>(null);
  const [invoices, setInvoices] = useState<Paged<Invoice> | null>(null);
  const [invoicePage, setInvoicePage] = useState(1);
  const [products, setProducts] = useState<TopProduct[] | null>(null);
  const [phones, setPhones] = useState<Paged<PhoneRow> | null>(null);
  const [phonePage, setPhonePage] = useState(1);
  const [phoneSearch, setPhoneSearch] = useState("");
  const [openInvoice, setOpenInvoice] = useState<number | null>(null);
  const [itemsByInvoice, setItemsByInvoice] = useState<
    Record<number, InvoiceItem[]>
  >({});
  const [message, setMessage] = useState("");
  const [invoiceErrors, setInvoiceErrors] = useState<Record<number, string>>(
    {},
  );
  // Part B: supplier debt statement + the payment entry (dry-run plan, then commit).
  const form = useFormValidation();
  const SUPPLIER_PAY_SPECS: FieldSpec[] = [{ id: "payAmount", label: "المبلغ (ج.م)", path: "payAmount" }];
  const [panel, setPanel] = useState<"pay" | null>(null);
  const [statement, setStatement] = useState<Statement | null>(null);
  const [statementStatus, setStatementStatus] = useState<"all" | "paid" | "unpaid">("all");
  const [statementFrom, setStatementFrom] = useState("");
  const [statementTo, setStatementTo] = useState("");
  const [expandedPayments, setExpandedPayments] = useState<Record<string, boolean>>({});
  const [statementLoading, setStatementLoading] = useState(false);
  const [statementError, setStatementError] = useState("");
  const [summaryLoading, setSummaryLoading] = useState(false);
  const [summaryError, setSummaryError] = useState("");
  const [invoicesLoading, setInvoicesLoading] = useState(false);
  const [invoicesError, setInvoicesError] = useState("");
  const [productsLoading, setProductsLoading] = useState(false);
  const [productsError, setProductsError] = useState("");
  const [phonesLoading, setPhonesLoading] = useState(false);
  const [phonesError, setPhonesError] = useState("");
  // Retrying a failed tab read re-runs its effect instead of reloading the app.
  const [tabRevision, setTabRevision] = useState(0);
  const [payAmount, setPayAmount] = useState("");
  const [payNote, setPayNote] = useState("");
  const [payPlan, setPayPlan] = useState<SupplierPaymentPlan["allocations"] | null>(null);
  const [payBusy, setPayBusy] = useState(false);
  const [payError, setPayError] = useState("");
  const [linkedScheduleId, setLinkedScheduleId] = useState<number | null>(null);
  // Supplier payment schedule: plans only; real payments still go through payDebt/commitPayment.
  const [schedules, setSchedules] = useState<SupplierScheduleRow[] | null>(null);
  const [scheduleLoading, setScheduleLoading] = useState(false);
  const [scheduleError, setScheduleError] = useState("");
  const [alert, setAlert] = useState<OverdueAlert | null>(null);
  const [postponeRequest, setPostponeRequest] =
    useState<SupplierScheduleRow | null>(null);

  const canSeeCost = can("view.cost");
  const clock = now;
  const today = cairoDay(clock());

  // The compact date filter belongs to the invoices tab only; top cards stay overall.
  const invoiceRangeKey = join(
    from ? `date_from=${from}` : "",
    to ? `date_to=${to}` : "",
  );

  const reloadSchedules = useCallback(async () => {
    if (!canSchedule) return;
    setScheduleLoading(true);
    setScheduleError("");
    try {
      const result = await apiParsed(
        `/suppliers/${supplier.id}/schedule`,
        supplierScheduleListSchema,
      );
      setSchedules(result);
    } catch (error) {
      setScheduleError(errorText(error));
    } finally {
      setScheduleLoading(false);
    }
  }, [canSchedule, supplier.id]);

  const reloadAlert = useCallback(async () => {
    if (!canPay) return;
    try {
      const result = await apiParsed(
        `/suppliers/schedule/overdue-alert`,
        supplierOverdueAlertSchema,
      );
      setAlert(result);
    } catch {
      // The alert is an aid, never a blocker; a failed refresh stays silent.
      setAlert(null);
    }
  }, [canPay]);

  const clearPostponeRequest = useCallback(() => setPostponeRequest(null), []);

  function openPay(schedule?: { id: number; amount: number } | null) {
    setLinkedScheduleId(schedule?.id ?? null);
    setPayAmount(schedule ? formatAmountNumber(schedule.amount) : "");
    setPayPlan(null);
    setPayError("");
    form.setErrors([]);
    setPanel("pay");
  }

  useEffect(() => {
    if (!canSchedule) {
      setSchedules(null);
      return;
    }
    void reloadSchedules();
  }, [canSchedule, reloadSchedules]);

  useEffect(() => {
    if (!canPay) {
      setAlert(null);
      return;
    }
    void reloadAlert();
  }, [canPay, reloadAlert]);

  // If a category edit removes the selected tab, quietly fall back to the first visible one.
  useEffect(() => {
    if (!canViewTab(tab)) setTab(tabs[0]?.key ?? "invoices");
  }, [canViewTab, tab, tabs]);

  const statementQuery = join(
    `status=${statementStatus}`,
    statementFrom ? `date_from=${statementFrom}` : "",
    statementTo ? `date_to=${statementTo}` : "",
  );

  useEffect(() => {
    let cancelled = false;
    setStatementError("");
    if (canAccount) {
      setStatementLoading(true);
      void apiParsed(
        `/suppliers/${supplier.id}/statement?${statementQuery}`,
        supplierStatementSchema,
      )
        .then((result) => {
          if (!cancelled) setStatement(result);
        })
        .catch((error) => {
          if (!cancelled) setStatementError(errorText(error));
        })
        .finally(() => {
          if (!cancelled) setStatementLoading(false);
        });
    }
    return () => {
      cancelled = true;
    };
  }, [canAccount, supplier.id, statementQuery, tabRevision]);

  async function reloadStatement() {
    setStatementError("");
    try {
      setStatement(
        await apiParsed(
          `/suppliers/${supplier.id}/statement?${statementQuery}`,
          supplierStatementSchema,
        ),
      );
    } catch (error) {
      setStatementError(errorText(error));
    }
  }

  // Part B: dry-run the allocation first, then commit with the same amount.
  async function payDebt() {
    if (!canPay) return;
    const amount = egpToPiasters(payAmount);
    if (!amount || amount <= 0) {
      form.setErrors([{ fieldId: "payAmount", label: "المبلغ (ج.م)", message: "أدخل المبلغ الذي تريد سداده" }]);
      form.focusFirst();
      return;
    }
    form.setErrors([]);
    setPayBusy(true);
    setPayError("");
    setPayPlan(null);
    try {
      const result = await api<SupplierPaymentPlan>(
        `/suppliers/${supplier.id}/payments`,
        {
          method: "POST",
          body: {
            amount,
            note: payNote.trim() || undefined,
            dry_run: true,
            ...(linkedScheduleId === null ? {} : { schedule_id: linkedScheduleId }),
          },
        },
      );
      setPayPlan(result.allocations);
    } catch (error) {
      setPayError(errorText(error));
    } finally {
      setPayBusy(false);
    }
  }

  async function commitPayment() {
    if (!canPay || !payPlan) {
      form.setErrors([{ fieldId: "payAmount", label: "المبلغ (ج.م)", message: "احسب التحصيل أولاً" }]);
      form.focusFirst();
      return;
    }
    const amount = payPlan.reduce((sum, row) => sum + row.amount, 0);
    setPayBusy(true);
    setPayError("");
    try {
      const result = await api<SupplierPaymentPlan>(
        `/suppliers/${supplier.id}/payments`,
        {
          method: "POST",
          body: {
            amount,
            note: payNote.trim() || undefined,
            ...(linkedScheduleId === null ? {} : { schedule_id: linkedScheduleId }),
          },
        },
      );
      // Warning only: the payment was saved. dry_run never returns one.
      if (result.warning)
        toast({
          kind: "warning",
          title: lowBalanceTitle(result.warning.code),
          message: result.warning.message_ar || lowBalanceTitle(result.warning.code),
        });
      setPayPlan(null);
      setPayAmount("");
      setPayNote("");
      setPanel(null);
      setLinkedScheduleId(null);
      await reloadStatement();
      await reloadSchedules();
      await reloadAlert();
    } catch (error) {
      setPayError(errorText(error));
    } finally {
      setPayBusy(false);
    }
  }

  useEffect(() => {
    let cancelled = false;
    setSummaryError("");
    if (canAccount) {
      setSummaryLoading(true);
      void apiParsed(`/suppliers/${supplier.id}/summary`, supplierSummarySchema)
        .then((result) => {
          if (!cancelled) setStats(result.stats);
        })
        .catch((error) => {
          if (!cancelled) setSummaryError(errorText(error));
        })
        .finally(() => {
          if (!cancelled) setSummaryLoading(false);
        });
    }
    return () => {
      cancelled = true;
    };
  }, [canAccount, supplier.id, tabRevision]);

  useEffect(() => {
    let cancelled = false;
    setInvoicesError("");
    if (canPurchases && tab === "invoices") {
      setInvoicesLoading(true);
      void api<Paged<Invoice>>(
        `/suppliers/${supplier.id}/purchases?${join(invoiceRangeKey, `page=${invoicePage}`, `page_size=${PAGE_SIZE}`)}`,
      )
        .then((result) => {
          if (!cancelled) setInvoices(result);
        })
        .catch((error) => {
          if (!cancelled) setInvoicesError(errorText(error));
        })
        .finally(() => {
          if (!cancelled) setInvoicesLoading(false);
        });
    }
    return () => {
      cancelled = true;
    };
  }, [canPurchases, tab, supplier.id, invoiceRangeKey, invoicePage, tabRevision]);

  useEffect(() => {
    let cancelled = false;
    setProductsError("");
    if (canProducts && tab === "products") {
      setProductsLoading(true);
      void api<TopProduct[]>(
        `/suppliers/${supplier.id}/top-products?limit=50`,
      )
        .then((result) => {
          if (!cancelled) setProducts(result);
        })
        .catch((error) => {
          if (!cancelled) setProductsError(errorText(error));
        })
        .finally(() => {
          if (!cancelled) setProductsLoading(false);
        });
    }
    return () => {
      cancelled = true;
    };
  }, [canProducts, tab, supplier.id, tabRevision]);

  useEffect(() => {
    let cancelled = false;
    let timer: number | undefined;
    setPhonesError("");
    if (canPhones && tab === "phones") {
      setPhonesLoading(true);
      timer = window.setTimeout(() => {
        void api<Paged<PhoneRow>>(
          `/suppliers/${supplier.id}/phones?${join(`search=${encodeURIComponent(phoneSearch)}`, `page=${phonePage}`, `page_size=${PAGE_SIZE}`)}`,
        )
          .then((result) => {
            if (!cancelled) setPhones(result);
          })
          .catch((error) => {
            if (!cancelled) setPhonesError(errorText(error));
          })
          .finally(() => {
            if (!cancelled) setPhonesLoading(false);
          });
      }, 250);
    }
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [canPhones, tab, supplier.id, phoneSearch, phonePage, tabRevision]);

  async function loadInvoiceItems(invoiceId: number) {
    setInvoiceErrors((current) => ({ ...current, [invoiceId]: "" }));
    try {
      const detail = await api<{ items?: InvoiceItem[] }>(
        `/purchases/${invoiceId}`,
      );
      setItemsByInvoice((current) => ({
        ...current,
        [invoiceId]: detail.items ?? [],
      }));
    } catch (error) {
      setInvoiceErrors((current) => ({
        ...current,
        [invoiceId]: errorText(error),
      }));
    }
  }

  async function toggleInvoice(invoiceId: number) {
    if (openInvoice === invoiceId) {
      setOpenInvoice(null);
      return;
    }
    setOpenInvoice(invoiceId);
    if (itemsByInvoice[invoiceId]) return;
    await loadInvoiceItems(invoiceId);
  }

  const itemName = (item: InvoiceItem) =>
    item.product_name ??
    ([item.phone_brand, item.phone_model].filter(Boolean).join(" ") || "—");

  const openSchedules = schedules?.filter((row) => row.status === "scheduled") ?? [];
  const upcomingSchedules = openSchedules.map((row) => ({
    row,
    hint: dueHint(row.due_date, clock()),
  }));
  const nearestSchedule = openSchedules[0] ?? null;
  const scheduledTotal = openSchedules.reduce((sum, row) => sum + row.amount, 0);
  const unpaidInvoiceCount = statement?.invoices.length ?? null;
  const overdueItems = (alert?.items ?? []).filter(
    (item) => item.supplier_id === supplier.id,
  );
  const overdueTotal = overdueItems.reduce((sum, item) => sum + item.amount, 0);
  const remainingTotal = statement?.total_remaining ?? 0;
  const availableTotal = Math.max(0, remainingTotal - scheduledTotal);
  const overScheduled = Math.max(0, scheduledTotal - remainingTotal);
  const invoiceRemaining = new Map(
    (statement?.invoices ?? []).map((invoice) => [invoice.number, invoice.remaining]),
  );
  // Scheduled rows are plans, not movements: they stay above the table and never touch its balance.
  const statementRows = statementViewLines(statement?.lines ?? [], invoiceRemaining)
    .filter((line) => line.type !== "schedule")
    .sort((a, b) => (b.at || b.date).localeCompare(a.at || a.date));
  const showRecorder = statementRows.some((line) => !!line.recorder);
  const scheduledPercent =
    remainingTotal > 0
      ? Math.min(100, Math.round((scheduledTotal / remainingTotal) * 100))
      : 0;

  return (
    <div className="space-y-6" data-testid="supplier-details">
      <div className="sticky -top-8 z-20 -mx-8 -mt-8 border-b border-slate-200 bg-surface px-8 pb-4 pt-8 flex items-start justify-between gap-4">
        <div className="min-w-0">
          <h1 className="truncate text-2xl font-bold text-slate-900">
            {supplier.name}
          </h1>
          <div className="mt-1 flex flex-wrap gap-x-5 gap-y-1 text-sm text-slate-600">
            {(() => {
              const categories = parseDetailCategories(supplier.categories);
              const labels = categories.map((key) => CATEGORY_LABELS[key] ?? key);
              const business = supplier.business?.trim() ?? "";
              const normalizedBusiness = normalizeArabic(business);
              const normalizedLabels = labels.map(normalizeArabic);
              const repeated =
                !!normalizedBusiness &&
                normalizedLabels.length > 0 &&
                (normalizedLabels.includes(normalizedBusiness) ||
                  normalizedLabels.join(" ") === normalizedBusiness);
              return (
                <>
                  {labels.map((label) => (
                    <span
                      key={label}
                      className="rounded-full bg-blue-50 px-2.5 py-1 text-xs font-semibold text-blue-700"
                    >
                      {label}
                    </span>
                  ))}
                  {business && !repeated && <span>النشاط: {business}</span>}
                </>
              );
            })()}
            {supplier.phone && (
              <span>
                الهاتف: <bdi dir="ltr">{digits(supplier.phone)}</bdi>
              </span>
            )}
            {supplier.address && <span>العنوان: {supplier.address}</span>}
            <span>{supplier.is_active === 1 ? "نشط" : "معطل"}</span>
          </div>
          {supplier.notes && (
            <div className="mt-1 text-sm text-slate-500">{supplier.notes}</div>
          )}
        </div>
        <div className="flex shrink-0 gap-2">
          {onNewPurchase &&
            supplier.is_active === 1 &&
            can("tab.purchases.new") && (
              <IconButton
                type="button"
                icon={FilePlus2}
                label="فاتورة شراء جديدة"
                variant="success"
                onClick={onNewPurchase}
              />
            )}
          {canManage && (
            <IconButton
              type="button"
              icon={Pencil}
              label="تعديل"
              variant="primary"
              onClick={onEdit}
            />
          )}
          <IconButton
            type="button"
            icon={ArrowRight}
            label="رجوع للموردين"
            onClick={onBack}
          />
        </div>
      </div>

      {message && (
        <div
          role="alert"
          className="rounded-xl border border-red-200 bg-red-50 p-3 text-sm text-red-700"
        >
          {message}
        </div>
      )}

      {canAccount && (summaryLoading || statementLoading) && (
        <p data-testid="cards-loading" className="text-sm text-slate-500">
          جاري التحميل…
        </p>
      )}
      {canAccount && summaryError && (
        <div role="alert" className="rounded-xl border border-red-200 bg-red-50 p-4 text-red-800">
          <p className="font-semibold">تعذّر تحميل ملخص المورد</p>
          <p className="mt-1 text-sm">{summaryError}</p>
        </div>
      )}
      {canAccount && (
      <Card>
        <div className="grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-5">
          <StatCard
            label="عدد الفواتير غير المسددة"
            value={unpaidInvoiceCount ?? "—"}
          />
          <StatCard
            label="إجمالي المشتريات"
            value={stats ? <Money value={stats.total_purchases} tone="inherit" /> : "—"}
          />
          <div
            data-testid="next-due-card"
            className={`rounded-[20px] border p-5 shadow-sm ${
              nearestSchedule && dueHint(nearestSchedule.due_date, clock()).overdue
                ? "border-red-200 bg-red-50 text-red-800"
                : "border-slate-200 bg-white text-slate-900"
            }`}
          >
            <p className="text-[13px] font-semibold text-slate-500">موعد السداد القادم</p>
            {nearestSchedule ? (
              (() => {
                const hint = dueHint(nearestSchedule.due_date, clock());
                return (
                  <>
                    <p className="mt-2 text-2xl font-bold">
                      {arabicDateShort(nearestSchedule.due_date, clock())}
                    </p>
                    <p
                      className={`mt-1 text-sm font-semibold ${
                        hint.overdue ? "text-red-700" : "text-emerald-700"
                      }`}
                    >
                      {hint.label}
                    </p>
                    <p className="mt-1 text-sm text-slate-600">
                      قيمة الدفعة{" "}
                      <Money value={nearestSchedule.amount} tone={hint.overdue ? "payable" : "inherit"} />
                    </p>
                  </>
                );
              })()
            ) : (
              <p className="mt-2 text-sm text-slate-500">
                {canSchedule ? "لا يوجد موعد" : "—"}
              </p>
            )}
          </div>
          <div className="rounded-[20px] border border-slate-200 bg-white p-5 shadow-sm">
            <p className="text-[13px] font-semibold text-slate-500">
              المجدول مقابل المتبقي
            </p>
            {canSchedule &&
            statement &&
            (scheduledTotal > 0 || remainingTotal > 0) ? (
              <>
                <p data-testid="scheduled-vs-remaining" className="mt-2 text-base font-medium">
                  <Money value={scheduledTotal} tone="inherit" /> من{" "}
                  <Money value={remainingTotal} tone="payable" />
                  {remainingTotal - scheduledTotal > 0 && (
                    <>
                      {" · "}
                      <Money value={remainingTotal - scheduledTotal} tone="payable" /> غير مجدول
                    </>
                  )}
                </p>
                {overScheduled > 0 && (
                  <p
                    role="alert"
                    data-testid="scheduled-over-remaining-card"
                    className="mt-2 rounded-lg bg-red-50 px-2 py-1 text-sm font-semibold text-red-700"
                  >
                    المجدول أكبر من المستحق بـ <Money value={overScheduled} tone="payable" />
                  </p>
                )}
                <div
                  dir="ltr"
                  className="mt-3 h-1.5 w-full overflow-hidden rounded-full bg-slate-100"
                >
                  <div
                    className="h-full rounded-full bg-brand transition-all"
                    style={{ width: `${scheduledPercent}%` }}
                  />
                </div>
              </>
            ) : (
              <p className="mt-2 text-sm font-normal text-slate-500">
                {canSchedule && statement ? "لا توجد جدولة" : "—"}
              </p>
            )}
          </div>
          {statement && remainingTotal > 0 ? (
            <StatCard
              label="باقي له"
              tone="payable"
              value={<Money value={remainingTotal} tone="inherit" />}
              action={
                canPay ? (
                  <Button
                    type="button"
                    variant="success"
                    className="h-9 px-3 text-sm"
                    onClick={() =>
                      panel === "pay" ? setPanel(null) : openPay(nearestSchedule)
                    }
                  >
                    سدّد دفعة
                  </Button>
                ) : undefined
              }
            />
          ) : (
            <StatCard
              label="باقي له"
              className="border-emerald-100 bg-emerald-50"
              value={
                <span className="text-2xl font-bold text-emerald-700">
                  {statement ? "لا يوجد مستحق" : "—"}
                </span>
              }
            />
          )}
        </div>
      </Card>
      )}

      {canPay && overdueItems.length > 0 && (
        <Card className="border-amber-200 bg-amber-50">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <div className="font-bold text-amber-900">
                حتى {arabicDate(today)}: يوجد {digits(overdueItems.length)} موعد سداد متأخر بقيمة{" "}
                <Money value={overdueTotal} tone="payable" />
              </div>
              <div className="mt-1 text-sm text-amber-800">
                {overdueItems.map((item) => (
                  <div key={item.id}>
                    {arabicDate(item.due_date)} —{" "}
                    <Money value={item.amount} tone="payable" />
                    {item.postpone_count > 0 && ` · أُجّل ${digits(item.postpone_count)} مرة`}
                  </div>
                ))}
              </div>
            </div>
            <div className="flex flex-wrap gap-2">
              {overdueItems.slice(0, 2).map((item) => (
                <Fragment key={item.id}>
                  <Button
                    type="button"
                    variant="success"
                    className="h-9 px-3 text-sm"
                    onClick={() => openPay(item)}
                  >
                    سدّد الآن
                  </Button>
                  <Button
                    type="button"
                    className="h-9 px-3 text-sm"
                    onClick={() => {
                      setTab("schedule");
                      setPostponeRequest({
                        ...item,
                        note: null,
                        status: "scheduled",
                        overdue: true,
                      });
                    }}
                  >
                    أجّل
                  </Button>
                </Fragment>
              ))}
            </div>
          </div>
        </Card>
      )}

      <div className="flex gap-2">
        {tabs.map((item) => (
          <Button
            key={item.key}
            type="button"
            variant={tab === item.key ? "primary" : "ghost"}
            className="h-10 px-4 text-sm"
            onClick={() => setTab(item.key)}
          >
            {item.label}
          </Button>
        ))}
      </div>

      {tab === "invoices" && (
        <Card>
          <div className="mb-4 flex flex-wrap items-end gap-2">
            <Field label="من تاريخ">
              <Input
                type="date"
                className="h-9 w-40 px-2 text-xs"
                value={from}
                onChange={(event) => {
                  setFrom(event.target.value);
                  setInvoicePage(1);
                }}
              />
            </Field>
            <Field label="إلى تاريخ">
              <Input
                type="date"
                className="h-9 w-40 px-2 text-xs"
                value={to}
                onChange={(event) => {
                  setTo(event.target.value);
                  setInvoicePage(1);
                }}
              />
            </Field>
            <Button
              type="button"
              variant="ghost"
              className="h-9 px-3 text-sm"
              onClick={() => {
                setFrom("");
                setTo("");
                setInvoicePage(1);
              }}
            >
              مسح
            </Button>
          </div>
          <TabState
            loading={invoicesLoading}
            error={invoicesError}
            empty={!invoices || invoices.items.length === 0}
            onRetry={() => setTabRevision((v) => v + 1)}
          >
          <Table>
            <thead>
              <tr>
                <th className="p-3">رقم الفاتورة</th>
                <th className="p-3">التاريخ</th>
                <th className="p-3">النوع</th>
                <th className="p-3">الإجمالي</th>
                <th className="p-3">الحالة</th>
                <th className="p-3">الأصناف</th>
              </tr>
            </thead>
            <tbody>
              {(!invoices || invoices.items.length === 0) && (
                <tr>
                  <td colSpan={6} className="p-6 text-center text-slate-500">
                    {invoices ? "لا توجد فواتير" : "جاري التحميل…"}
                  </td>
                </tr>
              )}
              {invoices?.items.map((invoice) => (
                <Fragment key={invoice.id}>
                  <tr className="border-t border-slate-100">
                    <td className="p-3 font-semibold">
                      <button
                        type="button"
                        className="text-blue-700 hover:underline"
                        onClick={() => void toggleInvoice(invoice.id)}
                      >
                        #{digits(invoice.number)}
                      </button>
                    </td>
                    <td className="p-3">
                      <bdi dir="ltr">{digits(invoice.invoice_date)}</bdi>
                    </td>
                    <td className="p-3">
                      {invoice.kind === "products" ? "منتجات" : "هواتف"}
                    </td>
                    <td className="p-3"><Money value={invoice.total} /></td>
                    <td className="p-3">
                      <StatusBadge status={invoice.status} />
                    </td>
                    <td className="p-3">
                      <Button
                        type="button"
                        variant="ghost"
                        className="h-9 px-3 text-sm"
                        onClick={() => void toggleInvoice(invoice.id)}
                      >
                        {openInvoice === invoice.id ? "إخفاء" : "عرض"}
                      </Button>
                    </td>
                  </tr>
                  {openInvoice === invoice.id && (
                    <tr className="bg-slate-50">
                      <td colSpan={6} className="p-3">
                        {!itemsByInvoice[invoice.id] ? (
                          invoiceErrors[invoice.id] ? (
                            <div className="flex items-center gap-3 text-red-700">
                              <span>{invoiceErrors[invoice.id]}</span>
                              <Button
                                type="button"
                                variant="ghost"
                                className="h-9 px-3 text-sm"
                                onClick={() => void loadInvoiceItems(invoice.id)}
                              >
                                إعادة المحاولة
                              </Button>
                            </div>
                          ) : (
                            "جاري التحميل…"
                          )
                        ) : (
                          <table className="w-full text-sm">
                            <thead>
                              <tr className="text-slate-500">
                                <th className="p-2 text-start">الصنف</th>
                                <th className="p-2 text-start">IMEI</th>
                                <th className="p-2 text-start">الكمية</th>
                                {canSeeCost && (
                                  <th className="p-2 text-start">سعر الوحدة</th>
                                )}
                                {canSeeCost && (
                                  <th className="p-2 text-start">الإجمالي</th>
                                )}
                              </tr>
                            </thead>
                            <tbody>
                              {itemsByInvoice[invoice.id]!.map((item) => (
                                <tr key={item.id}>
                                  <td className="p-2">{itemName(item)}</td>
                                  <td className="p-2">
                                    {item.imei ? (
                                      <bdi dir="ltr">{digits(item.imei)}</bdi>
                                    ) : (
                                      "—"
                                    )}
                                  </td>
                                  <td className="p-2">{digits(item.qty)}</td>
                                  {canSeeCost && (
                                    <td className="p-2">
                                      <Money value={item.unit_cost} />
                                    </td>
                                  )}
                                  {canSeeCost && (
                                    <td className="p-2">
                                      <Money value={item.line_total} />
                                    </td>
                                  )}
                                </tr>
                              ))}
                            </tbody>
                          </table>
                        )}
                      </td>
                    </tr>
                  )}
                </Fragment>
              ))}
            </tbody>
          </Table>
          </TabState>
          {invoices && (
            <Pager
              page={invoicePage}
              total={invoices.total}
              onChange={setInvoicePage}
            />
          )}
        </Card>
      )}

      {tab === "products" && (
        <Card>
          <TabState
            loading={productsLoading}
            error={productsError}
            empty={!products || products.length === 0}
            onRetry={() => setTabRevision((v) => v + 1)}
          >
          <Table>
            <thead>
              <tr>
                <th className="p-3">المنتج</th>
                <th className="p-3">إجمالي الكمية</th>
                {canSeeCost && <th className="p-3">إجمالي التكلفة</th>}
                <th className="p-3">عدد الفواتير</th>
                {canSeeCost && <th className="p-3">آخر سعر تكلفة</th>}
                <th className="p-3">آخر شراء</th>
              </tr>
            </thead>
            <tbody>
              {(!products || products.length === 0) && (
                <tr>
                  <td
                    colSpan={canSeeCost ? 6 : 4}
                    className="p-6 text-center text-slate-500"
                  >
                    {products ? "لا توجد أصناف" : "جاري التحميل…"}
                  </td>
                </tr>
              )}
              {products?.map((row) => (
                <tr key={row.product_id} className="border-t border-slate-100">
                  <td className="p-3 font-semibold">{row.name}</td>
                  <td className="p-3">{digits(row.total_qty)}</td>
                  {canSeeCost && <td className="p-3"><Money value={row.total_cost} /></td>}
                  <td className="p-3">{digits(row.invoice_count)}</td>
                  {canSeeCost && (
                    <td className="p-3"><Money value={row.last_unit_cost} /></td>
                  )}
                  <td className="p-3">
                    <bdi dir="ltr">{digits(row.last_invoice_date)}</bdi>
                  </td>
                </tr>
              ))}
            </tbody>
          </Table>
          </TabState>
        </Card>
      )}

      {tab === "phones" && (
        <Card>
          <div className="mb-4 max-w-sm">
            <Field label="بحث">
              <Input
                placeholder="IMEI أو الموديل أو الماركة"
                value={phoneSearch}
                onChange={(event) => {
                  setPhoneSearch(event.target.value);
                  setPhonePage(1);
                }}
              />
            </Field>
          </div>
          <TabState
            loading={phonesLoading}
            error={phonesError}
            empty={!phones || phones.items.length === 0}
            onRetry={() => setTabRevision((v) => v + 1)}
          >
          <Table>
            <thead>
              <tr>
                <th className="p-3">الهاتف</th>
                <th className="p-3">IMEI</th>
                {canSeeCost && <th className="p-3">التكلفة</th>}
                <th className="p-3">الفاتورة</th>
                <th className="p-3">التاريخ</th>
                <th className="p-3">حالة الهاتف</th>
              </tr>
            </thead>
            <tbody>
              {(!phones || phones.items.length === 0) && (
                <tr>
                  <td
                    colSpan={canSeeCost ? 6 : 5}
                    className="p-6 text-center text-slate-500"
                  >
                    {phones ? "لا توجد هواتف" : "جاري التحميل…"}
                  </td>
                </tr>
              )}
              {phones?.items.map((row) => (
                <tr key={row.phone_id} className="border-t border-slate-100">
                  <td className="p-3">
                    <div className="font-semibold">
                      {row.brand} {row.model}
                    </div>
                    <div className="text-xs text-slate-500">
                      {[row.storage, row.color].filter(Boolean).join(" · ")}
                    </div>
                  </td>
                  <td className="p-3">
                    <bdi dir="ltr">{digits(row.imei)}</bdi>
                  </td>
                  {canSeeCost && <td className="p-3"><Money value={row.unit_cost} /></td>}
                  <td className="p-3">
                    #{digits(row.invoice_number)}{" "}
                    {row.invoice_status === "void" && (
                      <span className="text-xs text-red-600">(ملغاة)</span>
                    )}
                  </td>
                  <td className="p-3">
                    <bdi dir="ltr">{digits(row.invoice_date)}</bdi>
                  </td>
                  <td className="p-3">
                    {PHONE_STATUS[row.status] ?? row.status}
                  </td>
                </tr>
              ))}
            </tbody>
          </Table>
          </TabState>
          {phones && (
            <Pager
              page={phonePage}
              total={phones.total}
              onChange={setPhonePage}
            />
          )}
        </Card>
      )}

      {tab === "statement" && (
        <Card>
          {statementError ? (
            <div role="alert" className="rounded-xl border border-red-200 bg-red-50 p-4 text-red-800">
              <p className="font-semibold">تعذّر تحميل كشف الحساب</p>
              <p className="mt-1 text-sm">{statementError}</p>
              <Button
                type="button"
                variant="ghost"
                className="mt-3 h-9 px-3 text-sm"
                onClick={() => void reloadStatement()}
              >
                إعادة المحاولة
              </Button>
            </div>
          ) : (
          <>
          <div className="flex flex-wrap items-end gap-2">
            <Field label="الحالة">
              <Select
                aria-label="حالة السداد"
                value={statementStatus}
                onChange={(event) =>
                  setStatementStatus(event.target.value as "all" | "paid" | "unpaid")
                }
              >
                <option value="all">الكل</option>
                <option value="paid">مسدد</option>
                <option value="unpaid">غير مسدد</option>
              </Select>
            </Field>
            <Field label="من تاريخ">
              <Input
                type="date"
                aria-label="من تاريخ الحساب"
                value={statementFrom}
                onChange={(event) => setStatementFrom(event.target.value)}
              />
            </Field>
            <Field label="إلى تاريخ">
              <Input
                type="date"
                aria-label="إلى تاريخ الحساب"
                value={statementTo}
                onChange={(event) => setStatementTo(event.target.value)}
              />
            </Field>
          </div>
          {upcomingSchedules.length > 0 && (
            <div data-testid="upcoming-schedules" className="rounded-xl border border-slate-200 bg-slate-50 p-3">
              <h3 className="mb-2 text-sm font-bold text-slate-800">مواعيد قادمة</h3>
              <div className="flex flex-wrap gap-x-6 gap-y-2 text-xs text-slate-600">
                {upcomingSchedules.map(({ row, hint }) => (
                  <span key={row.id} className="inline-flex flex-wrap items-center gap-x-2">
                    <strong className="text-slate-800">
                      {arabicDateShort(row.due_date, clock())}
                    </strong>
                    <Money value={row.amount} tone="inherit" />
                    <span
                      className={`rounded-full px-2 py-0.5 font-semibold ${
                        hint.overdue
                          ? "bg-red-50 text-red-700"
                          : "bg-emerald-50 text-emerald-700"
                      }`}
                    >
                      {hint.overdue ? "متأخر" : "قادم"}
                    </span>
                  </span>
                ))}
              </div>
            </div>
          )}
          {statementLoading && !statement ? (
            <p className="p-6 text-center text-slate-500">جاري التحميل…</p>
          ) : (
            <Table>
              <thead>
                <tr>
                  <th className="p-3">التاريخ</th>
                  <th className="p-3">النوع</th>
                  <th className="p-3">المبلغ</th>
                  <th className="p-3">الطريقة / الخزنة</th>
                  <th className="p-3">الحالة</th>
                  <th className="p-3">الرصيد بعده</th>
                  {showRecorder && <th className="p-3">سجّلها</th>}
                </tr>
              </thead>
              <tbody>
                {statementRows.length === 0 && (
                  <tr>
                    <td colSpan={showRecorder ? 7 : 6} className="p-6 text-center text-slate-500">
                      لا توجد حركات مطابقة
                    </td>
                  </tr>
                )}
                {statementRows.map((line, index) => {
                  const expandable = line.foldedPayments.length > 0;
                  const expanded = !!expandedPayments[line.key];
                  const toggle = () =>
                    setExpandedPayments((previous) => ({
                      ...previous,
                      [line.key]: !previous[line.key],
                    }));
                  return (
                    <Fragment key={line.key}>
                      <tr
                        data-testid={`statement-row-${line.key}`}
                        aria-expanded={expandable ? expanded : undefined}
                        tabIndex={expandable ? 0 : undefined}
                        onClick={expandable ? toggle : undefined}
                        onKeyDown={
                          expandable
                            ? (event) => {
                                if (event.key === "Enter" || event.key === " ") {
                                  event.preventDefault();
                                  toggle();
                                }
                              }
                            : undefined
                        }
                        className={`border-t border-slate-100 ${index === 0 ? "font-bold" : ""} ${expandable ? "cursor-pointer hover:bg-slate-50" : ""}`}
                      >
                        <td className="p-3">{arabicDateTime(line.at, line.date)}</td>
                        <td className="p-3 font-semibold">
                          {line.typeLabel}
                          {expandable && (
                            <span className="ms-2 text-xs text-slate-400">
                              {expanded ? "▴" : "▾"}
                            </span>
                          )}
                        </td>
                        <td className="p-3">
                          <Money value={line.displayAmount} tone="inherit" />
                        </td>
                        <td className="p-3">
                          <div>{line.displayMethod}</div>
                          {line.schedule_date && line.schedule_date !== line.date && (
                            <div className="text-xs text-slate-500">
                              عن موعد {arabicDate(line.schedule_date)}
                            </div>
                          )}
                        </td>
                        <td className="p-3">{line.statusText}</td>
                        <td className="p-3">
                          <Money value={line.balance_after} tone="inherit" />
                        </td>
                        {showRecorder && <td className="p-3">{line.recorder ?? "—"}</td>}
                      </tr>
                      {expandable && expanded && (
                        <tr data-testid={`payment-details-${line.key}`}>
                          <td
                            colSpan={showRecorder ? 7 : 6}
                            className="bg-slate-50 px-6 py-2 text-xs text-slate-600"
                          >
                            <div className="font-semibold">دفعات وقت الشراء</div>
                            {line.foldedPayments.map((payment) => (
                              <div
                                key={payment.key}
                                className="flex flex-wrap items-center gap-x-4 gap-y-1 py-1"
                              >
                                <span>{arabicDateTime(payment.at, payment.date)}</span>
                                <span>{paymentMethodLabel(payment)}</span>
                                <Money value={-payment.amount} tone="inherit" />
                                {payment.recorder && <span>سجّلها {payment.recorder}</span>}
                              </div>
                            ))}
                          </td>
                        </tr>
                      )}
                    </Fragment>
                  );
                })}
              </tbody>
            </Table>
          )}
          </>
          )}
        </Card>
      )}

      {tab === "schedule" && (canSchedule || canPay) && (
        <SupplierSchedule
          supplierId={supplier.id}
          rows={schedules}
          loading={scheduleLoading}
          error={scheduleError}
          canManage={canSchedule}
          canPay={canPay}
          remaining={remainingTotal}
          scheduled={scheduledTotal}
          available={availableTotal}
          overage={overScheduled}
          onReload={() => void reloadSchedules()}
          onPay={(row) => openPay(row)}
          postponeRequest={postponeRequest}
          onPostponeHandled={clearPostponeRequest}
        />
      )}

      <Modal
        open={panel === "pay" && canPay}
        title="سدّد دفعة"
        size="md"
        mode="form"
        onClose={() => {
          setPanel(null);
          setPayError("");
          setPayPlan(null);
        }}
        footer={
          <div className="flex flex-wrap gap-2">
            <Button
              type="button"
              variant="success"
              disabled={payBusy}
              onClick={() => void payDebt()}
            >
              {payBusy ? "جاري التحقق…" : "احسب التحصيل"}
            </Button>
            {payPlan && payPlan.length > 0 && (
              <Button
                type="button"
                disabled={payBusy}
                onClick={() => void commitPayment()}
              >
                تأكيد الدفع
              </Button>
            )}
            <Button
              type="button"
              variant="ghost"
              onClick={() => {
                setPanel(null);
                setPayError("");
                setPayPlan(null);
              }}
            >
              إلغاء
            </Button>
          </div>
        }
      >
        <div className="space-y-3">
          <ErrorSummary form={form} />
          <div className="grid gap-3 md:grid-cols-2">
            <FormField id="payAmount" label="المبلغ (ج.م)" form={form}>
              <Input
                inputMode="decimal"
                dir="ltr"
                value={payAmount}
                onChange={(event) => setPayAmount(event.target.value)}
              />
            </FormField>
            <FormField id="payNote" label="ملاحظة (اختياري)" form={form}>
              <Input
                maxLength={300}
                value={payNote}
                onChange={(event) => setPayNote(event.target.value)}
              />
            </FormField>
          </div>
          {payError && (
            <div role="alert" className="rounded-xl bg-red-50 p-3 text-sm text-red-700">
              {payError}
            </div>
          )}
          {payPlan && payPlan.length > 0 && (
            <div className="rounded-xl bg-white border border-slate-200 p-3 space-y-2">
              <div className="font-semibold">التحصيل المتوقع:</div>
              <ul className="space-y-1">
                {payPlan.map((row) => (
                  <li key={row.doc_id} className="flex justify-between gap-3">
                    <span>فاتورة #{digits(row.invoice_number)}</span>
                    <strong>
                      <Money value={row.amount} />
                    </strong>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </div>
      </Modal>
    </div>
  );
}
