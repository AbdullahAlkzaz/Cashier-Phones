import { useEffect, useMemo, useState, type FormEvent } from "react";
import { cairoDate, egpToPiasters, isValidImei } from "@cashier/shared";
import { api, ApiRequestError } from "../lib/api";
import { Button, Card, Field, Input, Select, Money, formatAmount, formatCount } from "../components/ui";
import { usePermissions } from "../lib/usePermissions";
import { PaymentPanel, resolvePaymentPlan, usePaymentMethods, type PayRow } from "../components/PaymentPanel";
import { useToast } from "../components/Toast";
import { DeviceModelPicker } from "../components/DeviceModelPicker";
import { ErrorSummary } from "../components/forms/ErrorSummary";
import { serverErrorsToFormErrors } from "../components/forms/serverErrors";
import { useFormValidation, type FieldSpec } from "../components/forms/useFormValidation";

type Kind = "products" | "phones";

export type ReceiveOrder = {
  id: number;
  number: number;
  kind: Kind;
  supplier_id: number;
  supplier_name: string;
  items: Array<{
    id: number;
    product_id: number | null;
    product_name: string | null;
    description: string | null;
    device_brand_name: string | null;
    device_model_name: string | null;
    device_model_id?: number | null;
    qty_ordered: number;
    qty_received: number;
    qty_remaining: number;
  }>;
};

export type PurchaseDetail = {
  id: number;
  number: number;
  kind: Kind;
  invoice_date: string;
  subtotal: number;
  tax: number;
  total: number;
  status: string;
  supplier_name?: string | null;
  supplier_id?: number | null;
  is_individual?: number;
  seller_name?: string | null;
  paid?: number;
  returned?: number;
  remaining?: number;
  payment_status?: "paid" | "partial" | "unpaid";
  discount: number;
  tax_rate_bp: number;
  notes?: string | null;
  items: Array<{
    id: number;
    product_id?: number | null;
    phone_id?: number | null;
    product_name?: string | null;
    phone_brand?: string | null;
    phone_model?: string | null;
    imei?: string | null;
    qty: number;
    unit_cost: number;
    line_total: number;
  }>;
};

type Account = { code: string; name: string; type: string; identifier: string | null };
type ProductOption = { id: number; name: string; sku?: string | null; barcode?: string | null; current_qty?: number; thumb_path?: string | null };
type ProductLine = {
  localId: string;
  product_id: number;
  name: string;
  qty: string;
  unit_cost: string;
  thumb_path?: string | null;
  order_item_id?: number;
  max_qty?: number;
  qty_ordered?: number;
  qty_received_before?: number;
  notArrived?: boolean;
  isExtra?: boolean;
};
type PhoneLine = {
  localId: string;
  brand: string;
  model: string;
  storage: string;
  color: string;
  imei: string;
  imei2: string;
  serial: string;
  condition: "new" | "used";
  condition_notes: string;
  unit_cost: string;
  sale_price: string;
  min_sale_price: string;
  files: File[];
  order_item_id?: number;
  device_model_id?: number;
  notArrived?: boolean;
  isExtra?: boolean;
};

const today = () => cairoDate();
const newId = () => globalThis.crypto?.randomUUID?.() ?? `${Date.now()}-${Math.random()}`;
const toWesternDigits = (v: string) =>
  v
    .replace(/[٠-٩]/g, (d) => String("٠١٢٣٤٥٦٧٨٩".indexOf(d)))
    .replace(/[۰-۹]/g, (d) => String("۰۱۲۳۴۵۶۷۸۹".indexOf(d)))
    .replace(/\s+/g, "");

function resolvePaidNow(input: { isIndividual: boolean; total: number; paidNowStr: string }): number {
  if (input.isIndividual) return input.total;
  return egpToPiasters(input.paidNowStr) ?? input.total;
}

const PURCHASE_SPECS: FieldSpec[] = [
  { id: "kind", label: "نوع الفاتورة", path: "kind" },
  { id: "source", label: "مصدر الشراء", path: "source" },
  { id: "date", label: "تاريخ الفاتورة", path: "date" },
  { id: "supplier_id", label: "المورد", path: "supplier_id" },
  { id: "new_supplier", label: "اسم المورد الجديد", path: "new_supplier" },
  { id: "new_supplier_phone", label: "هاتف المورد", path: "new_supplier_phone" },
  { id: "seller.name", label: "اسم صاحب المبيع", path: "seller.name" },
  { id: "seller.phone", label: "رقم التليفون", path: "seller.phone" },
  { id: "seller.national_id", label: "الرقم القومي", path: "seller.national_id" },
];

function itemsReady(kind: Kind, products: ProductLine[], phones: PhoneLine[], receiveMode = false) {
  if (receiveMode) {
    if (kind === "products") {
      const anyReceived = products.some((l) => !l.notArrived && Number(l.qty) > 0);
      if (!anyReceived) return false;
      return products.every((line) => {
        const qty = line.notArrived ? 0 : Number(line.qty);
        if (!Number.isInteger(qty) || qty < 0) return false;
        if (!line.isExtra && line.max_qty != null && qty > line.max_qty && false) return false; // over-receive allowed (server enforces perm)
        if (qty > 0 && (egpToPiasters(line.unit_cost) ?? 0) <= 0) return false;
        if (line.isExtra && qty > 0 && !line.product_id) return false;
        return true;
      });
    }
    const active = phones.filter((l) => !l.notArrived);
    if (active.length === 0) return false;
    return active.every((line) =>
      line.brand.trim() && line.model.trim() && line.imei.trim() && (egpToPiasters(line.unit_cost) ?? 0) > 0 &&
      (line.condition !== "used" || (line.condition_notes.trim().length > 0 && (egpToPiasters(line.min_sale_price) ?? 0) > 0 && (egpToPiasters(line.min_sale_price) ?? 0) <= (egpToPiasters(line.sale_price || "0") ?? 0)))
    );
  }
  return false;
}

export function PurchaseOrderReceiveForm({
  order,
  onSaved,
}: {
  order: ReceiveOrder;
  onSaved: (purchase: PurchaseDetail) => void;
}) {
  const { can, isOwner } = usePermissions();
  const toast = useToast();
  const kind: Kind = order.kind;
  const [date, setDate] = useState(today());
  const [products, setProducts] = useState<ProductOption[]>([]);
  const [productSearch, setProductSearch] = useState("");
  const [productLines, setProductLines] = useState<ProductLine[]>([]);
  const [phoneLines, setPhoneLines] = useState<PhoneLine[]>([]);
  const [notes, setNotes] = useState("");
  const [taxEnabled, setTaxEnabled] = useState(false);
  const [taxRate, setTaxRate] = useState(0);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState("");
  const [closeWithReceived, setCloseWithReceived] = useState(false);
  const [showReceiveAddProduct, setShowReceiveAddProduct] = useState(false);
  const [receiveExtraPhoneModel, setReceiveExtraPhoneModel] = useState("");
  const [receiveExtraPhoneModelLabel, setReceiveExtraPhoneModelLabel] = useState<string | null>(null);
  const [showReceiveAddPhone, setShowReceiveAddPhone] = useState(false);
  const [receiveRequestId] = useState(() => newId());
  const [payRows, setPayRows] = useState<PayRow[]>([]);
  const { methods, loading: methodsLoading, error: methodsError } = usePaymentMethods("shop");
  const [accounts, setAccounts] = useState<Account[]>([]);
  const [paidNowStr, setPaidNowStr] = useState("");
  const [selectedMethod, setSelectedMethod] = useState("");
  const [lastUsedMethod, setLastUsedMethod] = useState("");
  const form = useFormValidation();

  useEffect(() => {
    void api<Record<string, string>>("/settings")
      .then((settings) => {
        setTaxEnabled(settings.tax_enabled === "1");
        setTaxRate(Number(settings.tax_rate_bp || 0));
      })
      .catch(() => undefined);
  }, []);

  useEffect(() => {
    if (!isOwner) return;
    void api<Account[]>("/accounts").then(setAccounts).catch(() => undefined);
  }, [isOwner]);

  useEffect(() => {
    if (kind === "products") {
      setProductLines(order.items.map((it) => ({
        localId: newId(),
        product_id: it.product_id!,
        name: it.product_name ?? it.description ?? "",
        qty: String(it.qty_remaining),
        max_qty: it.qty_remaining,
        qty_ordered: it.qty_ordered,
        qty_received_before: it.qty_received,
        unit_cost: "",
        order_item_id: it.id,
        notArrived: false,
        isExtra: false,
      })));
      setPhoneLines([]);
    } else {
      setProductLines([]);
      const lines: PhoneLine[] = [];
      for (const it of order.items) {
        for (let i = 0; i < it.qty_remaining; i++) {
          lines.push({
            localId: newId(),
            brand: it.device_brand_name ?? "",
            model: it.device_model_name ?? it.description ?? "",
            storage: "",
            color: "",
            imei: "",
            imei2: "",
            serial: "",
            condition: "new",
            condition_notes: "",
            unit_cost: "",
            sale_price: "0",
            min_sale_price: "0",
            files: [],
            order_item_id: it.id,
            device_model_id: it.device_model_id ?? undefined,
            notArrived: false,
            isExtra: false,
          } as PhoneLine);
        }
      }
      setPhoneLines(lines);
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps -- match original: seed only when order changes
  }, [order.id]);

  useEffect(() => {
    if (kind !== "products") return;
    const timer = window.setTimeout(() => {
      void api<{ items: ProductOption[] }>(`/products?page=1&page_size=20&active=1&search=${encodeURIComponent(productSearch)}`)
        .then((result) => setProducts(result.items))
        .catch(() => setProducts([]));
    }, 200);
    return () => window.clearTimeout(timer);
  }, [kind, productSearch]);

  const subtotal = useMemo(
    () => kind === "products"
      ? productLines.reduce((sum, line) => sum + Number(line.qty || 0) * (egpToPiasters(line.unit_cost) ?? 0), 0)
      : phoneLines.filter((l) => !l.notArrived).reduce((sum, line) => sum + (egpToPiasters(line.unit_cost) ?? 0), 0),
    [kind, productLines, phoneLines],
  );
  const tax = taxEnabled ? Math.round((subtotal * taxRate) / 10000) : 0;
  const total = subtotal + tax;
  const paidNowPiasters = resolvePaidNow({ isIndividual: false, total, paidNowStr });
  const debtPiasters = Math.max(0, total - paidNowPiasters);
  const mainAccount = accounts.find((a) => a.code === "main");
  const paymentMethods = isOwner && mainAccount && !methods.some((m) => m.code === "main")
    ? [...methods, { code: "main", name: mainAccount.name, type: "cash" as const, identifier: null, brand: null, holder_name: null }]
    : methods;

  const onSelectMethod = (code: string) => { setSelectedMethod(code); setLastUsedMethod(code); };
  const onMethodUsed = (code: string) => setLastUsedMethod(code);
  useEffect(() => {
    if (methodsLoading || methodsError) return;
    if (!payRows.length && !selectedMethod && paymentMethods.length > 0)
      setSelectedMethod(lastUsedMethod || paymentMethods[0]!.code);
  }, [methodsLoading, methodsError, paymentMethods, payRows, selectedMethod, lastUsedMethod]);

  const paymentPlan = resolvePaymentPlan({
    total,
    paidNow: paidNowPiasters,
    methodsLoaded: !methodsLoading && !methodsError && paymentMethods.length > 0,
    activeMethod: selectedMethod,
    splitRows: payRows,
  });

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (saving) return;
    if (!can("action.purchase_order.receive")) return;
    const local: { fieldId: string; label: string; message: string }[] = [];
    const anyQty = kind === "products"
      ? productLines.some((l) => !l.notArrived && Number(l.qty) > 0)
      : phoneLines.some((l) => !l.notArrived);
    if (!anyQty) {
      local.push({ fieldId: "items", label: "البنود", message: "لازم تستلم صنف واحد على الأقل (أو أضف صنف زيادة)" });
    }
    if (kind === "phones") {
      phoneLines.forEach((line, idx) => {
        if (line.notArrived) return;
        const n = idx + 1;
        if (!isValidImei(line.imei.trim())) {
          local.push({ fieldId: `phone_${line.localId}_imei`, label: `IMEI هاتف ${n}`, message: `هاتف رقم ${n}: رقم IMEI غير صحيح` });
        }
        const imei2 = line.imei2.trim();
        if (imei2 && !isValidImei(imei2)) {
          local.push({ fieldId: `phone_${line.localId}_imei2`, label: `IMEI2 هاتف ${n}`, message: `هاتف رقم ${n}: رقم IMEI2 غير صحيح` });
        }
      });
    }
    if (!itemsReady(kind, productLines, phoneLines, true) && anyQty)
      local.push({ fieldId: "items", label: "البنود", message: "راجع الكميات والأسعار للبنود المستلمة" });
    if (local.length) { form.setErrors(local); form.focusFirst(); return; }
    setSaving(true);
    setMessage("");
    try {
      let convertItems: any[] = [];
      let extras: any = undefined;
      if (kind === "products") {
        const normal = productLines.filter((l) => !l.isExtra);
        const extraLines = productLines.filter((l) => l.isExtra && !l.notArrived && Number(l.qty) > 0);
        convertItems = normal.map((line) => ({
          order_item_id: line.order_item_id,
          qty_received: line.notArrived ? 0 : Number(line.qty || 0),
          ...((!line.notArrived && Number(line.qty || 0) > 0) ? { unit_cost: egpToPiasters(line.unit_cost) ?? -1 } : {}),
        }));
        if (extraLines.length > 0) {
          extras = { product_items: extraLines.map((l) => ({ product_id: l.product_id, qty_received: Number(l.qty), unit_cost: egpToPiasters(l.unit_cost) ?? -1 })), phone_items: [] };
        }
      } else {
        const normal = phoneLines.filter((l) => !l.isExtra);
        const extraLines = phoneLines.filter((l) => l.isExtra && !l.notArrived);
        const grouped = new Map<number, PhoneLine[]>();
        for (const line of normal) {
          if (line.notArrived) continue;
          const oid = Number(line.order_item_id);
          const arr = grouped.get(oid) ?? [];
          arr.push(line);
          grouped.set(oid, arr);
        }
        for (const it of order.items) {
          if (!grouped.has(it.id)) grouped.set(it.id, []);
        }
        convertItems = Array.from(grouped.entries()).map(([order_item_id, lines]) => ({
          order_item_id,
          qty_received: lines.length,
          ...(lines.length > 0 ? {
            phones: lines.map((line) => ({
              unit_cost: egpToPiasters(line.unit_cost) ?? -1,
              phone: {
                brand: line.brand,
                model: line.model,
                storage: line.storage,
                color: line.color,
                imei: line.imei,
                imei2: line.imei2,
                serial: line.serial,
                condition: line.condition,
                condition_notes: line.condition_notes,
                sale_price: egpToPiasters(line.sale_price || "0") ?? -1,
                min_sale_price: line.condition === "used" ? (egpToPiasters(line.min_sale_price || "0") ?? -1) : 0,
              },
            })),
          } : {}),
        }));
        if (extraLines.length > 0) {
          const g = new Map<string, { device_model_id: number; description: string; phones: any[] }>();
          for (const line of extraLines) {
            const key = `${line.device_model_id ?? 0}::${line.brand} ${line.model}`.trim();
            const cur = g.get(key) ?? { device_model_id: Number(line.device_model_id || 0), description: `${line.brand} ${line.model}`.trim() || "هاتف", phones: [] };
            cur.phones.push({
              unit_cost: egpToPiasters(line.unit_cost) ?? -1,
              phone: { brand: line.brand, model: line.model, storage: line.storage, color: line.color, imei: line.imei, imei2: line.imei2, serial: line.serial, condition: line.condition, condition_notes: line.condition_notes, sale_price: egpToPiasters(line.sale_price || "0") ?? -1, min_sale_price: line.condition === "used" ? (egpToPiasters(line.min_sale_price || "0") ?? -1) : 0 },
            });
            g.set(key, cur);
          }
          extras = { product_items: [], phone_items: Array.from(g.values()) };
        }
      }
      const result = await api<{ order: any; invoice: PurchaseDetail }>(`/purchase-orders/${order.id}/convert`, {
        method: "POST",
        body: {
          request_id: receiveRequestId,
          invoice_date: date,
          notes,
          paid_now: paidNowPiasters,
          payments: paidNowPiasters > 0 && paymentPlan.splits.length ? paymentPlan.splits : undefined,
          items: convertItems,
          close_with_received: closeWithReceived,
          ...(extras ? { extras } : {}),
        },
      });
      onSaved(result.invoice as PurchaseDetail);
      setMessage("تم حفظ فاتورة الاستلام");
      toast.toast({ kind: "success", title: "تم استلام أمر الشراء", message: "تم تسجيل الفاتورة وتحديث الأمر." });
    } catch (e) {
      if (e instanceof ApiRequestError) {
        const list = serverErrorsToFormErrors(e, PURCHASE_SPECS);
        if (list.length) { form.setErrors(list); form.focusFirst(); return; }
      }
      const message = e instanceof ApiRequestError ? e.messageAr : "تعذر تحويل أمر الشراء";
      setMessage(message);
      toast.toast({ kind: "error", title: "تعذر الاستلام", message, persistent: true });
    } finally {
      setSaving(false);
    }
  }

  return (
    <Card className="space-y-5">
      <form onSubmit={submit} className="space-y-5">
        <ErrorSummary form={form} />
        <div className="rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-900">
          <div className="font-bold">استلام أمر شراء #{order.number} — {order.supplier_name}</div>
          <div className="mt-1 text-emerald-800">اكتب سعر الوحدة والكمية المستلمة. الأصناف اللي ما وصلتش اترك كميتها 0.</div>
        </div>
        <div className="grid grid-cols-1 gap-5 lg:grid-cols-[minmax(0,1fr)_340px] lg:items-start">
        <div className="min-w-0 space-y-5">
        <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
          <Field label="تاريخ الفاتورة">
            <Input type="date" value={date} onChange={(e) => setDate(e.target.value)} />
          </Field>
          <div className="md:col-span-2">
            <Field label="المورد"><div className="rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-sm font-semibold text-slate-800">{order.supplier_name}</div></Field>
          </div>
        </div>

        {kind === "products" ? (
          <div className="space-y-3">
            <div className="flex items-center justify-between gap-2">
              <div className="font-semibold">أصناف الأمر</div>
              <Button type="button" variant="ghost" onClick={() => setShowReceiveAddProduct((v) => !v)}>+ أضف صنف</Button>
            </div>
            {showReceiveAddProduct && (
              <div className="rounded-xl border border-slate-200 bg-slate-50 p-3 space-y-2">
                <Field label="بحث عن منتج لإضافته (زيادة)">
                  <Input value={productSearch} onChange={(e) => setProductSearch(e.target.value)} placeholder="اكتب اسم المنتج أو الباركود" />
                </Field>
                <div className="max-h-48 overflow-auto divide-y rounded-lg border border-slate-200 bg-white">
                  {products.map((p) => (
                    <button type="button" key={p.id} className="flex w-full items-center justify-between px-3 py-2 text-right text-sm hover:bg-blue-50"
                      onClick={() => {
                        setProductLines((prev) => [...prev, { localId: newId(), product_id: p.id, name: p.name, qty: "1", unit_cost: "", isExtra: true, notArrived: false }]);
                        setShowReceiveAddProduct(false); setProductSearch("");
                      }}>
                      <span>{p.name}</span><span className="text-xs text-slate-500">الرصيد: {p.current_qty}</span>
                    </button>
                  ))}
                  {products.length === 0 && <div className="px-3 py-2 text-sm text-slate-500">لا نتائج</div>}
                </div>
              </div>
            )}
            <div className="overflow-x-auto rounded-xl border border-slate-200">
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-b bg-slate-50 text-right text-slate-600">
                    <th className="p-3">المنتج</th>
                    <th className="p-3">مطلوب</th>
                    <th className="p-3">مستلم قبل كده</th>
                    <th className="p-3">متبقي</th>
                    <th className="p-3">وصل دلوقتي</th>
                    <th className="p-3">سعر الوحدة (ج.م)</th>
                    <th className="p-3">إجراء</th>
                  </tr>
                </thead>
                <tbody>
                  {productLines.map((line) => (
                    <tr className={`border-t ${line.notArrived ? "opacity-50 bg-slate-50" : ""}`} key={line.localId}>
                      <td className="p-3 font-medium text-slate-900">
                        {line.name}
                        {line.isExtra && <span className="mr-2 rounded bg-amber-100 px-2 py-0.5 text-xs font-semibold text-amber-800">زيادة</span>}
                        {line.notArrived && <span className="mr-2 text-xs text-slate-500">(ما جاش)</span>}
                      </td>
                      <td className="p-3 text-slate-700">{line.isExtra ? "—" : formatCount(line.qty_ordered ?? 0)}</td>
                      <td className="p-3 text-slate-700">{line.isExtra ? "—" : formatCount(line.qty_received_before ?? 0)}</td>
                      <td className="p-3 text-slate-700">{line.isExtra ? "—" : formatCount(line.max_qty ?? 0)}</td>
                      <td className="p-3">
                        <Input type="number" min={0} step={1} value={line.notArrived ? "0" : line.qty} disabled={line.notArrived}
                          onChange={(e) => setProductLines((prev) => prev.map((l) => l.localId === line.localId ? { ...l, qty: e.target.value, notArrived: false } : l))} />
                      </td>
                      <td className="p-3">
                        <Input type="number" min="0" step="0.01" inputMode="decimal" value={line.unit_cost} disabled={line.notArrived || (!line.isExtra && Number(line.notArrived ? 0 : line.qty) === 0)}
                          onChange={(e) => setProductLines((prev) => prev.map((l) => l.localId === line.localId ? { ...l, unit_cost: e.target.value } : l))} />
                      </td>
                      <td className="p-3">
                        {line.isExtra ? (
                          <button type="button" className="text-sm font-semibold text-red-700 underline underline-offset-2" onClick={() => setProductLines((prev) => prev.filter((l) => l.localId !== line.localId))}>حذف</button>
                        ) : line.notArrived ? (
                          <button type="button" className="text-sm font-semibold text-blue-700 underline underline-offset-2" onClick={() => setProductLines((prev) => prev.map((l) => l.localId === line.localId ? { ...l, notArrived: false, qty: String(l.max_qty ?? 0) } : l))}>رجّعه</button>
                        ) : (
                          <button type="button" className="text-sm font-semibold text-slate-700 underline underline-offset-2" onClick={() => setProductLines((prev) => prev.map((l) => l.localId === line.localId ? { ...l, notArrived: true, qty: "0" } : l))}>ما جاش</button>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        ) : (
          <div className="space-y-3">
            <div className="flex items-center justify-between gap-2">
              <div className="font-semibold">هواتف الطلب (املأ بيانات المستلم)</div>
              <Button type="button" variant="ghost" onClick={() => { setShowReceiveAddPhone((v)=>!v); setReceiveExtraPhoneModel(""); setReceiveExtraPhoneModelLabel(null); }}>+ أضف هاتف (زيادة)</Button>
            </div>
            {showReceiveAddPhone && (
              <div className="rounded-xl border border-amber-200 bg-amber-50 p-3 space-y-2">
                <div className="text-sm font-semibold text-amber-900">إضافة هاتف زيادة (اختر الموديل من القائمة)</div>
                <DeviceModelPicker
                  id="receive-extra-phone-model"
                  label="موديل الهاتف"
                  value={receiveExtraPhoneModel}
                  selectedLabel={receiveExtraPhoneModelLabel}
                  onChangeText={(next) => { setReceiveExtraPhoneModel(next); if (receiveExtraPhoneModelLabel && next.trim() !== receiveExtraPhoneModelLabel.trim()) setReceiveExtraPhoneModelLabel(null); }}
                  onPick={(m) => {
                    setPhoneLines((prev) => [...prev, { localId: newId(), brand: m.brand, model: m.model, storage: "", color: "", imei: "", imei2: "", serial: "", condition: "new", condition_notes: "", unit_cost: "", sale_price: "0", min_sale_price: "0", files: [], isExtra: true, notArrived: false, device_model_id: m.model_id } as PhoneLine]);
                    setShowReceiveAddPhone(false);
                    setReceiveExtraPhoneModel("");
                    setReceiveExtraPhoneModelLabel(null);
                  }}
                />
              </div>
            )}
            {phoneLines.length === 0 && <div className="text-sm text-slate-500">لا توجد وحدات للاستلام.</div>}
            {phoneLines.map((line, idx) => (
              <div key={line.localId} className={`rounded-xl border border-slate-200 p-4 space-y-3 ${line.notArrived ? "opacity-50 bg-slate-50" : ""}`}>
                <div className="flex items-center justify-between gap-2">
                  <div className="font-semibold text-slate-800">
                    هاتف #{idx + 1} — {line.brand} {line.model}
                    {line.isExtra ? <span className="mr-2 rounded bg-amber-100 px-2 py-0.5 text-xs text-amber-800">زيادة</span> : null}
                    {line.notArrived ? <span className="mr-2 text-xs text-slate-500">(ما جاش)</span> : null}
                  </div>
                  <div className="flex items-center gap-3">
                    {!line.isExtra && (line.notArrived ? (
                      <button type="button" className="text-sm font-semibold text-blue-700 underline underline-offset-2" onClick={() => setPhoneLines((prev) => prev.map((l) => l.localId === line.localId ? { ...l, notArrived: false } : l))}>رجّعه</button>
                    ) : (
                      <button type="button" className="text-sm font-semibold text-slate-700 underline underline-offset-2" onClick={() => setPhoneLines((prev) => prev.map((l) => l.localId === line.localId ? { ...l, notArrived: true } : l))}>ما جاش</button>
                    ))}
                    {line.isExtra && <button type="button" className="text-sm font-semibold text-red-700 underline underline-offset-2" onClick={() => setPhoneLines((prev) => prev.filter((l) => l.localId !== line.localId))}>حذف</button>}
                  </div>
                </div>
                {!line.notArrived && (
                <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                  <Field label="الماركة"><Input value={line.brand} onChange={(e) => setPhoneLines((prev) => prev.map((l) => l.localId===line.localId ? {...l, brand:e.target.value}:l))} /></Field>
                  <Field label="الموديل"><Input value={line.model} onChange={(e) => setPhoneLines((prev) => prev.map((l) => l.localId===line.localId ? {...l, model:e.target.value}:l))} /></Field>
                  <Field label="IMEI"><Input dir="ltr" value={line.imei} onChange={(e) => setPhoneLines((prev) => prev.map((l) => l.localId===line.localId ? {...l, imei: toWesternDigits(e.target.value)}:l))} /></Field>
                  <Field label="IMEI 2"><Input dir="ltr" value={line.imei2} onChange={(e) => setPhoneLines((prev) => prev.map((l) => l.localId===line.localId ? {...l, imei2: toWesternDigits(e.target.value)}:l))} /></Field>
                  <Field label="اللون"><Input value={line.color} onChange={(e) => setPhoneLines((prev) => prev.map((l) => l.localId===line.localId ? {...l, color:e.target.value}:l))} /></Field>
                  <Field label="السعة"><Input value={line.storage} onChange={(e) => setPhoneLines((prev) => prev.map((l) => l.localId===line.localId ? {...l, storage:e.target.value}:l))} /></Field>
                  <Field label="سيريال"><Input dir="ltr" value={line.serial} onChange={(e) => setPhoneLines((prev) => prev.map((l) => l.localId===line.localId ? {...l, serial:e.target.value}:l))} /></Field>
                  <Field label="الحالة">
                    <Select value={line.condition} onChange={(e) => setPhoneLines((prev) => prev.map((l) => l.localId===line.localId ? {...l, condition: e.target.value as "new"|"used"}:l))}>
                      <option value="new">جديد</option>
                      <option value="used">مستعمل</option>
                    </Select>
                  </Field>
                  <Field label="سعر الشراء (ج.م)"><Input type="number" min="0" step="0.01" inputMode="decimal" value={line.unit_cost} onChange={(e) => setPhoneLines((prev) => prev.map((l) => l.localId===line.localId ? {...l, unit_cost:e.target.value}:l))} /></Field>
                  <Field label="سعر البيع (ج.م)"><Input type="number" min="0" step="0.01" inputMode="decimal" value={line.sale_price} onChange={(e) => setPhoneLines((prev) => prev.map((l) => l.localId===line.localId ? {...l, sale_price:e.target.value}:l))} /></Field>
                  {line.condition === "used" && (
                    <>
                      <Field label="أقل سعر بيع (ج.م)"><Input type="number" min="0" step="0.01" inputMode="decimal" value={line.min_sale_price} onChange={(e) => setPhoneLines((prev) => prev.map((l) => l.localId===line.localId ? {...l, min_sale_price:e.target.value}:l))} /></Field>
                      <Field label="ملاحظات الحالة"><Input value={line.condition_notes} onChange={(e) => setPhoneLines((prev) => prev.map((l) => l.localId===line.localId ? {...l, condition_notes:e.target.value}:l))} /></Field>
                    </>
                  )}
                </div>
                )}
              </div>
            ))}
          </div>
        )}

        <label className="flex items-center gap-2 rounded-xl border border-slate-200 bg-slate-50 px-4 py-3 text-sm">
          <input type="checkbox" checked={closeWithReceived} onChange={(e) => setCloseWithReceived(e.target.checked)} />
          اقفل الطلب بالمستلم فقط
          <span className="text-slate-500">(المتبقي لن يُستكمل في هذا الطلب)</span>
        </label>
        <Field label="ملاحظات">
          <textarea className="w-full rounded-xl border border-slate-200 px-3 py-2 min-h-24" value={notes} onChange={(e) => setNotes(e.target.value)} />
        </Field>
        </div>
        <aside className="space-y-4 lg:sticky lg:top-24 lg:max-h-[calc(100vh-8rem)] lg:overflow-y-auto">
        <div className="rounded-xl bg-blue-50 border border-blue-100 p-4 space-y-3">
          <div className="flex justify-between text-lg font-bold text-blue-800 border-b border-blue-200 pb-2">
            <span>إجمالي الفاتورة</span>
            <strong>{<Money value={total} />}</strong>
          </div>
          {taxEnabled && (
            <div className="flex justify-between">
              <span>الضريبة</span>
              <strong>{<Money value={tax} />}</strong>
            </div>
          )}
          <div className="space-y-2">
            <span className="block">المدفوع الآن</span>
            <Input type="number" inputMode="decimal" min="0" step="0.01" dir="ltr" className="w-full" value={paidNowStr} placeholder={formatAmount(total)} onChange={(e) => setPaidNowStr(e.target.value)} />
            <div className="flex gap-2">
              <Button type="button" variant="ghost" className="h-9 flex-1 px-3" onClick={() => setPaidNowStr("")}>دفع كامل</Button>
              <Button type="button" variant="ghost" className="h-9 flex-1 px-3" onClick={() => setPaidNowStr("0")}>آجل</Button>
            </div>
          </div>
          {paidNowPiasters > 0 && (
            <PaymentPanel
              total={paidNowPiasters}
              methods={paymentMethods}
              rows={payRows}
              setRows={setPayRows}
              normal
              selectedMethod={selectedMethod}
              onSelectMethod={onSelectMethod}
              onMethodUsed={onMethodUsed}
              methodsLoading={methodsLoading}
              methodsError={methodsError}
            />
          )}
          <div className="flex justify-between border-t border-blue-200 pt-2">
            <span>الباقي للمورد</span>
            <strong className="ltr-num text-amber-700">{<Money value={debtPiasters} />}</strong>
          </div>
        </div>
        <div>{message && <div className="mt-2 text-sm text-slate-700">{message}</div>}</div>
        {can("action.purchase_order.receive") && (
          <Button type="submit" variant="success" className="w-full" disabled={saving}>
            {saving ? "جارٍ حفظ الاستلام…" : "حفظ الاستلام"}
          </Button>
        )}
        </aside>
        </div>
      </form>
    </Card>
  );
}
