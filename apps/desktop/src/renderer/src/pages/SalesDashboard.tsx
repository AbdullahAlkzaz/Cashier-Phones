import { useEffect, useMemo, useState, type ReactNode } from "react";
import {
  CreditCard,
  FilePlus2,
  MoreHorizontal,
  Printer,
  RotateCcw,
  X,
} from "lucide-react";
import { api, ApiRequestError } from "../lib/api";
import { usePermissions } from "../lib/usePermissions";
import {
  Button,
  Card as BaseCard,
  Field,
  Input,
  Money,
  Select,
  StatCard,
  Table,
  arabicDateTime,
  formatAmount,
  formatCount,
  paymentStatusBadge,
} from "../components/ui";
import { Tabs, type TabItem } from "../components/Tabs";
import { useToast } from "../components/Toast";

type Page<T> = { items: T[]; page: number; page_size: number; total: number };
type Summary = {
  day_sales: number;
  day_count: number;
  month_sales: number;
  month_profit: number;
  month_returns: number;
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

const METHOD_LABEL: Record<string, string> = {
  shop: "نقدي",
  repair: "نقدي",
  main: "نقدي",
  instapay: "إنستاباي",
  wallet: "محفظة",
};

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

function methodLabel(code: string): string {
  if (code.startsWith("instapay")) return "إنستاباي";
  if (code.startsWith("wallet")) return "محفظة";
  return METHOD_LABEL[code] ?? code;
}

function paymentCell(raw: string | null): ReactNode {
  const methods = parseMethods(raw);
  if (!methods.length) return "آجل";
  if (methods.length === 1) {
    const m = methods[0]!;
    return `${methodLabel(m.code)} ${formatAmount(m.amount)}`;
  }
  return methods.map((m) => `${methodLabel(m.code)} ${formatAmount(m.amount)}`).join(" · ");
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

export function SalesDashboard() {
  const { can, isOwner } = usePermissions();
  const toast = useToast();
  const [active, setActive] = useState("invoices");
  const [summary, setSummary] = useState<Summary | null>(null);
  const [data, setData] = useState<Page<Sale> | null>(null);
  const [returns, setReturns] = useState<Page<Return> | null>(null);
  const [sellers, setSellers] = useState<Array<{ id: number; name: string }>>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [detail, setDetail] = useState<(Sale & { paid?: number }) | null>(null);
  const [menu, setMenu] = useState<number | null>(null);
  const [search, setSearch] = useState("");
  const [kind, setKind] = useState("");
  const [method, setMethod] = useState("");
  const [seller, setSeller] = useState("");
  const [returnFilter, setReturnFilter] = useState("all");
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [page, setPage] = useState(1);
  const [returnsPage, setReturnsPage] = useState(1);

  const tabs: TabItem[] = useMemo(
    () => [
      { key: "invoices", label: "الفواتير", icon: CreditCard },
      { key: "returns", label: "المرتجعات", icon: RotateCcw },
    ],
    [],
  );
  const hasFilters = Boolean(search || kind || method || seller || returnFilter !== "all" || from || to);

  useEffect(() => {
    api<Summary>("/sales/dashboard/summary")
      .then(setSummary)
      .catch(() => setSummary(null));
    if (isOwner) api<Array<{ id: number; name: string }>>("/sales/dashboard/sellers").then(setSellers).catch(() => setSellers([]));
  }, [isOwner]);

  useEffect(() => {
    if (active !== "invoices") return;
    setLoading(true);
    setError("");
    const q = new URLSearchParams({ page: String(page), page_size: "10", search, return_filter: returnFilter });
    if (kind) q.set("kind", kind);
    if (method) q.set("payment_method", method);
    if (isOwner && seller) q.set("seller_id", seller);
    if (isOwner && from) q.set("date_from", from);
    if (isOwner && to) q.set("date_to", to);
    api<Page<Sale>>(`/sales/dashboard?${q}`)
      .then(setData)
      .catch((e) => setError(e instanceof ApiRequestError ? e.messageAr : "تعذر تحميل فواتير المبيعات"))
      .finally(() => setLoading(false));
  }, [active, page, search, kind, method, seller, returnFilter, from, to, isOwner]);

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

  async function open(row: Sale) {
    setDetail(row);
  }

  async function printReceipt(row: Sale) {
    setMenu(null);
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
    <div className="space-y-6">
      <div className="sticky -top-8 z-20 -mx-8 -mt-8 flex flex-wrap items-end justify-between gap-3 border-b border-slate-200 bg-surface px-8 pb-4 pt-8">
        <div className="flex items-center gap-3">
          <CreditCard className="h-7 w-7 text-brand" aria-hidden="true" />
          <div>
            <h1 className="text-2xl font-bold">المبيعات</h1>
            <p className="mt-1 text-slate-500">فواتير البيع والمرتجعات</p>
          </div>
        </div>
        <Button variant="primary" onClick={() => window.dispatchEvent(new CustomEvent("cashier:navigate-sales-form"))}>
          <FilePlus2 className="ml-2 inline-block h-4 w-4" aria-hidden="true" />
          فاتورة بيع جديدة
        </Button>
      </div>
      {error && <div className="rounded-xl border border-red-200 bg-red-50 p-4 text-red-700">{error}</div>}
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <StatCard label="مبيعات اليوم" value={<Money value={summary?.day_sales ?? 0} tone="inherit" />} note={`${formatCount(summary?.day_count ?? 0)} فاتورة`} />
        {isOwner && <StatCard label="مبيعات الشهر" value={<Money value={summary?.month_sales ?? 0} tone="inherit" />} />}
        {isOwner && <StatCard label="ربح الشهر" value={<Money value={summary?.month_profit ?? 0} tone="inherit" />} note="بعد المرتجعات" />}
        {isOwner && <StatCard label="مرتجعات الشهر" value={<Money value={summary?.month_returns ?? 0} tone="inherit" />} />}
        {isOwner && (summary?.customer_due ?? 0) > 0 && (
          <StatCard label="مستحق على العملاء" value={<Money value={summary!.customer_due} tone="inherit" />} note="باقي على العملاء" className="border-amber-300 bg-amber-50 text-amber-900" />
        )}
      </div>
      <Tabs tabs={tabs} active={active} onChange={(key) => { setActive(key); setDetail(null); setMenu(null); }} />

      {active === "invoices" ? (
        <Card>
          <div className="mb-5 grid grid-cols-1 gap-3 md:grid-cols-7">
            <Field label="بحث">
              <Input value={search} onChange={(e) => { setSearch(e.target.value); setPage(1); }} placeholder="رقم الفاتورة / اسم أو تليفون العميل / IMEI" />
            </Field>
            <Field label="النوع">
              <Select value={kind} onChange={(e) => { setKind(e.target.value); setPage(1); }}>
                <option value="">الكل</option>
                <option value="products">منتجات</option>
                <option value="phones">هواتف</option>
                <option value="mixed">مختلط</option>
              </Select>
            </Field>
            <Field label="طريقة الدفع">
              <Select value={method} onChange={(e) => { setMethod(e.target.value); setPage(1); }}>
                <option value="">الكل</option>
                <option value="shop">نقدي</option>
                <option value="instapay">إنستاباي</option>
                <option value="wallet">محفظة</option>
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
          {loading ? (
            <div className="py-8 text-center text-slate-500">جاري التحميل…</div>
          ) : !data?.items.length ? (
            <div className="py-8 text-center text-slate-500">لا توجد فواتير مبيعات</div>
          ) : (
            <>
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
                    {isOwner && <th className="p-3">الربح</th>}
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
                      <td className="p-3">{paymentCell(row.payment_methods)}</td>
                      {isOwner && <td className="p-3">{row.seller_name || "—"}</td>}
                      {isOwner && <td className="p-3"><Money value={row.profit} tone="inherit" /></td>}
                      {showStatus && <td className="p-3">{row.status === "posted" ? "معتمدة" : row.status === "void" ? "ملغية" : row.status}</td>}
                      <td className="relative p-3" onClick={(e) => e.stopPropagation()}>
                        <button type="button" aria-label={`خيارات الفاتورة ${row.number}`} aria-expanded={menu === row.id} className="rounded-lg p-2 text-slate-500 hover:bg-slate-100" onClick={() => setMenu(menu === row.id ? null : row.id)}>
                          <MoreHorizontal className="h-4 w-4" aria-hidden="true" />
                        </button>
                        {menu === row.id && (
                          <div role="menu" className="absolute left-2 top-10 z-10 min-w-[160px] rounded-xl border border-slate-200 bg-white p-1 shadow-lg">
                            <button role="menuitem" type="button" className="block w-full rounded-lg px-3 py-2 text-right text-sm hover:bg-slate-50" onClick={() => { setMenu(null); void open(row); }}>التفاصيل</button>
                            {can("action.print.sale") && (
                              <button role="menuitem" type="button" className="block w-full rounded-lg px-3 py-2 text-right text-sm hover:bg-slate-50" onClick={() => void printReceipt(row)}>
                                <Printer className="ml-2 inline h-4 w-4" aria-hidden="true" />إعادة طباعة الإيصال
                              </button>
                            )}
                            {can("action.sale.return") && (
                              <button role="menuitem" type="button" className="block w-full rounded-lg px-3 py-2 text-right text-sm hover:bg-slate-50" onClick={() => { setMenu(null); window.dispatchEvent(new CustomEvent("cashier:navigate-sale-return", { detail: row.id })); }}>
                                <RotateCcw className="ml-2 inline h-4 w-4" aria-hidden="true" />مرتجع
                              </button>
                            )}
                          </div>
                        )}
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
          {!returns?.items.length ? (
            <div className="py-8 text-center text-slate-500">لا توجد مرتجعات</div>
          ) : (
            <>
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
                      <td className="p-3">{paymentCell(row.refund_methods)}</td>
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

      {detail && (
        <div className="fixed inset-0 z-30 flex items-center justify-center bg-black/40 p-6" role="dialog" aria-label={`تفاصيل الفاتورة ${detail.number}`} onClick={() => setDetail(null)}>
          <div className="max-h-[85vh] w-full max-w-2xl overflow-auto" onClick={(e) => e.stopPropagation()}>
          <Card className="max-h-[85vh] w-full max-w-2xl overflow-auto">
            <div className="mb-4 flex items-center justify-between">
              <h2 className="text-xl font-bold">تفاصيل الفاتورة #{detail.number}</h2>
              <button type="button" aria-label="إغلاق" onClick={() => setDetail(null)}><X className="h-5 w-5" /></button>
            </div>
            <div className="space-y-2 text-sm">
              <p>العميل: {detail.customer_name || "عميل نقدي"}</p>
              <p>التاريخ: {arabicDateTime(detail.created_at, detail.invoice_date)}</p>
              <p>النوع: {detail.sale_kind === "phones" ? "هواتف" : detail.sale_kind === "mixed" ? "مختلط" : "منتجات"}</p>
              <p>الإجمالي: <Money value={detail.total} /> · المدفوع: <Money value={detail.paid ?? 0} /> · الباقي: <Money value={detail.remaining} /></p>
              <p>الحالة: {paymentStatusBadge(detail.payment_status)}</p>
              {isOwner && <p>الربح: <Money value={detail.profit} tone="inherit" /></p>}
            </div>
          </Card>
          </div>
        </div>
      )}
    </div>
  );
}
