import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type FormEvent,
  type RefObject,
} from "react";

import { customerCreateSchema } from "@cashier/shared";
import { api, ApiRequestError } from "../lib/api";
import { cairoDate } from "@cashier/shared";
import { creditLimitMode, type CustomerView, type SaleCustomer } from "../lib/customers";
import { usePermissions } from "../lib/usePermissions";
import { useOptionalOwner } from "../lib/useOwner";
import {
  Button,
  Card,
  Field,
  Input,
  Modal,
  Select,
  Table,
  Money,
  formatAmount,
} from "../components/ui";
import { useToast } from "../components/Toast";
import {
  PaymentPanel,
  evaluatePayments,
  newPayRow,
  usePaymentMethods,
  type PayRow,
  type PaymentSplit,
} from "../components/PaymentPanel";
import { SaleReceipt } from "../components/SaleReceipt";
import { ErrorSummary } from "../components/forms/ErrorSummary";
import { FormField } from "../components/forms/FormField";
import { useFormValidation, type FieldSpec, type FormError } from "../components/forms/useFormValidation";
import { WhatsAppAction } from "../components/PhoneNumber";
import { ProductThumbnail } from "../components/ProductThumbnail";

type Kind = "products" | "phones";
type Page<T> = { items: T[]; page: number; page_size: number; total: number };
type Product = {
  id: number;
  name: string;
  current_qty: number;
  sale_price: number;
  thumb_path?: string | null;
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
  paid?: number;
  remaining?: number;
  customer_name?: string | null;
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
  thumb_path?: string | null;
};
type PhoneLine = {
  id: string;
  phone_id: number;
  name: string;
  imei: string;
  unit_price: number;
};
const today = () => cairoDate();
const uid = () =>
  globalThis.crypto?.randomUUID?.() ?? `${Date.now()}-${Math.random()}`;

/**
 * The server distinguishes three cases by the presence and length of `payments`:
 * omitted = full cash, [] = fully on credit, non-empty with a smaller sum = partial.
 */
export function buildSaleBody(input: {
  requestId: string;
  kind: Kind;
  date: string;
  items: unknown[];
  mode: "cash" | "partial" | "full";
  customer: SaleCustomer | null;
  splits: PaymentSplit[];
}): Record<string, unknown> {
  const body: Record<string, unknown> = {
    request_id: input.requestId,
    kind: input.kind,
    invoice_date: input.date,
    items: input.items,
  };
  if (input.mode === "full") {
    body.customer_id = input.customer?.id;
    body.payments = [];
  } else if (input.mode === "partial") {
    body.customer_id = input.customer?.id;
    body.payments = input.splits;
  }
  return body;
}

const SALES_SPECS: FieldSpec[] = [
  { id: "kind", label: "نوع البيع", path: "kind" },
  { id: "date", label: "تاريخ الفاتورة", path: "date" },
  { id: "customer", label: "العميل", path: "customer_id" },
  { id: "creditMode", label: "نوع السداد" },
  { id: "pay", label: "وسائل الدفع" },
];
const NEW_CUSTOMER_SPECS: FieldSpec[] = [
  { id: "newCustomerName", label: "اسم العميل", path: "name" },
  { id: "newCustomerPhone", label: "الهاتف", path: "phone" },
];

export function SaleCreatePage({
  onDirtyChange,
  initialCustomer = null,
  onCustomerUsed,
}: {
  onDirtyChange?: (dirty: boolean) => void;
  initialCustomer?: SaleCustomer | null;
  onCustomerUsed?: () => void;
}) {
  const [receipt, setReceipt] = useState<Detail | null>(null);
  return (
    <div className="space-y-5" data-testid="sale-create-view">
      {receipt ? (
        <SaleReceipt sale={receipt} onNew={() => setReceipt(null)} />
      ) : (
        <SaleForm
          onSaved={setReceipt}
          onDirtyChange={onDirtyChange}
          initialCustomer={initialCustomer}
          onCustomerUsed={onCustomerUsed}
        />
      )}
    </div>
  );
}

function SaleForm({
  onSaved,
  onDirtyChange,
  initialCustomer = null,
  onCustomerUsed,
}: {
  onSaved: (sale: Detail) => void;
  onDirtyChange?: (dirty: boolean) => void;
  initialCustomer?: SaleCustomer | null;
  onCustomerUsed?: () => void;
}) {
  const toast = useToast();
  const { can, isOwner } = usePermissions();
  const owner = useOptionalOwner();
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
  const [creditMode, setCreditMode] = useState<"cash" | "partial" | "full">("cash");
  const [creditUnlocked, setCreditUnlocked] = useState(false);
  const [customer, setCustomer] = useState<SaleCustomer | null>(null);
  const [customerSearch, setCustomerSearch] = useState("");
  const [customers, setCustomers] = useState<SaleCustomer[]>([]);
  const [newCustomerOpen, setNewCustomerOpen] = useState(false);
  const [newCustomerName, setNewCustomerName] = useState("");
  const [newCustomerPhone, setNewCustomerPhone] = useState("");
  const [newCustomerSaving, setNewCustomerSaving] = useState(false);
  const [newCustomerError, setNewCustomerError] = useState("");
  const productSearchRef = useRef<HTMLInputElement>(null);
  const phoneSearchRef = useRef<HTMLInputElement>(null);
  const requestId = useRef(uid());
  const { methods, loading: methodsLoading, error: methodsError } = usePaymentMethods("shop");
  const newCustomerForm = useFormValidation();
  const canCreditUi =
    can("action.sale.credit") || isOwner || Boolean(owner?.active) || creditUnlocked;
  const canChooseCredit = canCreditUi && customer !== null;
  const isCredit = creditMode !== "cash";
  useEffect(() => {
    if (!initialCustomer) return;
    setCustomer(initialCustomer);
    setCustomerSearch(initialCustomer.name);
    if (canCreditUi) setCreditMode("full");
    onCustomerUsed?.();
  }, [initialCustomer, onCustomerUsed, canCreditUi]);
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
      const q = productSearch.trim();
      if (!q) {
        void api<Page<Product>>(`/products?page=1&page_size=20&active=1`)
          .then((r) => setProducts(r.items))
          .catch(() => setProducts([]));
        return;
      }
      void api<{ items: Array<{ data?: Record<string, unknown> }> }>(
        `/search?q=${encodeURIComponent(q)}&types=product&limit=20&sellable=1`,
      )
        .then((r) =>
          setProducts(
            r.items
              .map((item) => item.data as Product | undefined)
              .filter((product): product is Product => Boolean(product)),
          ),
        )
        .catch(() => setProducts([]));
    }, 200);
    return () => window.clearTimeout(t);
  }, [kind, productSearch]);
  useEffect(() => {
    if (kind !== "phones") return;
    const t = window.setTimeout(() => {
      const q = phoneSearch.trim();
      if (!q) {
        void api<Page<Phone>>(`/phones?page=1&page_size=20&status=in_stock`)
          .then((r) => setPhones(r.items))
          .catch(() => setPhones([]));
        return;
      }
      void api<{ items: Array<{ data?: Record<string, unknown> }> }>(
        `/search?q=${encodeURIComponent(q)}&types=phone&limit=20&sellable=1`,
      )
        .then((r) =>
          setPhones(
            r.items
              .map((item) => item.data as Phone | undefined)
              .filter((phone): phone is Phone => Boolean(phone)),
          ),
        )
        .catch(() => setPhones([]));
    }, 200);
    return () => window.clearTimeout(t);
  }, [kind, phoneSearch]);
  useEffect(() => {
    if (customer && creditMode !== "cash") return;
    if (!customer && creditMode !== "cash") setCreditMode("cash");
  }, [customer, creditMode]);
  useEffect(() => {
    if (customer || !customerSearch.trim()) {
      setCustomers([]);
      return;
    }
    const timer = window.setTimeout(() => {
      const q = customerSearch.trim();
      if (!q) {
        setCustomers([]);
        return;
      }
      void api<{ items: Array<{ data?: Record<string, unknown> }> }>(
        `/search?q=${encodeURIComponent(q)}&types=customer&limit=20`,
      )
        .then((r) =>
          setCustomers(
            r.items
              .map((item) => item.data as SaleCustomer | undefined)
              .filter(Boolean) as SaleCustomer[],
          ),
        )
        .catch(() => setCustomers([]));
    }, 200);
    return () => window.clearTimeout(timer);
  }, [customer, customerSearch]);
  const subtotal = useMemo(
    () =>
      productLines.reduce((s, x) => s + Number(x.qty || 0) * x.unit_price, 0) +
      phoneLines.reduce((s, x) => s + x.unit_price, 0),
    [productLines, phoneLines],
  );
  const tax = taxEnabled ? Math.round((subtotal * taxRate) / 10000) : 0,
    total = subtotal + tax;
  const pay = evaluatePayments(payRows, total, creditMode === "partial");
  const paymentOk = creditMode === "full" ? true : pay.valid;
  const form = useFormValidation();
  const dirty =
    kind !== "products" ||
    date !== today() ||
    productLines.length > 0 ||
    phoneLines.length > 0 ||
    payRows.length > 0 ||
    customer !== null ||
    creditMode !== "cash" ||
    step === "pay";
  useEffect(() => {
    onDirtyChange?.(dirty);
  }, [dirty, onDirtyChange, customer, creditMode]);
  async function unlockCredit() {
    if (!owner) {
      setMessage("افتح جلسة المالك أولاً لتفعيل البيع الآجل");
      return;
    }
    const ok = await owner.request();
    if (ok) setCreditUnlocked(true);
    else setMessage("لم يتم فتح صلاحية البيع الآجل");
  }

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
          thumb_path: p.thumb_path ?? null,
        },
      ]);
    setProductSearch("");
    productSearchRef.current?.focus();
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
    setPhoneSearch("");
    phoneSearchRef.current?.focus();
  }
  async function saveNewCustomer() {
    if (newCustomerSaving) return;
    const body = {
      name: newCustomerName.trim(),
      phone: newCustomerPhone.trim() || undefined,
      credit_limit: null,
    };
    const errs = newCustomerForm.validate(NEW_CUSTOMER_SPECS, customerCreateSchema, body);
    if (errs.length) {
      newCustomerForm.focusFirst();
      return;
    }
    setNewCustomerSaving(true);
    setNewCustomerError("");
    try {
      const created = await api<CustomerView>("/customers", { method: "POST", body });
      const selected: SaleCustomer = {
        id: created.id,
        name: created.name,
        phone: created.phone,
        credit_limit: created.credit_limit,
        remaining: created.remaining,
      };
      setCustomer(selected);
      setCustomerSearch(created.name);
      setCustomers([]);
      setNewCustomerOpen(false);
      setNewCustomerName("");
      setNewCustomerPhone("");
      newCustomerForm.setErrors([]);
      form.clear("customer");
    } catch (error) {
      const message =
        error instanceof ApiRequestError ? error.messageAr : "تعذر إضافة العميل";
      setNewCustomerError(message);
    } finally {
      setNewCustomerSaving(false);
    }
  }
  function goPay(e: FormEvent) {
    e.preventDefault();
    // Unified form validation: focus the first field and do not advance.
    const local: FormError[] = [];
    if (!ready) local.push({ fieldId: "items", label: "البنود", message: "لازم تكون البنود متوفرة" });
    if (isCredit && !customer)
      local.push({ fieldId: "customer", label: "العميل", message: "اختر العميل الذي عليه الباقي" });
    const errs = form.validate(SALES_SPECS, null, { kind, date }, local);
    if (errs.length) {
      form.focusFirst();
      return;
    }
    setMessage("");
    setPayRows(
      creditMode === "full"
        ? []
        : [
            newPayRow(
              methods[0]?.code ?? "shop",
              creditMode === "partial" ? "" : undefined,
            ),
          ],
    );
    requestId.current = uid();
    setStep("pay");
  }
  async function submit() {
    if (saving) return;
    const local: FormError[] = [];
    if (!paymentOk)
      local.push({
        fieldId: "pay",
        label: "وسائل الدفع",
        message:
          creditMode === "partial"
            ? "اكتب المبلغ المدفوع الآن، والباقي أقل من الإجمالي"
            : "مجموع التوزيع يجب أن يساوي الإجمالي",
      });
    if (isCredit && !customer)
      local.push({
        fieldId: "customer",
        label: "العميل",
        message: "اختر العميل الذي عليه الباقي",
      });
    const errs = form.validate(SALES_SPECS, null, { kind, date }, local);
    if (errs.length) {
      form.focusFirst();
      return;
    }
    if (isCredit && !customer) return;
    setSaving(true);
    setMessage("");
    try {
      const body = buildSaleBody({
        requestId: requestId.current,
        kind,
        date,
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
        mode: creditMode,
        customer,
        splits: pay.splits,
      });
      const saved = await api<Detail>("/sales", {
        method: "POST",
        body,
      });
      onSaved(saved);
      toast.toast({
        kind: "success",
        title: "تم اعتماد البيع",
        message:
          (saved.remaining ?? 0) > 0
            ? `سُجّل الباقي على ${saved.customer_name ?? customer?.name ?? "العميل"}`
            : "تم خصم المخزون وتسجيل المقبوضات",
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
        {creditMode === "full" ? (
          <div className="rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm">
            <div className="flex justify-between">
              <span>المدفوع الآن</span>
              <strong>{<Money value={0} />}</strong>
            </div>
            <div className="mt-1 flex justify-between font-bold text-amber-900">
              <span>باقي عليه</span>
              <strong>{<Money value={total} tone="payable" />}</strong>
            </div>
            <p className="mt-2 text-xs text-amber-800">
              سيُسجّل كامل المبلغ على {customer?.name ?? "العميل"}، ويمكن استلامه لاحقًا من كشف حسابه.
            </p>
          </div>
        ) : methodsLoading ? (
          <div className="py-6 text-center text-slate-500">جاري تحميل وسائل الدفع…</div>
        ) : methodsError || !methods.length ? (
          <div className="rounded-xl bg-red-50 p-3 text-red-700">{methodsError || "لا توجد وسيلة دفع متاحة"}</div>
        ) : (
          <div id="pay">
            <PaymentPanel
              total={total}
              methods={methods}
              rows={payRows}
              setRows={setPayRows}
              allowPartial={creditMode === "partial"}
            />
          </div>
        )}
        {message && <div className="rounded-xl bg-red-50 text-red-700 p-3">{message}</div>}
        <div className="flex flex-wrap gap-2">
          <Button type="button" variant="success" className="flex-1" disabled={saving} onClick={() => void submit()}>
            {saving
              ? "جاري الاعتماد…"
              : creditMode === "cash"
                ? "تأكيد الدفع وإصدار الفاتورة"
                : "اعتماد الفاتورة وتسجيل الباقي"}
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
        <div className="grid grid-cols-1 gap-3 md:grid-cols-3">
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
          <div className="space-y-1">
            <FormField id="customer" label="العميل" form={form}>
              <Input
                placeholder="ابحث بالاسم أو التليفون"
                value={customer ? customer.name : customerSearch}
                readOnly={Boolean(customer)}
                onChange={(e) => setCustomerSearch(e.target.value)}
              />
            </FormField>
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-500">
              {customer ? (
                <span>
                  باقي عليه {formatAmount(customer.remaining)}
                  {creditLimitMode(customer.credit_limit) === "blocked"
                    ? " · ممنوع الآجل"
                    : customer.credit_limit !== null && customer.credit_limit > 0
                      ? ` · حد الدين ${formatAmount(customer.credit_limit)}`
                      : " · بدون حد"}
                </span>
              ) : (
                <span>الافتراضي: عميل نقدي</span>
              )}
              {customer ? (
                <Button
                  type="button"
                  variant="ghost"
                  className="h-8 px-2 text-xs"
                  onClick={() => {
                    setCustomer(null);
                    setCustomerSearch("");
                    setCustomers([]);
                    form.clear("customer");
                  }}
                >
                  تغيير
                </Button>
              ) : (
                can("action.customer.manage") && (
                  <Button
                    type="button"
                    variant="ghost"
                    className="h-8 px-2 text-xs"
                    onClick={() => {
                      setNewCustomerName("");
                      setNewCustomerPhone("");
                      setNewCustomerError("");
                      newCustomerForm.setErrors([]);
                      setNewCustomerOpen(true);
                    }}
                  >
                    عميل جديد
                  </Button>
                )
              )}
            </div>
            {!customer && customers.length > 0 && (
              <div className="rounded-xl border border-slate-200 bg-white divide-y">
                {customers.map((c) => (
                  <button
                    key={c.id}
                    type="button"
                    className="w-full text-right p-2 hover:bg-blue-50"
                    onClick={() => {
                      setCustomer(c);
                      setCustomerSearch(c.name);
                      setCustomers([]);
                      form.clear("customer");
                    }}
                  >
                    <span className="font-semibold">{c.name}</span>
                    <span className="mr-2 text-xs text-slate-500">
                      باقي عليه {formatAmount(c.remaining)}
                    </span>
                  </button>
                ))}
              </div>
            )}
            {!customer && customerSearch.trim() && customers.length === 0 && (
              <p className="text-sm text-slate-500">لا يوجد عميل مطابق</p>
            )}
          </div>
        </div>
        <div className="space-y-3 rounded-xl border border-blue-100 bg-blue-50/60 p-4">
          <FormField id="creditMode" label="نوع السداد" form={form}>
            <Select
              value={creditMode}
              onChange={(e) => {
                const next = e.target.value as "cash" | "partial" | "full";
                if (next !== "cash" && !canChooseCredit) return;
                setCreditMode(next);
                setMessage("");
              }}
            >
              <option value="cash">كامل</option>
              <option value="partial" disabled={!canChooseCredit}>جزئي</option>
              <option value="full" disabled={!canChooseCredit}>آجل</option>
            </Select>
          </FormField>
          {!customer && (
            <p className="text-xs text-slate-600">اختر عميلًا للبيع بالآجل.</p>
          )}
          {!canCreditUi && (
            <div className="flex flex-wrap items-center gap-3">
              <span className="text-xs text-slate-600">البيع الآجل يحتاج صلاحية المالك.</span>
              <Button type="button" variant="ghost" className="h-9 px-3 text-sm" onClick={() => void unlockCredit()}>
                تفعيل البيع الآجل
              </Button>
            </div>
          )}
        </div>
        {kind === "products" ? (
          <ProductPicker
            search={productSearch}
            setSearch={setProductSearch}
            products={products}
            lines={productLines}
            setLines={setProductLines}
            add={addProduct}
            inputRef={productSearchRef}
          />
        ) : (
          <PhonePicker
            search={phoneSearch}
            setSearch={setPhoneSearch}
            phones={phones}
            lines={phoneLines}
            setLines={setPhoneLines}
            add={addPhone}
            inputRef={phoneSearchRef}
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
      <Modal
        open={newCustomerOpen}
        title="عميل جديد"
        subtitle="يُضاف بلا حد للآجل؛ يمكنك تعديل حده من شاشة العملاء."
        size="sm"
        mode="form"
        testId="sale-new-customer"
        onClose={() => setNewCustomerOpen(false)}
        footer={
          <div className="flex gap-2">
            <Button
              type="button"
              variant="success"
              disabled={newCustomerSaving}
              onClick={() => void saveNewCustomer()}
            >
              {newCustomerSaving ? "جاري الحفظ…" : "حفظ العميل"}
            </Button>
            <Button type="button" variant="ghost" onClick={() => setNewCustomerOpen(false)}>
              إلغاء
            </Button>
          </div>
        }
      >
        <div className="space-y-3">
          <ErrorSummary form={newCustomerForm} />
          <FormField id="newCustomerName" label="اسم العميل *" form={newCustomerForm}>
            <Input
              required
              maxLength={160}
              value={newCustomerName}
              onChange={(event) => setNewCustomerName(event.target.value)}
            />
          </FormField>
          <FormField id="newCustomerPhone" label="الهاتف" form={newCustomerForm} action={<WhatsAppAction value={newCustomerPhone} />}>
            <Input
              dir="ltr"
              inputMode="tel"
              maxLength={40}
              value={newCustomerPhone}
              onChange={(event) => setNewCustomerPhone(event.target.value)}
            />
          </FormField>
          {newCustomerError && (
            <div role="alert" className="rounded-xl bg-red-50 p-3 text-sm text-red-700">
              {newCustomerError}
            </div>
          )}
        </div>
      </Modal>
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
  inputRef,
}: {
  search: string;
  setSearch: (v: string) => void;
  products: Product[];
  lines: ProductLine[];
  setLines: (v: ProductLine[]) => void;
  add: (p: Product) => void;
  inputRef?: RefObject<HTMLInputElement | null>;
}) {
  return (
    <div className="space-y-3">
      <Field label="بحث عن منتج">
        <Input
          ref={inputRef}
          autoFocus
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder="اسم المنتج أو الكود"
        />
      </Field>
      {search && (
        <div className="max-h-[22rem] overflow-y-auto rounded-xl border divide-y">
          {products.length ? (
            products.map((p) => (
              <button
                type="button"
                className="w-full text-right p-3 hover:bg-blue-50"
                key={p.id}
                onClick={() => add(p)}
              >
                <span className="flex items-center gap-3">
                  <ProductThumbnail product={p} className="h-10 w-10" />
                  <span className="min-w-0 flex-1">{p.name}</span>
                  <span className="text-xs text-slate-500">
                    المتاح: {p.current_qty} — {<Money value={p.sale_price} />}
                  </span>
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
                <td className="p-3">
                  <div className="flex items-center gap-3">
                    <ProductThumbnail
                      product={{ id: x.product_id, name: x.name, thumb_path: x.thumb_path }}
                      className="h-10 w-10"
                    />
                    <span>{x.name}</span>
                  </div>
                </td>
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
  inputRef,
}: {
  search: string;
  setSearch: (v: string) => void;
  phones: Phone[];
  lines: PhoneLine[];
  setLines: (v: PhoneLine[]) => void;
  add: (p: Phone) => void;
  inputRef?: RefObject<HTMLInputElement | null>;
}) {
  return (
    <div className="space-y-3">
      <Field label="بحث عن هاتف بالـ IMEI أو الموديل">
        <Input
          ref={inputRef}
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
