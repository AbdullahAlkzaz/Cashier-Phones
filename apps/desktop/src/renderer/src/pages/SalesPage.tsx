import { Undo2 } from "lucide-react";
import { ReturnPanel, ReturnsList } from "../components/ReturnPanel";
import { useEffect, useMemo, useRef, useState, type FormEvent } from "react";

import { api, ApiRequestError } from "../lib/api";
import { usePermissions } from "../lib/usePermissions";
import { Button, Card, Field, Input, Select, Table, Money } from "../components/ui";
import { useToast } from "../components/Toast";
import {
  PaymentPanel,
  evaluatePayments,
  newPayRow,
  usePaymentMethods,
  type PayRow,
} from "../components/PaymentPanel";
import { SaleReceipt } from "../components/SaleReceipt";
import { CreditCard, FilePlus2, Printer, X } from "lucide-react";
import { ErrorSummary } from "../components/forms/ErrorSummary";
import { FormField } from "../components/forms/FormField";
import { serverErrorsToFormErrors } from "../components/forms/serverErrors";
import { useFormValidation, type FieldSpec, type FormError } from "../components/forms/useFormValidation";

type Kind = "products" | "phones";
type Page<T> = { items: T[]; page: number; page_size: number; total: number };
type Product = {
  id: number;
  name: string;
  current_qty: number;
  sale_price: number;
};
type Phone = {
  id: number;
  brand: string;
  model: string;
  imei: string;
  sale_price: number;
};
type Sale = {
  id: number;
  number: number;
  kind: Kind;
  invoice_date: string;
  subtotal: number;
  tax_rate_bp: number;
  tax: number;
  total: number;
  status: string;
  returned_qty?: number;
  returned_total?: number;
  return_status?: "none" | "partial" | "full";
};
type Detail = Sale & {
  payments?: Array<{ account: string; name: string; type: string; amount: number }>;
  items: Array<{
    id: number;
    product_name?: string;
    phone_brand?: string;
    phone_model?: string;
    imei?: string;
    qty: number;
    unit_price: number;
    line_total: number;
  }>;
};
type ProductLine = {
  id: string;
  product_id: number;
  name: string;
  available: number;
  qty: string;
  unit_price: number;
};
type PhoneLine = {
  id: string;
  phone_id: number;
  name: string;
  imei: string;
  unit_price: number;
};
const today = () => new Date().toISOString().slice(0, 10);
const uid = () =>
  globalThis.crypto?.randomUUID?.() ?? `${Date.now()}-${Math.random()}`;

const SALES_SPECS: FieldSpec[] = [
  { id: "kind", label: "نوع البيع", path: "kind" },
  { id: "date", label: "تاريخ الفاتورة", path: "date" },
];

export function SalesPage({
  initialMode = "list",
  initialReturnInvoiceId,
  onReturnOpened,
}: {
  initialMode?: "list" | "create" | "returns";
  initialReturnInvoiceId?: number | null;
  onReturnOpened?: () => void;
} = {}) {
  const { can } = usePermissions();
  const [mode, setMode] = useState<"list" | "create" | "returns">(initialMode);
  useEffect(() => {
    onReturnOpened?.();
  }, [initialReturnInvoiceId, onReturnOpened]);
  const [data, setData] = useState<Page<Sale> | null>(null);
  const [detail, setDetail] = useState<Detail | null>(null);
  const [receipt, setReceipt] = useState<Detail | null>(null);
  const [page, setPage] = useState(1),
    [search, setSearch] = useState(""),
    [from, setFrom] = useState(""),
    [to, setTo] = useState("");
  const [loading, setLoading] = useState(false),
    [error, setError] = useState("");
  async function load() {
    setLoading(true);
    setError("");
    try {
      const q = new URLSearchParams({
        page: String(page),
        page_size: "10",
        search,
      });
      if (from) q.set("date_from", from);
      if (to) q.set("date_to", to);
      setData(await api<Page<Sale>>(`/sales?${q}`));
    } catch (e) {
      setError(
        e instanceof ApiRequestError
          ? e.messageAr
          : "تعذر تحميل فواتير المبيعات",
      );
    } finally {
      setLoading(false);
    }
  }
  useEffect(() => {
    if (mode === "list") void load();
  }, [mode, page, search, from, to]);
  async function open(id: number) {
    try {
      setDetail(await api<Detail>(`/sales/${id}`));
    } catch (e) {
      setError(
        e instanceof ApiRequestError ? e.messageAr : "تعذر تحميل التفاصيل",
      );
    }
  }
  return (
    <div className="space-y-6">
      <div className="sticky -top-8 z-20 -mx-8 -mt-8 border-b border-slate-200 bg-surface px-8 pb-4 pt-8 flex flex-wrap items-end justify-between gap-3">
        <div className="flex items-center gap-3">
          <CreditCard className="h-7 w-7 text-brand" aria-hidden="true" />
          <div>
            <h1 className="text-2xl font-bold">المبيعات</h1>
            <p className="text-slate-500 mt-1">
              بيع المنتجات والهواتف وتسجيل المقبوضات
            </p>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {can("tab.sales.new") && (
            <Button
              variant={mode === "create" ? "ghost" : "success"}
              onClick={() => {
                setMode(mode === "create" ? "list" : "create");
                setDetail(null);
                setReceipt(null);
              }}
            >
              {mode === "create" ? (
                <>
                  <X className="ml-2 inline-block h-4 w-4" aria-hidden="true" />
                  قائمة الفواتير
                </>
              ) : (
                <>
                  <FilePlus2
                    className="ml-2 inline-block h-4 w-4"
                    aria-hidden="true"
                  />
                  فاتورة بيع جديدة
                </>
              )}
            </Button>
          )}
          {can("tab.sales.returns") && (
            <Button
              variant="ghost"
              onClick={() => {
                setMode(mode === "returns" ? "list" : "returns");
                setDetail(null);
              }}
            >
              <Undo2 className="ml-2 inline-block h-4 w-4" aria-hidden="true" />
              {mode === "returns" ? "قائمة الفواتير" : "المرتجعات"}
            </Button>
          )}
        </div>
      </div>
      {error && (
        <div className="rounded-xl bg-red-50 border border-red-200 text-red-700 p-4">
          {error}
        </div>
      )}
      {mode === "create" ? (
        receipt ? (
          <SaleReceipt sale={receipt} onNew={() => setReceipt(null)} />
        ) : (
          <SaleForm onSaved={(saved) => setReceipt(saved)} />
        )
      ) : mode === "returns" ? (
        <ReturnsList kind="sale" />
      ) : (
        <SaleList
          data={data}
          loading={loading}
          search={search}
          setSearch={(v) => {
            setSearch(v);
            setPage(1);
          }}
          from={from}
          setFrom={(v) => {
            setFrom(v);
            setPage(1);
          }}
          to={to}
          setTo={(v) => {
            setTo(v);
            setPage(1);
          }}
          page={page}
          setPage={setPage}
          open={open}
        />
      )}
      {detail && <SaleDetails sale={detail} close={() => setDetail(null)} />}
    </div>
  );
}

function SaleForm({ onSaved }: { onSaved: (sale: Detail) => void }) {
  const toast = useToast();
  const [kind, setKind] = useState<Kind>("products"),
    [date, setDate] = useState(today());
  const [products, setProducts] = useState<Product[]>([]),
    [productSearch, setProductSearch] = useState(""),
    [productLines, setProductLines] = useState<ProductLine[]>([]);
  const [phones, setPhones] = useState<Phone[]>([]),
    [phoneSearch, setPhoneSearch] = useState(""),
    [phoneLines, setPhoneLines] = useState<PhoneLine[]>([]);
  const [taxEnabled, setTaxEnabled] = useState(false),
    [taxRate, setTaxRate] = useState(0),
    [saving, setSaving] = useState(false),
    [message, setMessage] = useState("");
  const [step, setStep] = useState<"items" | "pay">("items");
  const [payRows, setPayRows] = useState<PayRow[]>([]);
  const requestId = useRef(uid());
  const { methods, loading: methodsLoading, error: methodsError } = usePaymentMethods("shop");
  useEffect(() => {
    void api<Record<string, string>>("/settings")
      .then((s) => {
        setTaxEnabled(s.tax_enabled === "1");
        setTaxRate(Number(s.tax_rate_bp || 0));
      })
      .catch(() => undefined);
  }, []);
  useEffect(() => {
    if (kind !== "products") return;
    const t = window.setTimeout(() => {
      void api<Page<Product>>(
        `/products?page=1&page_size=20&active=1&search=${encodeURIComponent(productSearch)}`,
      )
        .then((r) => setProducts(r.items))
        .catch(() => setProducts([]));
    }, 200);
    return () => window.clearTimeout(t);
  }, [kind, productSearch]);
  useEffect(() => {
    if (kind !== "phones") return;
    const t = window.setTimeout(() => {
      void api<Page<Phone>>(
        `/phones?page=1&page_size=20&status=in_stock&search=${encodeURIComponent(phoneSearch)}`,
      )
        .then((r) => setPhones(r.items))
        .catch(() => setPhones([]));
    }, 200);
    return () => window.clearTimeout(t);
  }, [kind, phoneSearch]);
  const subtotal = useMemo(
    () =>
      productLines.reduce((s, x) => s + Number(x.qty || 0) * x.unit_price, 0) +
      phoneLines.reduce((s, x) => s + x.unit_price, 0),
    [productLines, phoneLines],
  );
  const tax = taxEnabled ? Math.round((subtotal * taxRate) / 10000) : 0,
    total = subtotal + tax;
  const pay = evaluatePayments(payRows, total);
  const form = useFormValidation();
  function selectKind(value: Kind) {
    setKind(value);
    setProductLines([]);
    setPhoneLines([]);
    setProductSearch("");
    setPhoneSearch("");
  }
  function addProduct(p: Product) {
    const old = productLines.find((x) => x.product_id === p.id);
    if (old)
      setProductLines(
        productLines.map((x) =>
          x.product_id === p.id
            ? { ...x, qty: String(Math.min(p.current_qty, Number(x.qty) + 1)) }
            : x,
        ),
      );
    else
      setProductLines([
        ...productLines,
        {
          id: uid(),
          product_id: p.id,
          name: p.name,
          available: p.current_qty,
          qty: "1",
          unit_price: p.sale_price,
        },
      ]);
  }
  function addPhone(p: Phone) {
    if (!phoneLines.some((x) => x.phone_id === p.id))
      setPhoneLines([
        ...phoneLines,
        {
          id: uid(),
          phone_id: p.id,
          name: `${p.brand} ${p.model}`,
          imei: p.imei,
          unit_price: p.sale_price,
        },
      ]);
  }
  function goPay(e: FormEvent) {
    e.preventDefault();
    // Unified form validation: focus the first field and do not advance.
    const local: FormError[] = [];
    if (!ready) local.push({ fieldId: "items", label: "البنود", message: "لازم تكون البنود متوفرة" });
    const errs = form.validate(SALES_SPECS, null, { kind, date }, local);
    if (errs.length) {
      form.focusFirst();
      return;
    }
    setMessage("");
    setPayRows([newPayRow(methods[0]?.code ?? "shop")]);
    requestId.current = uid();
    setStep("pay");
  }
  async function submit() {
    if (saving) return;
    const local: FormError[] = [];
    if (!pay.valid) local.push({ fieldId: "pay", label: "وسائل الدفع", message: "مجموع التوزيع يجب أن يساوي الإجمالي" });
    const errs = form.validate(SALES_SPECS, null, { kind, date }, local);
    if (errs.length) {
      form.focusFirst();
      return;
    }
    setSaving(true);
    setMessage("");
    try {
      const saved = await api<Detail>("/sales", {
        method: "POST",
        body: {
          request_id: requestId.current,
          kind,
          invoice_date: date,
          items:
            kind === "products"
              ? productLines.map((x) => ({
                  kind: "product",
                  product_id: x.product_id,
                  qty: Number(x.qty),
                  unit_price: x.unit_price,
                }))
              : phoneLines.map((x) => ({
                  kind: "phone",
                  phone_id: x.phone_id,
                  unit_price: x.unit_price,
                })),
          payments: pay.splits,
        },
      });
      onSaved(saved);
      toast.toast({
        kind: "success",
        title: "تم اعتماد البيع",
        message: "تم خصم المخزون وتسجيل المقبوضات",
      });
    } catch (e) {
      const message =
        e instanceof ApiRequestError ? e.messageAr : "تعذر اعتماد فاتورة البيع";
      setMessage(message);
      toast.toast({
        kind: "error",
        title: "تعذر اعتماد البيع",
        message,
        persistent: true,
      });
    } finally {
      setSaving(false);
    }
  }
  const ready =
    date &&
    subtotal > 0 &&
    (kind === "products"
      ? productLines.length > 0 &&
        productLines.every(
          (x) =>
            Number.isSafeInteger(Number(x.qty)) &&
            Number(x.qty) > 0 &&
            Number(x.qty) <= x.available,
        )
      : phoneLines.length > 0);
  if (step === "pay")
    return (
      <Card className="mx-auto max-w-2xl space-y-5">
        <h2 className="text-xl font-bold">الدفع</h2>
        <ErrorSummary form={form} />
        <div className="rounded-xl bg-blue-50 border border-blue-100 p-4 space-y-1">
          <div className="flex justify-between text-sm text-slate-600">
            <span>عدد الأصناف</span>
            <span>{productLines.length + phoneLines.length}</span>
          </div>
          {taxEnabled && (
            <div className="flex justify-between text-sm text-slate-600">
              <span>الضريبة</span>
              <span>{<Money value={tax} />}</span>
            </div>
          )}
          <div className="flex justify-between text-2xl font-bold text-blue-800">
            <span>الإجمالي المطلوب</span>
            <strong>{<Money value={total} />}</strong>
          </div>
        </div>
        {methodsLoading ? (
          <div className="py-6 text-center text-slate-500">جاري تحميل وسائل الدفع…</div>
        ) : methodsError || !methods.length ? (
          <div className="rounded-xl bg-red-50 p-3 text-red-700">{methodsError || "لا توجد وسيلة دفع متاحة"}</div>
        ) : (
          <PaymentPanel total={total} methods={methods} rows={payRows} setRows={setPayRows} />
        )}
        {message && <div className="rounded-xl bg-red-50 text-red-700 p-3">{message}</div>}
        <div className="flex flex-wrap gap-2">
          <Button type="button" variant="success" className="flex-1" disabled={saving} onClick={() => void submit()}>
            {saving ? "جاري الاعتماد…" : "تأكيد الدفع وإصدار الفاتورة"}
          </Button>
          <Button type="button" variant="ghost" disabled={saving} onClick={() => setStep("items")}>
            رجوع للأصناف
          </Button>
        </div>
      </Card>
    );
  return (
    <Card>
      <form onSubmit={goPay} className="space-y-5">
        <ErrorSummary form={form} />
        <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
          <FormField id="kind" label="نوع البيع" form={form}>
            <Select
              value={kind}
              onChange={(e) => selectKind(e.target.value as Kind)}
            >
              <option value="products">منتجات وقطع غيار</option>
              <option value="phones">هواتف</option>
            </Select>
          </FormField>
          <FormField id="date" label="تاريخ الفاتورة" form={form}>
            <Input
              type="date"
              value={date}
              onChange={(e) => setDate(e.target.value)}
            />
          </FormField>
          <div className="rounded-xl bg-slate-50 p-3 text-sm self-end">
            السعر المعروض هو سعر البيع المسجل، ولا يمكن تغييره داخل الفاتورة.
          </div>
        </div>
        {kind === "products" ? (
          <ProductPicker
            search={productSearch}
            setSearch={setProductSearch}
            products={products}
            lines={productLines}
            setLines={setProductLines}
            add={addProduct}
          />
        ) : (
          <PhonePicker
            search={phoneSearch}
            setSearch={setPhoneSearch}
            phones={phones}
            lines={phoneLines}
            setLines={setPhoneLines}
            add={addPhone}
          />
        )}
        <div className="rounded-xl bg-blue-50 border border-blue-100 p-4 space-y-2">
          <div className="flex justify-between">
            <span>الإجمالي قبل الضريبة</span>
            <strong>{<Money value={subtotal} />}</strong>
          </div>
          {taxEnabled && (
            <div className="flex justify-between">
              <span>الضريبة</span>
              <strong>{<Money value={tax} />}</strong>
            </div>
          )}
          <div className="flex justify-between text-lg font-bold text-blue-800 border-t border-blue-200 pt-2">
            <span>الإجمالي النهائي</span>
            <strong>{<Money value={total} />}</strong>
          </div>
        </div>
        {message && (
          <div className="rounded-xl bg-red-50 text-red-700 p-3">{message}</div>
        )}
        <Button type="submit" variant="success" disabled={false}>
          متابعة للدفع
        </Button>
      </form>
    </Card>
  );
}

function ProductPicker({
  search,
  setSearch,
  products,
  lines,
  setLines,
  add,
}: {
  search: string;
  setSearch: (v: string) => void;
  products: Product[];
  lines: ProductLine[];
  setLines: (v: ProductLine[]) => void;
  add: (p: Product) => void;
}) {
  return (
    <div className="space-y-3">
      <Field label="بحث عن منتج">
        <Input
          autoFocus
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder="اسم المنتج أو الكود"
        />
      </Field>
      {search && (
        <div className="rounded-xl border divide-y">
          {products.length ? (
            products.map((p) => (
              <button
                type="button"
                className="w-full text-right p-3 hover:bg-blue-50"
                key={p.id}
                onClick={() => add(p)}
              >
                {p.name}
                <span className="text-xs text-slate-500 mr-3">
                  المتاح: {p.current_qty} — {<Money value={p.sale_price} />}
                </span>
              </button>
            ))
          ) : (
            <div className="p-3 text-slate-500">لا توجد نتائج</div>
          )}
        </div>
      )}
      {lines.length ? (
        <Table>
          <thead>
            <tr>
              <th className="p-3">المنتج</th>
              <th className="p-3">المتاح</th>
              <th className="p-3">الكمية</th>
              <th className="p-3">السعر</th>
              <th className="p-3">الإجمالي</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {lines.map((x) => (
              <tr className="border-t" key={x.id}>
                <td className="p-3">{x.name}</td>
                <td className="p-3">{x.available}</td>
                <td className="p-3">
                  <Input
                    type="number"
                    min="1"
                    max={x.available}
                    step="1"
                    value={x.qty}
                    onChange={(e) =>
                      setLines(
                        lines.map((i) =>
                          i.id === x.id ? { ...i, qty: e.target.value } : i,
                        ),
                      )
                    }
                  />
                </td>
                <td className="p-3">{<Money value={x.unit_price} />}</td>
                <td className="p-3">
                  {<Money value={Number(x.qty || 0) * x.unit_price} />}
                </td>
                <td className="p-3">
                  <Button
                    type="button"
                    variant="ghost"
                    className="h-9 px-3"
                    onClick={() => setLines(lines.filter((i) => i.id !== x.id))}
                  >
                    حذف
                  </Button>
                </td>
              </tr>
            ))}
          </tbody>
        </Table>
      ) : (
        <div className="py-6 text-center text-slate-500">
          أضف صنفًا واحدًا على الأقل
        </div>
      )}
    </div>
  );
}

function PhonePicker({
  search,
  setSearch,
  phones,
  lines,
  setLines,
  add,
}: {
  search: string;
  setSearch: (v: string) => void;
  phones: Phone[];
  lines: PhoneLine[];
  setLines: (v: PhoneLine[]) => void;
  add: (p: Phone) => void;
}) {
  return (
    <div className="space-y-3">
      <Field label="بحث عن هاتف بالـ IMEI أو الموديل">
        <Input
          autoFocus
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder="IMEI أو اسم الهاتف"
        />
      </Field>
      {search && (
        <div className="rounded-xl border divide-y">
          {phones.length ? (
            phones.map((p) => (
              <button
                type="button"
                className="w-full text-right p-3 hover:bg-blue-50"
                key={p.id}
                onClick={() => add(p)}
              >
                {p.brand} {p.model} — {p.imei}
                <span className="text-xs text-slate-500 mr-3">
                  {<Money value={p.sale_price} />}
                </span>
              </button>
            ))
          ) : (
            <div className="p-3 text-slate-500">لا توجد هواتف متاحة</div>
          )}
        </div>
      )}
      {lines.length ? (
        <Table>
          <thead>
            <tr>
              <th className="p-3">الهاتف</th>
              <th className="p-3">IMEI</th>
              <th className="p-3">السعر</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {lines.map((x) => (
              <tr className="border-t" key={x.id}>
                <td className="p-3">{x.name}</td>
                <td className="p-3 ltr-num">{x.imei}</td>
                <td className="p-3">{<Money value={x.unit_price} />}</td>
                <td className="p-3">
                  <Button
                    type="button"
                    variant="ghost"
                    className="h-9 px-3"
                    onClick={() => setLines(lines.filter((i) => i.id !== x.id))}
                  >
                    حذف
                  </Button>
                </td>
              </tr>
            ))}
          </tbody>
        </Table>
      ) : (
        <div className="py-6 text-center text-slate-500">
          أضف هاتفًا واحدًا على الأقل
        </div>
      )}
    </div>
  );
}

function ReturnBadge({ status }: { status?: string }) {
  if (status !== "partial" && status !== "full") return null;
  const full = status === "full";
  return (
    <span
      className={`mx-2 inline-block rounded-full px-2 py-0.5 text-xs font-semibold ${
        full ? "bg-red-100 text-red-700" : "bg-orange-100 text-orange-700"
      }`}
    >
      {full ? "مرتجع كلي" : "مرتجع جزئي"}
    </span>
  );
}

function SaleList({
  data,
  loading,
  search,
  setSearch,
  from,
  setFrom,
  to,
  setTo,
  page,
  setPage,
  open,
}: {
  data: Page<Sale> | null;
  loading: boolean;
  search: string;
  setSearch: (v: string) => void;
  from: string;
  setFrom: (v: string) => void;
  to: string;
  setTo: (v: string) => void;
  page: number;
  setPage: (v: number) => void;
  open: (id: number) => Promise<void>;
}) {
  const pages = Math.max(
    1,
    Math.ceil((data?.total ?? 0) / (data?.page_size ?? 10)),
  );
  return (
    <Card>
      <div className="grid grid-cols-1 md:grid-cols-3 gap-3 mb-5">
        <Field label="بحث برقم الفاتورة">
          <Input value={search} onChange={(e) => setSearch(e.target.value)} />
        </Field>
        <Field label="من تاريخ">
          <Input
            type="date"
            value={from}
            onChange={(e) => setFrom(e.target.value)}
          />
        </Field>
        <Field label="إلى تاريخ">
          <Input
            type="date"
            value={to}
            onChange={(e) => setTo(e.target.value)}
          />
        </Field>
      </div>
      {loading ? (
        <div className="py-8 text-center text-slate-500">جاري التحميل…</div>
      ) : !data?.items.length ? (
        <div className="py-8 text-center text-slate-500">
          لا توجد فواتير مبيعات
        </div>
      ) : (
        <>
          <Table>
            <thead>
              <tr>
                <th className="p-3">رقم الفاتورة</th>
                <th className="p-3">التاريخ</th>
                <th className="p-3">النوع</th>
                <th className="p-3">الإجمالي</th>
                <th className="p-3">الحالة</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {data.items.map((s) => (
                <tr className="border-t" key={s.id}>
                  <td className="p-3 font-bold">
                    #{s.number}
                    <ReturnBadge status={s.return_status} />
                  </td>
                  <td className="p-3 ltr-num">{s.invoice_date}</td>
                  <td className="p-3">
                    {s.kind === "products" ? "منتجات" : "هواتف"}
                  </td>
                  <td className="p-3">
                    {<Money value={s.total} />}
                    {(s.returned_total ?? 0) > 0 && (
                      <div className="text-xs text-slate-500">
                        المرتجع: {<Money value={s.returned_total ?? 0} />}
                      </div>
                    )}
                  </td>
                  <td className="p-3">
                    {s.status === "posted" ? "معتمدة" : s.status}
                  </td>
                  <td className="p-3">
                    <Button
                      variant="ghost"
                      className="h-9 px-3"
                      onClick={() => void open(s.id)}
                    >
                      التفاصيل
                    </Button>
                  </td>
                </tr>
              ))}
            </tbody>
          </Table>
          <div className="flex justify-between items-center mt-4 text-sm">
            <span>إجمالي النتائج: {data.total}</span>
            <div className="flex gap-2">
              <Button
                variant="ghost"
                className="h-9 px-3"
                disabled={page <= 1}
                onClick={() => setPage(page - 1)}
              >
                السابق
              </Button>
              <span className="py-2">
                صفحة {page} من {pages}
              </span>
              <Button
                variant="ghost"
                className="h-9 px-3"
                disabled={page >= pages}
                onClick={() => setPage(page + 1)}
              >
                التالي
              </Button>
            </div>
          </div>
        </>
      )}
    </Card>
  );
}

function SaleDetails({ sale, close }: { sale: Detail; close: () => void }) {
  const [returning, setReturning] = useState(false);
  const [printing, setPrinting] = useState(false);
  const toast = useToast();
  async function printReceipt() {
    if (printing) return;
    setPrinting(true);
    try {
      await api(`/print/sales/${sale.id}`, { method: "POST" });
      toast.toast({ kind: "success", title: "تم إرسال الفاتورة للطابعة", message: "" });
    } catch (e) {
      toast.toast({
        kind: "error",
        title: "تعذرت الطباعة",
        message: e instanceof ApiRequestError ? e.messageAr : "حدث خطأ أثناء الطباعة",
        persistent: true,
      });
    } finally {
      setPrinting(false);
    }
  }
  return (
    <Card>
      <div className="flex justify-between items-center mb-4">
        <h2 className="text-xl font-bold">
          تفاصيل فاتورة البيع #{sale.number}
        </h2>
        <div className="flex gap-2">
          {sale.status !== "void" && (
            <Button variant="success" disabled={printing} onClick={() => void printReceipt()}>
              <Printer className="ml-2 inline-block h-4 w-4" aria-hidden="true" />
              {printing ? "جاري الطباعة…" : "طباعة"}
            </Button>
          )}
          {sale.status === "posted" && !returning && (
            <Button variant="ghost" onClick={() => setReturning(true)}>
              مرتجع
            </Button>
          )}
          <Button variant="ghost" onClick={close}>
            إغلاق
          </Button>
        </div>
      </div>
      {(sale.returned_total ?? 0) > 0 && (
        <div className="mb-4 rounded-xl bg-orange-50 p-3 text-sm text-orange-800">
          <strong>
            {sale.return_status === "full"
              ? "عليها مرتجع كلي"
              : "عليها مرتجع جزئي"}
          </strong>
          {" — "}المرتجع: {<Money value={sale.returned_total ?? 0} />}
          {" — "}الصافي بعد المرتجع:{" "}
          {<Money value={sale.total - (sale.returned_total ?? 0)} />}
        </div>
      )}
      <div className="grid grid-cols-2 md:grid-cols-5 gap-3 mb-5 text-sm">
        <div>
          التاريخ: <strong>{sale.invoice_date}</strong>
        </div>
        <div>
          الحالة:{" "}
          <strong>{sale.status === "posted" ? "معتمدة" : sale.status}</strong>
        </div>
        <div>
          قبل الضريبة: <strong>{<Money value={sale.subtotal} />}</strong>
        </div>
        <div>
          الضريبة: <strong>{<Money value={sale.tax} />}</strong>
        </div>
        <div>
          الإجمالي: <strong>{<Money value={sale.total} />}</strong>
        </div>
      </div>
      {sale.payments?.length ? (
        <div className="mb-4 rounded-xl bg-slate-50 p-3 text-sm">
          طريقة الدفع:{" "}
          {sale.payments.map((p, i) => (
            <span key={p.account}>
              {i > 0 && " + "}
              <strong>{p.type === "cash" ? "نقدًا" : p.name}</strong> {<Money value={p.amount} />}
            </span>
          ))}
        </div>
      ) : null}
      <Table>
        <thead>
          <tr>
            <th className="p-3">الصنف</th>
            <th className="p-3">الكمية</th>
            <th className="p-3">السعر</th>
            <th className="p-3">الإجمالي</th>
          </tr>
        </thead>
        <tbody>
          {sale.items.map((x) => (
            <tr className="border-t" key={x.id}>
              <td className="p-3">
                {x.product_name ||
                  `${x.phone_brand || ""} ${x.phone_model || ""}`}
                <div className="text-xs text-slate-500">{x.imei || ""}</div>
              </td>
              <td className="p-3">{x.qty}</td>
              <td className="p-3">{<Money value={x.unit_price} />}</td>
              <td className="p-3">{<Money value={x.line_total} />}</td>
            </tr>
          ))}
        </tbody>
      </Table>
      {returning && (
        <ReturnPanel
          kind="sale"
          invoiceId={sale.id}
          invoiceNumber={sale.number}
          onClose={() => setReturning(false)}
          onDone={() => setReturning(false)}
        />
      )}
    </Card>
  );
}
