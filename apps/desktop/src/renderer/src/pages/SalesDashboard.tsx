import { clearQuickAction, peekQuickAction } from "../lib/quickActions";
import { useCallback, useEffect, useMemo, useState, type ReactNode } from "react";
import { CalendarRange, CreditCard, FilePlus2, HandCoins, Printer, ReceiptText, RotateCcw, TrendingDown, TrendingUp } from "lucide-react";
import { paymentAccountLabel } from "@cashier/shared";
import { api, ApiRequestError } from "../lib/api";
import { ReturnPanel } from "../components/ReturnPanel";
import { SaleCreatePage } from "./SaleCreatePage";
import { SaleDetailDialog } from "../components/SaleDetailDialog";
import { usePermissions } from "../lib/usePermissions";
import {
  ActionMenu,
  Button,
  Card as BaseCard,
  Field,
  Input,
  Modal,
  Money,
  Select,
  StatCard,
  Table,
  arabicDateTime,
  formatAmount,
  formatCount,
} from "../components/ui";
import { Tabs, type TabItem } from "../components/Tabs";
import { useToast } from "../components/Toast";
import type { SaleCustomer } from "../lib/customers";

type Page<T> = { items: T[]; page: number; page_size: number; total: number };
type Summary = {
  day_sales: number;
  day_count: number;
  month_sales: number;
  month_profit: number;
  month_returns: number;
  month_unpaid: number;
  customer_due: number;
};
type Sale = {
  paid?: number;
  id: number;
  number: number;
  invoice_date: string;
  created_at: string;
  sale_kind: "products" | "phones" | "mixed" | null;
  item_count: number;
  customer_name: string | null;
  customer_phone: string | null;
  total: number;
  returned_total: number;
  return_status: "none" | "partial" | "full";
  payment_methods: string | null;
  seller_name: string | null;
  seller_id: number | null;
  remaining: number;
  payment_status: "paid" | "partial" | "unpaid";
  profit: number;
  status: string;
};
type Return = {
  id: number;
  number: number;
  invoice_number: number | null;
  return_date: string;
  total_refund: number;
  refund_methods: string | null;
  recorded_by: string | null;
  reason: string | null;
  customer_name: string | null;
};

type PaymentOption = { code: string; name: string; type: string; identifier?: string | null };
type CategoryOption = { id: number; name: string; is_active: number };
type FilterOptions = { payment_methods: PaymentOption[]; categories: CategoryOption[] };

const EMPTY_FILTERS: FilterOptions = { payment_methods: [], categories: [] };

function parseMethods(raw: string | null): Array<{ code: string; amount: number }> {
  if (!raw) return [];
  return raw
    .split(",")
    .map((part) => {
      const [code, amount] = part.split(":");
      return { code: code ?? "", amount: Number(amount ?? 0) };
    })
    .filter((item) => item.code && Number.isFinite(item.amount));
}

/** Labels come from the account record (code/type), never from comparing Arabic names. */
function methodLabel(code: string, accounts: PaymentOption[]): string {
  const account = accounts.find((a) => a.code === code);
  if (account) return paymentAccountLabel(account);
  const type = code.startsWith("instapay")
    ? "instapay"
    : code.startsWith("wallet")
      ? "wallet"
      : "cash";
  return paymentAccountLabel({ code, type });
}

function paymentCell(raw: string | null, accounts: PaymentOption[]): ReactNode {
  const methods = parseMethods(raw);
  if (!methods.length) return "آجل";
  return methods.map((m) => `${methodLabel(m.code, accounts)} ${formatAmount(m.amount)}`).join(" · ");
}

function Card(props: { children: ReactNode; className?: string }) {
  return <BaseCard {...props} />;
}

function returnBadge(status: Sale["return_status"]) {
  if (status === "full")
    return <span className="mr-2 rounded-full bg-violet-50 px-2 py-0.5 text-xs font-semibold text-violet-700">مرتجع كلي</span>;
  if (status === "partial")
    return <span className="mr-2 rounded-full bg-violet-50 px-2 py-0.5 text-xs font-semibold text-violet-700">مرتجع جزئي</span>;
  return null;
}

export function SalesDashboard({
  prefillCustomer = null,
  onPrefillUsed,
  focusInvoiceId = null,
  onFocusUsed,
}: {
  prefillCustomer?: SaleCustomer | null;
  onPrefillUsed?: () => void;
  /** Invoice chosen in the global search: open its details. */
  focusInvoiceId?: number | null;
  onFocusUsed?: () => void;
} = {}) {
  const { can, isOwner } = usePermissions();
  const toast = useToast();
  const [active, setActive] = useState("invoices");
  const [summary, setSummary] = useState<Summary | null>(null);
  const [summaryLoading, setSummaryLoading] = useState(true);
  const [summaryError, setSummaryError] = useState("");
  const [data, setData] = useState<Page<Sale> | null>(null);
  const [returns, setReturns] = useState<Page<Return> | null>(null);
  const [sellers, setSellers] = useState<Array<{ id: number; name: string }>>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [detailId, setDetailId] = useState<number | null>(null);
  useEffect(() => {
    if (focusInvoiceId == null) return;
    setActive("invoices");
    setDetailId(focusInvoiceId);
    onFocusUsed?.();
  }, [focusInvoiceId]);
  const [createOpen, setCreateOpen] = useState(() => peekQuickAction("sale"));
  useEffect(() => {
    clearQuickAction("sale");
  }, []);
  const [createDirty, setCreateDirty] = useState(false);
  const [returnInvoice, setReturnInvoice] = useState<{ id: number; number: number } | null>(null);
  const [filterOptions, setFilterOptions] = useState<FilterOptions>(EMPTY_FILTERS);
  const [search, setSearch] = useState("");
  const [kind, setKind] = useState("");
  const [method, setMethod] = useState("");
  const [seller, setSeller] = useState("");
  const [paymentStatus, setPaymentStatus] = useState("");
  const [returnFilter, setReturnFilter] = useState("all");
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [page, setPage] = useState(1);
  const [returnsPage, setReturnsPage] = useState(1);

  const closeCreate = useCallback(() => {
    setCreateOpen(false);
    setCreateDirty(false);
    onPrefillUsed?.();
  }, [onPrefillUsed]);

  useEffect(() => {
    if (prefillCustomer) setCreateOpen(true);
  }, [prefillCustomer]);

  const tabs: TabItem[] = useMemo(
    () => [
      { key: "invoices", label: "الفواتير", icon: CreditCard },
      { key: "returns", label: "المرتجعات", icon: RotateCcw },
    ],
    [],
  );
  const hasFilters = Boolean(search || kind || method || seller || paymentStatus || returnFilter !== "all" || from || to);

  useEffect(() => {
    setSummaryLoading(true);
    setSummaryError("");
    api<Summary>("/sales/dashboard/summary")
      .then((data) => {
        setSummary(data);
        setSummaryError("");
      })
      .catch((e) => {
        setSummary(null);
        setSummaryError(e instanceof ApiRequestError ? e.messageAr : "تعذر تحميل ملخص المبيعات");
      })
      .finally(() => setSummaryLoading(false));
    api<FilterOptions>("/sales/dashboard/filters")
      .then(setFilterOptions)
      .catch(() => setFilterOptions(EMPTY_FILTERS));
    if (isOwner) api<Array<{ id: number; name: string }>>("/sales/dashboard/sellers").then(setSellers).catch(() => setSellers([]));
  }, [isOwner]);

  useEffect(() => {
    if (active !== "invoices") return;
    setLoading(true);
    setError("");
    const q = new URLSearchParams({ page: String(page), page_size: "10", search, return_filter: returnFilter });
    if (kind === "phones") q.set("has_phone", "1");
    else if (kind.startsWith("category:")) q.set("category_id", kind.slice("category:".length));
    if (method) q.set("payment_method", method);
    if (paymentStatus) q.set("payment_status", paymentStatus);
    if (isOwner && seller) q.set("seller_id", seller);
    if (isOwner && from) q.set("date_from", from);
    if (isOwner && to) q.set("date_to", to);
    api<Page<Sale>>(`/sales/dashboard?${q}`)
      .then(setData)
      .catch((e) => setError(e instanceof ApiRequestError ? e.messageAr : "تعذر تحميل فواتير المبيعات"))
      .finally(() => setLoading(false));
  }, [active, page, search, kind, method, paymentStatus, seller, returnFilter, from, to, isOwner]);

  useEffect(() => {
    if (active !== "returns") return;
    setLoading(true);
    const q = new URLSearchParams({ page: String(returnsPage), page_size: "10", search });
    if (isOwner && from) q.set("date_from", from);
    if (isOwner && to) q.set("date_to", to);
    api<Page<Return>>(`/sales/dashboard/returns?${q}`)
      .then(setReturns)
      .catch(() => setReturns(null))
      .finally(() => setLoading(false));
  }, [active, returnsPage, search, from, to, isOwner]);

  function open(row: Sale) {
    setDetailId(row.id);
  }

  async function printReceipt(row: Sale) {
    try {
      await api(`/print/sales/${row.id}`, { method: "POST" });
      toast.toast({ kind: "success", title: "تم إعادة طباعة الإيصال", message: "" });
    } catch (e) {
      toast.toast({ kind: "error", title: e instanceof ApiRequestError ? e.messageAr : "تعذرت الطباعة", message: "" });
    }
  }

  function clear() {
    setSearch("");
    setKind("");
    setMethod("");
    setSeller("");
    setPaymentStatus("");
    setReturnFilter("all");
    setFrom("");
    setTo("");
    setPage(1);
    setReturnsPage(1);
  }

  const showStatus = Boolean(data?.items.some((item) => item.status === "void"));
  const pages = Math.max(1, Math.ceil((data?.total ?? 0) / (data?.page_size ?? 10)));
  const returnPages = Math.max(1, Math.ceil((returns?.total ?? 0) / (returns?.page_size ?? 10)));

  return (
    <div className="space-y-6" data-testid="sales-dashboard">
      <div className="sticky -top-8 z-20 -mx-8 -mt-8 flex flex-wrap items-end justify-between gap-3 border-b border-slate-200 bg-surface px-8 pb-4 pt-8">
        <div className="flex items-center gap-3">
          <CreditCard className="h-7 w-7 text-brand" aria-hidden="true" />
          <div>
            <h1 className="text-2xl font-bold">المبيعات</h1>
            <p className="mt-1 text-slate-500">فواتير البيع والمرتجعات</p>
          </div>
        </div>
        <Button variant="primary" onClick={() => setCreateOpen(true)}>
          <FilePlus2 className="ml-2 inline-block h-4 w-4" aria-hidden="true" />
          فاتورة بيع جديدة
        </Button>
      </div>
      {error && <div className="rounded-xl border border-red-200 bg-red-50 p-4 text-red-700">{error}</div>}
      {summaryError && !summaryLoading && (
        <div role="alert" className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">
          {summaryError}
        </div>
      )}
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <StatCard compact
          label="مبيعات اليوم"
          value={summaryError ? "—" : <Money compact value={summary?.day_sales ?? 0} tone="inherit" />}
          note={`${formatCount(summary?.day_count ?? 0)} فاتورة`}
          icon={ReceiptText}
          tone="blue"
          loading={summaryLoading}
        />
        {isOwner && (
          <StatCard compact
            label="مبيعات الشهر"
            value={summaryError ? "—" : <Money compact value={summary?.month_sales ?? 0} tone="inherit" />}
            icon={CalendarRange}
            tone="blue"
            loading={summaryLoading}
          />
        )}
        {can("view.cost") && (
          <StatCard compact
            label="ربح الشهر"
            value={summaryError ? "—" : <Money compact value={summary?.month_profit ?? 0} tone="inherit" />}
            note={`بعد المرتجعات · منها آجل لم يُحصّل ${formatAmount(summary?.month_unpaid ?? 0)}`}
            icon={(summary?.month_profit ?? 0) < 0 ? TrendingDown : TrendingUp}
            tone={summaryError ? "neutral" : (summary?.month_profit ?? 0) < 0 ? "danger" : (summary?.month_profit ?? 0) > 0 ? "success" : "neutral"}
            loading={summaryLoading}
          />
        )}
        {isOwner && (
          <StatCard compact
            label="مرتجعات الشهر"
            value={summaryError ? "—" : <Money compact value={summary?.month_returns ?? 0} tone="inherit" />}
            icon={RotateCcw}
            tone={summaryError ? "neutral" : (summary?.month_returns ?? 0) > 0 ? "warning" : "neutral"}
            loading={summaryLoading}
          />
        )}
        {isOwner && (summary?.customer_due ?? 0) > 0 && (
          <StatCard compact
            label="مستحق على العملاء"
            value={summaryError ? "—" : <Money compact value={summary!.customer_due} tone="inherit" />}
            note="باقي على العملاء"
            icon={HandCoins}
            tone="warning"
            loading={summaryLoading}
          />
        )}
      </div>
      <Tabs tabs={tabs} active={active} onChange={(key) => { setActive(key); setDetailId(null); setReturnInvoice(null); }} />

      {active === "invoices" ? (
        <Card>
          <div className="mb-5 grid grid-cols-1 gap-3 md:grid-cols-8">
            <Field label="بحث">
              <Input value={search} onChange={(e) => { setSearch(e.target.value); setPage(1); }} placeholder="رقم الفاتورة / اسم أو تليفون العميل / IMEI" />
            </Field>
            <Field label="النوع">
              <Select value={kind} onChange={(e) => { setKind(e.target.value); setPage(1); }}>
                <option value="">الكل</option>
                <option value="phones">هواتف</option>
                {filterOptions.categories
                  .filter((c) => c.name !== "هواتف")
                  .map((c) => <option key={c.id} value={`category:${c.id}`}>{c.name}</option>)}
              </Select>
            </Field>
            <Field label="طريقة الدفع">
              <Select value={method} onChange={(e) => { setMethod(e.target.value); setPage(1); }}>
                <option value="">الكل</option>
                {filterOptions.payment_methods.map((m) => (
                  <option key={m.code} value={m.code}>{paymentAccountLabel(m)}</option>
                ))}
              </Select>
            </Field>
            <Field label="الحالة">
              <Select value={paymentStatus} onChange={(e) => { setPaymentStatus(e.target.value); setPage(1); }}>
                <option value="">الكل</option>
                <option value="paid">مسدد</option>
                <option value="partial">جزئي</option>
                <option value="unpaid">آجل</option>
              </Select>
            </Field>
            {isOwner && (
              <Field label="البائع">
                <Select value={seller} onChange={(e) => { setSeller(e.target.value); setPage(1); }}>
                  <option value="">كل البائعين</option>
                  {sellers.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
                </Select>
              </Field>
            )}
            <Field label="الشرائح">
              <div className="flex h-[46px] items-center gap-1 rounded-xl border border-line bg-white p-1">
                {[
                  { value: "all", label: "الكل" },
                  { value: "has_return", label: "عليها مرتجع" },
                ].map((item) => (
                  <button key={item.value} type="button" aria-pressed={returnFilter === item.value} className={`rounded-lg px-2 py-1 text-xs font-semibold ${returnFilter === item.value ? "bg-brand text-white" : "text-slate-600 hover:bg-slate-100"}`} onClick={() => { setReturnFilter(item.value); setPage(1); }}>{item.label}</button>
                ))}
              </div>
            </Field>
            {isOwner && <Field label="من"><Input type="date" value={from} onChange={(e) => { setFrom(e.target.value); setPage(1); }} /></Field>}
            {isOwner && <Field label="إلى"><Input type="date" value={to} onChange={(e) => { setTo(e.target.value); setPage(1); }} /></Field>}
            <div className="flex items-end">
              <Button type="button" variant="ghost" className="mb-0 h-[46px] shrink-0 px-3" disabled={!hasFilters} onClick={clear}>مسح</Button>
            </div>
          </div>
          {loading && !data ? (
            <div className="space-y-3 py-6" data-testid="sales-invoices-skeleton">
              {[0, 1, 2].map((i) => <div key={i} className="h-12 animate-pulse rounded-xl bg-slate-100" />)}
            </div>
          ) : !data?.items.length ? (
            <div className="py-8 text-center text-slate-500">لا توجد فواتير مبيعات</div>
          ) : (
            <>
              {loading && <p className="mb-2 text-xs text-slate-500" data-testid="sales-refreshing">جاري التحديث…</p>}
              <Table>
                <thead>
                  <tr>
                    <th className="p-3">رقم الفاتورة</th>
                    <th className="p-3">التاريخ والساعة</th>
                    <th className="p-3">العميل</th>
                    <th className="p-3">النوع</th>
                    <th className="p-3">عدد الأصناف</th>
                    <th className="p-3">الإجمالي</th>
                    <th className="p-3">طريقة الدفع</th>
                    {isOwner && <th className="p-3">البائع</th>}
                    {can("view.cost") && <th className="p-3">الربح</th>}
                    {showStatus && <th className="p-3">الحالة</th>}
                    <th className="p-3" aria-label="خيارات" />
                  </tr>
                </thead>
                <tbody>
                  {data.items.map((row) => (
                    <tr key={row.id} className="cursor-pointer border-t hover:bg-slate-50" onClick={() => void open(row)}>
                      <td className="p-3 font-bold">
                        <bdi dir="ltr">#{row.number}</bdi>
                        {returnBadge(row.return_status)}
                      </td>
                      <td className="p-3">{arabicDateTime(row.created_at, row.invoice_date)}</td>
                      <td className="p-3">{row.customer_name || "عميل نقدي"}</td>
                      <td className="p-3">{row.sale_kind === "phones" ? "هواتف" : row.sale_kind === "mixed" ? "مختلط" : "منتجات"}</td>
                      <td className="p-3">{formatCount(row.item_count ?? 0)}</td>
                      <td className="p-3">
                        <Money value={row.total} />
                        {row.returned_total > 0 && <span className="mt-1 block text-xs text-slate-500">مرتجع −<Money value={row.returned_total} tone="inherit" /></span>}
                        {row.remaining > 0 && <span className="mt-1 block text-xs text-amber-700">باقي {formatAmount(row.remaining)}</span>}
                      </td>
                      <td className="p-3">{paymentCell(row.payment_methods, filterOptions.payment_methods)}</td>
                      {isOwner && <td className="p-3">{row.seller_name || "—"}</td>}
                      {can("view.cost") && <td className="p-3"><Money value={row.profit} tone="inherit" /></td>}
                      {showStatus && <td className="p-3">{row.status === "posted" ? "معتمدة" : row.status === "void" ? "ملغية" : row.status}</td>}
                      <td className="p-3" onClick={(e) => e.stopPropagation()}>
                        <ActionMenu
                          label={`خيارات الفاتورة ${row.number}`}
                          testId={`sale-menu-${row.id}`}
                          items={[
                            { label: "التفاصيل", onSelect: () => void open(row) },
                            ...(can("action.print.sale")
                              ? [{ label: "إعادة طباعة الإيصال", icon: Printer, onSelect: () => void printReceipt(row) }]
                              : []),
                            ...(can("action.sale.return")
                              ? [{
                                  label: "مرتجع",
                                  icon: RotateCcw,
                                  testId: "sale-row-return",
                                  onSelect: () => {
                                    setDetailId(null);
                                    setReturnInvoice({ id: row.id, number: row.number });
                                  },
                                }]
                              : []),
                          ]}
                        />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </Table>
              <div className="mt-4 flex items-center justify-between text-sm">
                <span>إجمالي النتائج: {formatCount(data.total)}</span>
                <div className="flex gap-2">
                  <Button variant="ghost" className="h-9 px-3" disabled={page <= 1} onClick={() => setPage(page - 1)}>السابق</Button>
                  <span className="py-2">صفحة {formatCount(page)} من {formatCount(pages)}</span>
                  <Button variant="ghost" className="h-9 px-3" disabled={page >= pages} onClick={() => setPage(page + 1)}>التالي</Button>
                </div>
              </div>
            </>
          )}
        </Card>
      ) : (
        <Card>
          <div className="mb-5 grid grid-cols-1 gap-3 md:grid-cols-4">
            <Field label="بحث"><Input value={search} onChange={(e) => { setSearch(e.target.value); setReturnsPage(1); }} placeholder="رقم المرتجع" /></Field>
            {isOwner && <Field label="من"><Input type="date" value={from} onChange={(e) => { setFrom(e.target.value); setReturnsPage(1); }} /></Field>}
            {isOwner && <Field label="إلى"><Input type="date" value={to} onChange={(e) => { setTo(e.target.value); setReturnsPage(1); }} /></Field>}
            <div className="flex items-end"><Button variant="ghost" className="mb-0 h-[46px] shrink-0 px-3" disabled={!hasFilters} onClick={clear}>مسح</Button></div>
          </div>
          {loading && !returns ? (
            <div className="space-y-3 py-6" data-testid="sales-returns-skeleton">
              {[0, 1, 2].map((i) => <div key={i} className="h-12 animate-pulse rounded-xl bg-slate-100" />)}
            </div>
          ) : !returns?.items.length ? (
            <div className="py-8 text-center text-slate-500">لا توجد مرتجعات</div>
          ) : (
            <>
              {loading && <p className="mb-2 text-xs text-slate-500" data-testid="sales-refreshing">جاري التحديث…</p>}
              <Table>
                <thead><tr>
                  <th className="p-3">رقم المرتجع</th>
                  <th className="p-3">التاريخ</th>
                  <th className="p-3">العميل</th>
                  <th className="p-3">المبلغ</th>
                  <th className="p-3">طريقة الرد</th>
                  <th className="p-3">اللي سجّله</th>
                  <th className="p-3">السبب</th>
                </tr></thead>
                <tbody>
                  {returns.items.map((row) => (
                    <tr key={row.id} className="border-t">
                      <td className="p-3 font-bold"><bdi dir="ltr">#{row.number}</bdi><span className="mr-2 text-xs font-normal text-slate-500">فاتورة #{row.invoice_number ?? "—"}</span></td>
                      <td className="p-3">{arabicDateTime(null, row.return_date)}</td>
                      <td className="p-3">{row.customer_name || "عميل نقدي"}</td>
                      <td className="p-3"><Money value={row.total_refund} /></td>
                      <td className="p-3">{paymentCell(row.refund_methods, filterOptions.payment_methods)}</td>
                      <td className="p-3">{row.recorded_by || "—"}</td>
                      <td className="p-3">{row.reason || "—"}</td>
                    </tr>
                  ))}
                </tbody>
              </Table>
              <div className="mt-4 flex items-center justify-between text-sm">
                <span>إجمالي النتائج: {formatCount(returns.total)}</span>
                <div className="flex gap-2">
                  <Button variant="ghost" className="h-9 px-3" disabled={returnsPage <= 1} onClick={() => setReturnsPage(returnsPage - 1)}>السابق</Button>
                  <span className="py-2">صفحة {formatCount(returnsPage)} من {formatCount(returnPages)}</span>
                  <Button variant="ghost" className="h-9 px-3" disabled={returnsPage >= returnPages} onClick={() => setReturnsPage(returnsPage + 1)}>التالي</Button>
                </div>
              </div>
            </>
          )}
        </Card>
      )}

      <SaleDetailDialog
        invoiceId={detailId}
        onClose={() => setDetailId(null)}
        onReturn={(invoice) => {
          setDetailId(null);
          setReturnInvoice({ id: invoice.id, number: invoice.number });
        }}
      />
      <Modal
        open={createOpen}
        mode="form"
        dirty={createDirty}
        size="xl"
        title="فاتورة بيع جديدة"
        testId="sale-create"
        onClose={closeCreate}
      >
        <SaleCreatePage
          initialCustomer={prefillCustomer}
          onCustomerUsed={onPrefillUsed}
          onDirtyChange={setCreateDirty}
        />
      </Modal>
      <Modal
        open={returnInvoice !== null}
        mode="form"
        size="lg"
        title={`تسجيل مرتجع للفاتورة #${returnInvoice?.number ?? ""}`}
        testId="sale-return"
        actions={
          <Button type="button" variant="ghost" onClick={() => setReturnInvoice(null)}>
            رجوع للوحة المبيعات
          </Button>
        }
        onClose={() => setReturnInvoice(null)}
      >
        <ReturnPanel
          kind="sale"
          invoiceId={returnInvoice?.id ?? 0}
          invoiceNumber={returnInvoice?.number ?? 0}
          onClose={() => setReturnInvoice(null)}
          onDone={() => setReturnInvoice(null)}
        />
      </Modal>
    </div>
  );
}
