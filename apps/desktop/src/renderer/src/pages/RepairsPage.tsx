import { PaymentPanel, evaluatePayments, newPayRow, usePaymentMethods, type PayRow } from "../components/PaymentPanel";
import { useEffect, useRef, useState, type ChangeEvent } from "react";
import {
  Ban,
  CheckCircle2,
  Inbox,
  List,
  PackageCheck,
  Plus,
  Printer,
  Smartphone,
  Wrench,
  X,
} from "lucide-react";
import { formatEGP } from "@cashier/shared";
import { api, ApiRequestError } from "../lib/api";
import { useOwner } from "../lib/useOwner";
import { Button, Card, Field, Input, Select, Table } from "../components/ui";
import { PageHeader } from "../components/PageHeader";
import { Tabs, type TabItem } from "../components/Tabs";
import { useToast } from "../components/Toast";
import { formatDateTime } from "./accounts/shared";

type Status = "received" | "in_progress" | "ready" | "delivered" | "cancelled";
type Paged<T> = { items: T[]; page: number; page_size: number; total: number };
type Row = {
  id: number;
  number: number;
  customer_name: string;
  customer_phone: string;
  device_model: string;
  fault: string;
  status: Status;
  estimated_price: number | null;
  final_price: number | null;
  received_at: string;
  deposits_paid: number;
};
type Part = {
  id: number;
  product_id: number | null;
  product_name: string | null;
  description: string | null;
  qty: number;
  unit_price: number;
  unit_cost?: number;
  cost_total?: number;
  non_returnable: number;
  voided_at: string | null;
};
type Payment = {
  id: number;
  type: "deposit" | "final" | "refund";
  amount: number;
  paid_at: string;
};
type PriceRequest = {
  id: number;
  old_price: number | null;
  new_price: number;
  reason: string;
  status: "pending" | "approved" | "rejected";
  requested_at: string;
  decision_channel: string | null;
};
type Detail = Row & {
  accessories: string | null;
  lock_code: string | null;
  notes: string | null;
  ready_at: string | null;
  delivered_at: string | null;
  cancelled_at: string | null;
  cancel_reason: string | null;
  refunded: number;
  final_paid: number;
  parts_price: number;
  /** Present only when the server knows the caller is the owner. */
  parts_cost?: number;
  profit?: number | null;
  parts: Part[];
  payments: Payment[];
  price_requests: PriceRequest[];
};
type ProductRow = {
  id: number;
  name: string;
  sale_price: number;
  qty?: number;
};

const STATUS_LABEL: Record<Status, string> = {
  received: "مستلم",
  in_progress: "قيد الصيانة",
  ready: "جاهز للتسليم",
  delivered: "مسلّم",
  cancelled: "ملغاة",
};
const STATUS_CLASS: Record<Status, string> = {
  received: "bg-slate-100 text-slate-700",
  in_progress: "bg-blue-100 text-blue-700",
  ready: "bg-emerald-100 text-emerald-700",
  delivered: "bg-slate-200 text-slate-600",
  cancelled: "bg-red-100 text-red-700",
};
const TABS: TabItem[] = [
  { key: "open", label: "المفتوحة", icon: Inbox },
  { key: "received", label: "مستلمة", icon: Smartphone },
  { key: "in_progress", label: "قيد الصيانة", icon: Wrench },
  { key: "ready", label: "جاهزة", icon: CheckCircle2 },
  { key: "delivered", label: "مسلّمة", icon: PackageCheck },
  { key: "cancelled", label: "ملغاة", icon: Ban },
  { key: "all", label: "الكل", icon: List },
];

const uid = () =>
  globalThis.crypto?.randomUUID?.() ?? `${Date.now()}-${Math.random()}`;
const errorText = (error: unknown, fallback: string) =>
  error instanceof ApiRequestError ? error.messageAr : fallback;

/** "12.5" -> 1250 piasters, without floating point. null when empty or invalid. */
function parseEGP(value: string): number | null {
  const s = value.trim().replace(/,/g, "");
  if (!/^\d+(\.\d{1,2})?$/.test(s)) return null;
  const [whole = "0", frac = ""] = s.split(".");
  const n = Number(whole) * 100 + Number((frac + "00").slice(0, 2));
  return Number.isSafeInteger(n) ? n : null;
}
function egpText(piasters: number | null | undefined): string {
  if (piasters === null || piasters === undefined) return "";
  const rest = piasters % 100;
  return `${Math.floor(piasters / 100)}${rest ? "." + String(rest).padStart(2, "0") : ""}`;
}

function StatusBadge({ status }: { status: Status }) {
  return (
    <span
      className={`inline-block rounded-full px-2.5 py-0.5 text-xs font-semibold ${STATUS_CLASS[status]}`}
    >
      {STATUS_LABEL[status]}
    </span>
  );
}

const areaClass =
  "w-full min-h-[84px] px-3.5 py-2.5 rounded-xl border border-line bg-white text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-brand/40 focus:border-brand";

// ───────────────────────── page ─────────────────────────
export function RepairsPage() {
  const toast = useToast();
  const owner = useOwner();
  const [mode, setMode] = useState<"list" | "create">("list");
  const [status, setStatus] = useState("open");
  const [search, setSearch] = useState("");
  const [page, setPage] = useState(1);
  const [data, setData] = useState<Paged<Row> | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [listVersion, setListVersion] = useState(0);
  const [openId, setOpenId] = useState<number | null>(null);
  const [detail, setDetail] = useState<Detail | null>(null);
  const [saving, setSaving] = useState(false);
  const createRequestId = useRef(uid());

  useEffect(() => {
    if (mode !== "list" || openId !== null) return;
    let cancelled = false;
    const timer = window.setTimeout(() => {
      setLoading(true);
      setError("");
      const q = new URLSearchParams({
        page: String(page),
        page_size: "10",
        search,
        status,
      });
      api<Paged<Row>>(`/repairs?${q}`)
        .then((result) => {
          if (!cancelled) setData(result);
        })
        .catch((e) => {
          if (!cancelled) setError(errorText(e, "تعذر تحميل تذاكر الصيانة"));
        })
        .finally(() => {
          if (!cancelled) setLoading(false);
        });
    }, 250);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [mode, openId, page, search, status, listVersion]);

  // Reloads when the owner unlocks or locks, so cost and profit appear or disappear.
  useEffect(() => {
    if (openId === null) {
      setDetail(null);
      return;
    }
    let cancelled = false;
    api<Detail>(`/repairs/${openId}`)
      .then((result) => {
        if (!cancelled) setDetail(result);
      })
      .catch((e) => {
        if (!cancelled) setError(errorText(e, "تعذر تحميل التذكرة"));
      });
    return () => {
      cancelled = true;
    };
  }, [openId, owner.active]);

  async function printSticker(ticketId: number) {
    try {
      await api(`/print/repairs/${ticketId}/sticker`, { method: "POST" });
      toast.toast({ kind: "success", title: "تمت طباعة الاستيكر", message: "" });
    } catch (e) {
      toast.toast({
        kind: "error",
        title: "تعذرت طباعة الاستيكر",
        message: errorText(e, "حدث خطأ أثناء طباعة الاستيكر"),
        persistent: true,
      });
    }
  }

  async function createTicket(values: FormValues) {
    if (saving) return;
    setSaving(true);
    setError("");
    try {
      const body: Record<string, unknown> = {
        request_id: createRequestId.current,
        customer_name: values.customer_name,
        customer_phone: values.customer_phone,
        device_model: values.device_model,
        fault: values.fault,
      };
      if (values.accessories) body.accessories = values.accessories;
      if (values.lock_code) body.lock_code = values.lock_code;
      if (values.notes) body.notes = values.notes;
      if (values.estimated !== null) body.estimated_price = values.estimated;
      const created = await api<Detail>("/repairs", { method: "POST", body });
      createRequestId.current = uid();
      toast.toast({
        kind: "success",
        title: "تم استلام الجهاز",
        message: `تذكرة صيانة رقم ${created.number}`,
      });
      setMode("list");
      setDetail(created);
      setOpenId(created.id);
      setListVersion((v) => v + 1);
      void printSticker(created.id);
    } catch (e) {
      setError(errorText(e, "تعذر تسجيل التذكرة"));
    } finally {
      setSaving(false);
    }
  }

  const pages = Math.max(
    1,
    Math.ceil((data?.total ?? 0) / (data?.page_size ?? 10)),
  );

  return (
    <div className="space-y-6">
      <PageHeader
        icon={Wrench}
        title="الصيانة"
        subtitle="استلام الأجهزة ومتابعة الإصلاح والعربون والتسليم"
        action={
          openId === null ? (
            <Button
              variant={mode === "create" ? "ghost" : "success"}
              onClick={() => setMode(mode === "create" ? "list" : "create")}
            >
              {mode === "create" ? (
                <>
                  <X className="ml-2 h-4 w-4" aria-hidden="true" />
                  رجوع للقائمة
                </>
              ) : (
                <>
                  <Plus className="ml-2 h-4 w-4" aria-hidden="true" />
                  استلام جهاز
                </>
              )}
            </Button>
          ) : undefined
        }
      />
      {openId === null && mode === "list" && (
        <div className="overflow-x-auto overflow-y-hidden rounded-2xl border border-slate-200 bg-white px-6 pt-2">
          <Tabs
            tabs={TABS}
            active={status}
            onChange={(key) => {
              setStatus(key);
              setPage(1);
            }}
          />
        </div>
      )}
      {error && (
        <div
          role="alert"
          className="rounded-xl border border-red-200 bg-red-50 p-3 text-sm text-red-700"
        >
          {error}
        </div>
      )}

      {mode === "create" && openId === null ? (
        <Card>
          <h2 className="mb-4 text-lg font-bold">استلام جهاز جديد</h2>
          <TicketForm
            busy={saving}
            submitLabel="حفظ التذكرة"
            onSubmit={(values) => void createTicket(values)}
            onCancel={() => setMode("list")}
          />
        </Card>
      ) : openId !== null ? (
        detail ? (
          <TicketView
            ticket={detail}
            onChange={(next) => {
              setDetail(next);
              setListVersion((v) => v + 1);
            }}
            onClose={() => {
              setOpenId(null);
              setListVersion((v) => v + 1);
            }}
          />
        ) : (
          <Card>
            <div className="py-8 text-center text-slate-500">جاري التحميل…</div>
          </Card>
        )
      ) : (
        <Card>
          <div className="mb-5 max-w-md">
            <Field label="بحث (رقم التذكرة، الاسم، التليفون، الموديل)">
              <Input
                value={search}
                onChange={(e) => {
                  setSearch(e.target.value);
                  setPage(1);
                }}
              />
            </Field>
          </div>
          {loading && !data ? (
            <div className="py-8 text-center text-slate-500">جاري التحميل…</div>
          ) : !data?.items.length ? (
            <div className="py-8 text-center text-slate-500">
              لا توجد تذاكر صيانة
            </div>
          ) : (
            <>
              <Table>
                <thead>
                  <tr>
                    <th className="p-3">رقم</th>
                    <th className="p-3">العميل</th>
                    <th className="p-3">الجهاز</th>
                    <th className="p-3">العطل</th>
                    <th className="p-3">الحالة</th>
                    <th className="p-3">العربون</th>
                    <th className="p-3">التاريخ</th>
                    <th />
                  </tr>
                </thead>
                <tbody>
                  {data.items.map((r) => (
                    <tr className="border-t" key={r.id}>
                      <td className="p-3 font-bold">#{r.number}</td>
                      <td className="p-3">
                        {r.customer_name}
                        <div className="text-xs text-slate-500 ltr-num">
                          {r.customer_phone}
                        </div>
                      </td>
                      <td className="p-3">{r.device_model}</td>
                      <td className="p-3 max-w-[220px] truncate">{r.fault}</td>
                      <td className="p-3">
                        <StatusBadge status={r.status} />
                      </td>
                      <td className="p-3">
                        {r.deposits_paid > 0 ? formatEGP(r.deposits_paid) : "—"}
                      </td>
                      <td className="p-3 ltr-num">
                        {r.received_at.slice(0, 10)}
                      </td>
                      <td className="p-3">
                        <Button
                          variant="ghost"
                          className="h-9 px-3"
                          onClick={() => setOpenId(r.id)}
                        >
                          فتح
                        </Button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </Table>
              <div className="mt-4 flex items-center justify-between text-sm">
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
      )}
    </div>
  );
}

// ───────────────────────── create / edit form ─────────────────────────
type FormValues = {
  customer_name: string;
  customer_phone: string;
  device_model: string;
  fault: string;
  accessories: string;
  lock_code: string;
  notes: string;
  estimated: number | null;
  final: number | null;
};

function TicketForm({
  initial,
  withFinal,
  busy,
  submitLabel,
  onSubmit,
  onCancel,
}: {
  initial?: Detail;
  withFinal?: boolean;
  busy: boolean;
  submitLabel: string;
  onSubmit: (values: FormValues) => void;
  onCancel: () => void;
}) {
  const [f, setF] = useState({
    customer_name: initial?.customer_name ?? "",
    customer_phone: initial?.customer_phone ?? "",
    device_model: initial?.device_model ?? "",
    fault: initial?.fault ?? "",
    accessories: initial?.accessories ?? "",
    lock_code: initial?.lock_code ?? "",
    notes: initial?.notes ?? "",
    estimated: egpText(initial?.estimated_price),
    final: egpText(initial?.final_price),
  });
  const [message, setMessage] = useState("");
  const set =
    (key: keyof typeof f) =>
    (e: ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) =>
      setF({ ...f, [key]: e.target.value });

  function submit() {
    const name = f.customer_name.trim();
    const phone = f.customer_phone.trim();
    const model = f.device_model.trim();
    const fault = f.fault.trim();
    if (!name || !phone || !model || !fault) {
      setMessage("اسم العميل والتليفون والموديل والعطل بيانات إجبارية");
      return;
    }
    const estimated = f.estimated.trim() ? parseEGP(f.estimated) : null;
    if (f.estimated.trim() && estimated === null) {
      setMessage("السعر التقديري غير صحيح");
      return;
    }
    const final = f.final.trim() ? parseEGP(f.final) : null;
    if (f.final.trim() && (final === null || final <= 0)) {
      setMessage("السعر النهائي غير صحيح");
      return;
    }
    setMessage("");
    onSubmit({
      customer_name: name,
      customer_phone: phone,
      device_model: model,
      fault,
      accessories: f.accessories.trim(),
      lock_code: f.lock_code.trim(),
      notes: f.notes.trim(),
      estimated,
      final,
    });
  }

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-1 gap-3 md:grid-cols-3">
        <Field label="اسم العميل">
          <Input maxLength={120} value={f.customer_name} onChange={set("customer_name")} />
        </Field>
        <Field label="رقم التليفون">
          <Input maxLength={30} inputMode="tel" value={f.customer_phone} onChange={set("customer_phone")} />
        </Field>
        <Field label="موديل الجهاز">
          <Input maxLength={120} value={f.device_model} onChange={set("device_model")} />
        </Field>
        <Field label="الملحقات المستلمة (شريحة، كفر، شاحن…)">
          <Input maxLength={300} value={f.accessories} onChange={set("accessories")} />
        </Field>
        <Field label="كود القفل (اختياري)">
          <Input maxLength={64} value={f.lock_code} onChange={set("lock_code")} />
        </Field>
        <Field label="السعر التقديري (ج)">
          <Input inputMode="decimal" value={f.estimated} onChange={set("estimated")} />
        </Field>
        {withFinal && (
          <Field label="السعر النهائي (ج)">
            <Input inputMode="decimal" value={f.final} onChange={set("final")} />
          </Field>
        )}
      </div>
      <Field label="العطل">
        <textarea className={areaClass} maxLength={500} value={f.fault} onChange={set("fault")} />
      </Field>
      <Field label="ملاحظات (اختياري)">
        <textarea className={areaClass} maxLength={500} value={f.notes} onChange={set("notes")} />
      </Field>
      {message && (
        <div role="alert" className="text-sm text-red-700">
          {message}
        </div>
      )}
      <div className="flex gap-2">
        <Button variant="success" disabled={busy} onClick={submit}>
          {busy ? "جاري الحفظ…" : submitLabel}
        </Button>
        <Button variant="ghost" onClick={onCancel}>
          إلغاء
        </Button>
      </div>
    </div>
  );
}

// ───────────────────────── ticket screen ─────────────────────────
type Panel = null | "edit" | "deposit" | "deliver" | "cancel" | "price";

function TicketView({
  ticket,
  onChange,
  onClose,
}: {
  ticket: Detail;
  onChange: (next: Detail) => void;
  onClose: () => void;
}) {
  const owner = useOwner();
  const toast = useToast();
  const [panel, setPanel] = useState<Panel>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [showLock, setShowLock] = useState(false);
  const depositRequestId = useRef(uid());
  const [depositText, setDepositText] = useState("");
  const [finalText, setFinalText] = useState(
    egpText(ticket.final_price ?? ticket.estimated_price),
  );
  const [cancelReason, setCancelReason] = useState("");
  const [refundText, setRefundText] = useState("");
  const [customRefund, setCustomRefund] = useState(false);
  const { methods: payMethods, loading: payLoading, error: payError } = usePaymentMethods("repair");
  const [payRows, setPayRows] = useState<PayRow[]>([]);
  const defaultPayCode = (payMethods.find((m) => m.code === "repair") ?? payMethods[0])?.code;
  // Every panel starts with one row on the repair cashbox; switching panels resets it.
  useEffect(() => {
    if (defaultPayCode) setPayRows([newPayRow(defaultPayCode)]);
  }, [panel, defaultPayCode]);
  const [returnIds, setReturnIds] = useState<number[]>([]);
  const [printing, setPrinting] = useState(false);
  const [priceText, setPriceText] = useState("");
  const [priceReason, setPriceReason] = useState("");
  const [decideChannel, setDecideChannel] = useState("phone");
  const [decideNote, setDecideNote] = useState("");

  const isOpen =
    ticket.status === "received" ||
    ticket.status === "in_progress" ||
    ticket.status === "ready";
  const partsEditable =
    ticket.status === "received" || ticket.status === "in_progress";
  const fullView = typeof ticket.parts_cost === "number";
  const activeParts = ticket.parts.filter((p) => !p.voided_at);
  const held = ticket.deposits_paid - ticket.refunded;
  const pending = ticket.price_requests.find((r) => r.status === "pending");
  // Suggested refund = the deposit minus the cost of parts that stay consumed (owner view only).
  const keptCost = activeParts
    .filter((p) => !returnIds.includes(p.id))
    .reduce((sum, p) => sum + (p.cost_total ?? 0), 0);
  const suggestedRefund = Math.max(held - keptCost, 0);

  const [stickerPrinting, setStickerPrinting] = useState(false);

  async function printStickerAgain() {
    if (stickerPrinting) return;
    setStickerPrinting(true);
    try {
      await api(`/print/repairs/${ticket.id}/sticker`, { method: "POST" });
      toast.toast({ kind: "success", title: "تمت طباعة الاستيكر", message: "" });
    } catch (e) {
      toast.toast({
        kind: "error",
        title: "تعذرت طباعة الاستيكر",
        message: errorText(e, "حدث خطأ أثناء طباعة الاستيكر"),
        persistent: true,
      });
    } finally {
      setStickerPrinting(false);
    }
  }

  async function printReceipt() {
    if (printing) return;
    setPrinting(true);
    try {
      await api(`/print/repairs/${ticket.id}`, { method: "POST" });
      toast.toast({ kind: "success", title: "تم إرسال الإيصال للطابعة", message: "" });
    } catch (e) {
      toast.toast({
        kind: "error",
        title: "تعذرت الطباعة",
        message: errorText(e, "حدث خطأ أثناء الطباعة"),
        persistent: true,
      });
    } finally {
      setPrinting(false);
    }
  }

  function requestPrice() {
    const price = parseEGP(priceText);
    if (price === null || price <= 0) {
      setMessage("اكتب سعرًا جديدًا صحيحًا");
      return;
    }
    if (!priceReason.trim()) {
      setMessage("اكتب سبب تعديل السعر");
      return;
    }
    void act(async () => {
      const next = await post("/price-requests", { new_price: price, reason: priceReason.trim() });
      setPriceText("");
      setPriceReason("");
      return next;
    }, "تم تسجيل طلب تعديل السعر");
  }

  function decidePrice(decision: "approve" | "reject") {
    if (!pending) return;
    void act(
      () => post(`/price-requests/${pending.id}/decide`, { decision, channel: decideChannel, note: decideNote.trim() || undefined }),
      decision === "approve" ? "وافق العميل وتم تحديث السعر" : "تم تسجيل رفض العميل",
    );
  }

  async function act(fn: () => Promise<Detail>, success?: string) {
    if (busy) return;
    setBusy(true);
    setMessage("");
    try {
      const next = await fn();
      onChange(next);
      setPanel(null);
      if (success)
        toast.toast({
          kind: "success",
          title: success,
          message: `تذكرة صيانة رقم ${ticket.number}`,
        });
    } catch (e) {
      setMessage(errorText(e, "تعذر تنفيذ العملية"));
    } finally {
      setBusy(false);
    }
  }
  const post = (path: string, body?: unknown) =>
    api<Detail>(`/repairs/${ticket.id}${path}`, { method: "POST", body: body ?? {} });

  function saveEdit(values: FormValues) {
    void act(
      () =>
        post("/update", {
          customer_name: values.customer_name,
          customer_phone: values.customer_phone,
          device_model: values.device_model,
          fault: values.fault,
          accessories: values.accessories || null,
          lock_code: values.lock_code || null,
          notes: values.notes || null,
          estimated_price: values.estimated,
          final_price: values.final,
        }),
      "تم حفظ التعديلات",
    );
  }

  function deposit() {
    const amount = parseEGP(depositText);
    if (amount === null || amount <= 0) {
      setMessage("اكتب مبلغ عربون صحيح");
      return;
    }
    void act(async () => {
      const next = await post("/deposit", { amount, request_id: depositRequestId.current, payments: depositPay.splits });
      depositRequestId.current = uid();
      setDepositText("");
      return next;
    }, "تم تسجيل العربون");
  }

  const finalPrice = parseEGP(finalText);
  const due = finalPrice === null ? null : finalPrice - held;
  const depositAmount = parseEGP(depositText);
  const depositPay = evaluatePayments(payRows, depositAmount ?? 0);
  const deliverPay = evaluatePayments(payRows, due !== null && due > 0 ? due : 0);
  const refundAmount = refundText.trim() ? parseEGP(refundText) : 0;
  const refundPay = evaluatePayments(payRows, refundAmount ?? 0);
  const payPanel = (total: number) =>
    payLoading ? (
      <div className="text-sm text-slate-500">جاري تحميل وسائل الدفع…</div>
    ) : payError || !payMethods.length ? (
      <div className="rounded-xl bg-red-50 p-3 text-sm text-red-700">{payError || "لا توجد وسيلة دفع متاحة"}</div>
    ) : (
      <PaymentPanel total={total} methods={payMethods} rows={payRows} setRows={setPayRows} />
    );
  function deliver() {
    if (finalPrice === null || finalPrice <= 0) {
      setMessage("اكتب السعر النهائي");
      return;
    }
    void act(
      () => post("/deliver", { final_price: finalPrice, payments: due !== null && due > 0 ? deliverPay.splits : undefined }),
      "تم تسليم الجهاز",
    );
  }

  function cancelTicket() {
    const refund = refundText.trim() ? parseEGP(refundText) : 0;
    if (!cancelReason.trim()) {
      setMessage("اكتب سبب الإلغاء");
      return;
    }
    if (refund === null || refund > held) {
      setMessage("مبلغ الإرجاع غير صحيح أو أكبر من العربون المدفوع");
      return;
    }
    if (customRefund && refund > 0 && !refundPay.valid) {
      setMessage(refundPay.error || "وزّع مبلغ الإرجاع على وسائل الدفع بالظبط");
      return;
    }
    void act(
      () =>
        owner.run(() =>
          post("/cancel", {
            reason: cancelReason.trim(),
            refund_amount: refund,
            refund_payments: customRefund && refund > 0 ? refundPay.splits : undefined,
            return_part_ids: returnIds,
          }),
        ),
      "تم إلغاء التذكرة",
    );
  }

  return (
    <div className="space-y-5">
      <Card>
        <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <h2 className="text-xl font-bold">تذكرة صيانة #{ticket.number}</h2>
            <StatusBadge status={ticket.status} />
          </div>
          <div className="flex flex-wrap gap-2">
            {ticket.status !== "cancelled" && (
              <Button variant="success" disabled={printing} onClick={() => void printReceipt()}>
                <Printer className="ml-2 h-4 w-4" aria-hidden="true" />
                {printing ? "جاري الطباعة…" : "طباعة"}
              </Button>
            )}
            {ticket.status !== "cancelled" && (
              <Button disabled={stickerPrinting} onClick={() => void printStickerAgain()}>
                <Printer className="ml-2 h-4 w-4" aria-hidden="true" />
                {stickerPrinting ? "جاري الطباعة…" : "طباعة الاستيكر"}
              </Button>
            )}
            <Button variant="ghost" onClick={onClose}>
              رجوع للقائمة
            </Button>
          </div>
        </div>
        <div className="grid grid-cols-1 gap-3 text-sm md:grid-cols-3">
          <div>العميل: <strong>{ticket.customer_name}</strong></div>
          <div>التليفون: <strong className="ltr-num">{ticket.customer_phone}</strong></div>
          <div>الجهاز: <strong>{ticket.device_model}</strong></div>
          <div className="md:col-span-3">العطل: <strong>{ticket.fault}</strong></div>
          {ticket.accessories && <div>الملحقات: <strong>{ticket.accessories}</strong></div>}
          <div>
            كود القفل:{" "}
            {ticket.lock_code ? (
              <>
                <strong className="ltr-num">{showLock ? ticket.lock_code : "••••"}</strong>{" "}
                <button type="button" className="text-brand underline" onClick={() => setShowLock(!showLock)}>
                  {showLock ? "إخفاء" : "إظهار"}
                </button>
              </>
            ) : (
              "—"
            )}
          </div>
          <div>الاستلام: <strong className="ltr-num">{formatDateTime(ticket.received_at)}</strong></div>
          {ticket.notes && <div className="md:col-span-3">ملاحظات: <strong>{ticket.notes}</strong></div>}
          {ticket.cancel_reason && (
            <div className="md:col-span-3 text-red-700">سبب الإلغاء: <strong>{ticket.cancel_reason}</strong></div>
          )}
        </div>
        {isOpen && (
          <div className="mt-5 flex flex-wrap gap-2 border-t pt-4">
            {ticket.status === "received" && (
              <Button disabled={busy} onClick={() => void act(() => post("/status", { status: "in_progress" }), "بدأت الصيانة")}>
                بدء الصيانة
              </Button>
            )}
            {ticket.status === "in_progress" && (
              <Button variant="success" disabled={busy || Boolean(pending)} onClick={() => void act(() => post("/status", { status: "ready" }), "الجهاز جاهز للتسليم")}>
                جاهز للتسليم
              </Button>
            )}
            {ticket.status === "ready" && (
              <Button variant="success" disabled={Boolean(pending)} onClick={() => setPanel(panel === "deliver" ? null : "deliver")}>
                تسليم للعميل
              </Button>
            )}
            <Button variant="ghost" onClick={() => setPanel(panel === "deposit" ? null : "deposit")}>
              عربون
            </Button>
            {!pending && (
              <Button variant="ghost" onClick={() => setPanel(panel === "price" ? null : "price")}>
                تعديل السعر (بموافقة العميل)
              </Button>
            )}
            <Button variant="ghost" onClick={() => setPanel(panel === "edit" ? null : "edit")}>
              تعديل البيانات
            </Button>
            <Button variant="ghost" className="text-red-700" onClick={() => setPanel(panel === "cancel" ? null : "cancel")}>
              إلغاء التذكرة
            </Button>
          </div>
        )}
        {message && (
          <div role="alert" className="mt-3 text-sm text-red-700">
            {message}
          </div>
        )}
        {pending && (
          <div className="mt-4 space-y-3 rounded-xl border border-amber-300 bg-amber-50 p-4">
            <div className="font-bold text-amber-900">بانتظار موافقة العميل على تعديل السعر</div>
            <div className="text-sm">
              من <strong>{pending.old_price !== null ? formatEGP(pending.old_price) : "غير محدد"}</strong> إلى{" "}
              <strong>{formatEGP(pending.new_price)}</strong> — السبب: {pending.reason}
            </div>
            <div className="flex flex-wrap items-end gap-3">
              <Field label="طريقة الموافقة">
                <Select value={decideChannel} onChange={(e) => setDecideChannel(e.target.value)}>
                  <option value="phone">اتصال تليفوني</option>
                  <option value="in_person">حضوري</option>
                  <option value="message">رسالة</option>
                </Select>
              </Field>
              <Field label="ملاحظة (اختياري)">
                <Input maxLength={300} value={decideNote} onChange={(e) => setDecideNote(e.target.value)} />
              </Field>
              <Button variant="success" disabled={busy} onClick={() => decidePrice("approve")}>
                العميل وافق
              </Button>
              <Button variant="ghost" className="text-red-700" disabled={busy} onClick={() => decidePrice("reject")}>
                العميل رفض
              </Button>
            </div>
            <div className="text-xs text-slate-600">لحد ما العميل يرد، مش هينفع تتحط «جاهز» ولا التسليم.</div>
          </div>
        )}
        {panel === "price" && !pending && (
          <div className="mt-4 space-y-3 rounded-xl border border-slate-200 bg-slate-50 p-4">
            <p className="text-sm text-slate-600">كلّم العميل الأول. الطلب بيتسجل ومحتاج رده قبل ما السعر يتغير.</p>
            <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
              <Field label="السعر الجديد (ج)">
                <Input inputMode="decimal" value={priceText} onChange={(e) => setPriceText(e.target.value)} />
              </Field>
              <Field label="سبب التعديل (مثلًا: قطعة إضافية، عطل جديد)">
                <Input maxLength={300} value={priceReason} onChange={(e) => setPriceReason(e.target.value)} />
              </Field>
            </div>
            <Button disabled={busy} onClick={requestPrice}>
              تسجيل الطلب
            </Button>
          </div>
        )}
        {panel === "edit" && (
          <div className="mt-4 rounded-xl border border-slate-200 bg-slate-50 p-4">
            <TicketForm initial={ticket} withFinal busy={busy} submitLabel="حفظ التعديلات" onSubmit={saveEdit} onCancel={() => setPanel(null)} />
          </div>
        )}
        {panel === "deposit" && (
          <div className="mt-4 flex flex-wrap items-end gap-3 rounded-xl border border-slate-200 bg-slate-50 p-4">
            <Field label="مبلغ العربون (ج)">
              <Input inputMode="decimal" value={depositText} onChange={(e) => setDepositText(e.target.value)} />
            </Field>
            <div className="w-full">{payPanel(depositAmount ?? 0)}</div>
            <Button variant="success" disabled={busy || !depositPay.valid} onClick={deposit}>
              تسجيل العربون
            </Button>
          </div>
        )}
        {panel === "deliver" && (
          <div className="mt-4 space-y-3 rounded-xl border border-emerald-200 bg-emerald-50/60 p-4">
            <div className="flex flex-wrap items-end gap-3">
              <Field label="السعر النهائي (ج)">
                <Input inputMode="decimal" value={finalText} onChange={(e) => setFinalText(e.target.value)} />
              </Field>
              <div className="pb-2 text-sm">
                العربون المحتجز: <strong>{formatEGP(held)}</strong>
                {due !== null && (
                  <>
                    {" "}— المتبقي على العميل:{" "}
                    <strong className={due < 0 ? "text-red-700" : ""}>{formatEGP(Math.max(due, 0))}</strong>
                  </>
                )}
              </div>
            </div>
            {due !== null && due < 0 && (
              <div className="text-sm text-red-700">العربون أكبر من السعر النهائي. عدّل السعر أو ألغِ التذكرة مع إرجاع.</div>
            )}
            {due !== null && due > 0 && payPanel(due)}
            <Button variant="success" disabled={busy || due === null || due < 0 || (due > 0 && !deliverPay.valid)} onClick={deliver}>
              تأكيد التسليم وقبض المتبقي
            </Button>
          </div>
        )}
        {panel === "cancel" && (
          <div className="mt-4 space-y-3 rounded-xl border border-red-200 bg-red-50/60 p-4">
            <p className="text-sm text-slate-600">الإلغاء يحتاج كلمة سر المالك. القطع التي لا تُحدَّد تفضل مستهلكة ومحسوبة على التذكرة.</p>
            <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
              <Field label="سبب الإلغاء">
                <Input maxLength={300} value={cancelReason} onChange={(e) => setCancelReason(e.target.value)} />
              </Field>
              <Field label={`مبلغ الإرجاع للعميل (ج) — المتاح ${formatEGP(held)}`}>
                <Input inputMode="decimal" value={refundText} onChange={(e) => setRefundText(e.target.value)} />
              </Field>
            </div>
            {activeParts.some((p) => p.product_id !== null) && (
              <div className="space-y-1 text-sm">
                <div className="font-semibold">قطع تُرجع للمخزون:</div>
                {activeParts
                  .filter((p) => p.product_id !== null)
                  .map((p) => (
                    <label key={p.id} className="flex items-center gap-2">
                      <input
                        type="checkbox"
                        className="size-5"
                        checked={returnIds.includes(p.id)}
                        disabled={p.non_returnable === 1}
                        onChange={(e) =>
                          setReturnIds(e.target.checked ? [...returnIds, p.id] : returnIds.filter((x) => x !== p.id))
                        }
                      />
                      {p.product_name ?? p.description} × {p.qty}{p.non_returnable === 1 ? " (غير قابلة للإرجاع)" : ""}
                    </label>
                  ))}
              </div>
            )}
            <div className="space-y-2 rounded-xl border border-slate-200 bg-white p-3 text-sm">
              <label className="flex items-center gap-2">
                <input type="checkbox" className="size-5" checked={customRefund} onChange={(e) => setCustomRefund(e.target.checked)} />
                اختيار وسيلة الإرجاع بنفسي (الافتراضي: يرجع بنفس وسيلة الدفع الأصلية)
              </label>
              {customRefund && refundAmount !== null && refundAmount > 0 && payPanel(refundAmount)}
            </div>
            <div className="rounded-xl border border-slate-200 bg-white p-3 text-sm">
              {fullView ? (
                <div className="flex flex-wrap items-center gap-3">
                  <span>
                    المبلغ المقترح للإرجاع: <strong>{formatEGP(suggestedRefund)}</strong> (العربون {formatEGP(held)} ناقص تكلفة القطع اللي هتفضل: {formatEGP(keptCost)})
                  </span>
                  <Button variant="ghost" className="h-9 px-3" onClick={() => setRefundText(egpText(suggestedRefund))}>
                    استخدم المبلغ المقترح
                  </Button>
                </div>
              ) : (
                <Button variant="ghost" className="h-9 px-3" onClick={() => void owner.request()}>
                  عرض المبلغ المقترح (صلاحية المالك)
                </Button>
              )}
            </div>
            <Button variant="ghost" className="text-red-700" disabled={busy} onClick={cancelTicket}>
              تأكيد الإلغاء
            </Button>
          </div>
        )}
      </Card>

      <Card>
        <h3 className="mb-3 text-lg font-bold">القطع المستخدمة</h3>
        {ticket.parts.length === 0 ? (
          <div className="py-4 text-center text-slate-500">لا توجد قطع على هذه التذكرة</div>
        ) : (
          <Table>
            <thead>
              <tr>
                <th className="p-3">القطعة</th>
                <th className="p-3">الكمية</th>
                <th className="p-3">سعر الوحدة</th>
                <th className="p-3">الإجمالي</th>
                {fullView && <th className="p-3">التكلفة</th>}
                <th />
              </tr>
            </thead>
            <tbody>
              {ticket.parts.map((p) => (
                <tr key={p.id} className={`border-t ${p.voided_at ? "text-slate-400 line-through" : ""}`}>
                  <td className="p-3">
                    {p.product_name ?? p.description ?? "—"}
                    {p.product_id === null && <span className="mx-2 text-xs text-slate-500">(خارجية)</span>}
                    {p.voided_at && <span className="mx-2 text-xs no-underline">(مُرجعة)</span>}
                    {!p.voided_at && p.non_returnable === 1 && p.product_id !== null && (
                      <span className="mx-2 text-xs text-amber-700">(غير قابلة للإرجاع)</span>
                    )}
                  </td>
                  <td className="p-3">{p.qty}</td>
                  <td className="p-3">{formatEGP(p.unit_price)}</td>
                  <td className="p-3">{formatEGP(p.unit_price * p.qty)}</td>
                  {fullView && <td className="p-3">{formatEGP(p.cost_total ?? 0)}</td>}
                  <td className="p-3">
                    {partsEditable && !p.voided_at && !(p.non_returnable === 1 && p.product_id !== null) && (
                      <Button
                        variant="ghost"
                        className="h-9 px-3"
                        disabled={busy}
                        onClick={() =>
                          void act(
                            () => owner.run(() => post(`/parts/${p.id}/void`)),
                            p.product_id !== null ? "رجعت القطعة للمخزون" : "تم حذف القطعة",
                          )
                        }
                      >
                        {p.product_id !== null ? "إرجاع للمخزون" : "حذف"}
                      </Button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </Table>
        )}
        {partsEditable && <AddPart ticketId={ticket.id} fullView={owner.active} onAdded={onChange} />}
      </Card>

      <Card>
        <h3 className="mb-3 text-lg font-bold">الحساب</h3>
        <div className="grid grid-cols-2 gap-3 text-sm md:grid-cols-4">
          <div>سعر القطع للعميل: <strong>{formatEGP(ticket.parts_price)}</strong></div>
          <div>التقدير: <strong>{ticket.estimated_price !== null ? formatEGP(ticket.estimated_price) : "—"}</strong></div>
          <div>السعر النهائي: <strong>{ticket.final_price !== null ? formatEGP(ticket.final_price) : "—"}</strong></div>
          <div>العربون المحتجز: <strong>{formatEGP(held)}</strong></div>
          {fullView && (
            <>
              <div>تكلفة القطع: <strong>{formatEGP(ticket.parts_cost ?? 0)}</strong></div>
              <div>
                الربح:{" "}
                <strong>{ticket.profit === null || ticket.profit === undefined ? "— (بعد تحديد السعر النهائي)" : formatEGP(ticket.profit)}</strong>
              </div>
            </>
          )}
        </div>
        {ticket.price_requests.length > 0 && (
          <div className="mt-4">
            <div className="mb-2 text-sm font-semibold">سجل تعديل السعر</div>
            <Table>
              <thead>
                <tr>
                  <th className="p-3">من</th>
                  <th className="p-3">إلى</th>
                  <th className="p-3">السبب</th>
                  <th className="p-3">الحالة</th>
                  <th className="p-3">الطريقة</th>
                  <th className="p-3">التاريخ</th>
                </tr>
              </thead>
              <tbody>
                {ticket.price_requests.map((r) => (
                  <tr className="border-t" key={r.id}>
                    <td className="p-3">{r.old_price !== null ? formatEGP(r.old_price) : "—"}</td>
                    <td className="p-3">{formatEGP(r.new_price)}</td>
                    <td className="p-3">{r.reason}</td>
                    <td className="p-3">{r.status === "approved" ? "وافق" : r.status === "rejected" ? "رفض" : "بانتظار الرد"}</td>
                    <td className="p-3">{r.decision_channel === "phone" ? "اتصال" : r.decision_channel === "in_person" ? "حضوري" : r.decision_channel === "message" ? "رسالة" : "—"}</td>
                    <td className="p-3 ltr-num">{formatDateTime(r.requested_at)}</td>
                  </tr>
                ))}
              </tbody>
            </Table>
          </div>
        )}
        {ticket.payments.length > 0 && (
          <div className="mt-4">
            <Table>
              <thead>
                <tr>
                  <th className="p-3">النوع</th>
                  <th className="p-3">المبلغ</th>
                  <th className="p-3">التاريخ</th>
                </tr>
              </thead>
              <tbody>
                {ticket.payments.map((pay) => (
                  <tr className="border-t" key={pay.id}>
                    <td className="p-3">{pay.type === "deposit" ? "عربون" : pay.type === "final" ? "سداد نهائي" : "إرجاع عربون"}</td>
                    <td className="p-3">{pay.type === "refund" ? "−" : ""}{formatEGP(pay.amount)}</td>
                    <td className="p-3 ltr-num">{formatDateTime(pay.paid_at)}</td>
                  </tr>
                ))}
              </tbody>
            </Table>
          </div>
        )}
      </Card>

    </div>
  );
}

// ───────────────────────── add a part ─────────────────────────
function AddPart({
  ticketId,
  fullView,
  onAdded,
}: {
  ticketId: number;
  fullView: boolean;
  onAdded: (next: Detail) => void;
}) {
  const toast = useToast();
  const [mode, setMode] = useState<"stock" | "external">("stock");
  const [search, setSearch] = useState("");
  const [results, setResults] = useState<ProductRow[]>([]);
  const [picked, setPicked] = useState<ProductRow | null>(null);
  const [qty, setQty] = useState("1");
  const [description, setDescription] = useState("");
  const [priceText, setPriceText] = useState("");
  const [costText, setCostText] = useState("");
  const [nonReturnable, setNonReturnable] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");

  useEffect(() => {
    if (mode !== "stock" || !search.trim() || picked) {
      setResults([]);
      return;
    }
    let cancelled = false;
    const timer = window.setTimeout(() => {
      const q = new URLSearchParams({ page: "1", page_size: "8", search: search.trim() });
      api<Paged<ProductRow>>(`/products?${q}`)
        .then((r) => {
          if (!cancelled) setResults(r.items);
        })
        .catch(() => {
          if (!cancelled) setResults([]);
        });
    }, 250);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [mode, search, picked]);

  async function submit() {
    const n = Number(qty);
    if (!Number.isInteger(n) || n < 1) {
      setMessage("الكمية غير صحيحة");
      return;
    }
    const body: Record<string, unknown> = { qty: n };
    if (mode === "stock") {
      if (!picked) {
        setMessage("اختر القطعة من المخزون");
        return;
      }
      body.product_id = picked.id;
      if (nonReturnable) body.non_returnable = true;
    } else {
      if (!description.trim()) {
        setMessage("اكتب وصف القطعة");
        return;
      }
      const price = priceText.trim() ? parseEGP(priceText) : 0;
      if (price === null) {
        setMessage("سعر القطعة غير صحيح");
        return;
      }
      body.description = description.trim();
      body.unit_price = price;
      if (fullView && costText.trim()) {
        const cost = parseEGP(costText);
        if (cost === null) {
          setMessage("تكلفة القطعة غير صحيحة");
          return;
        }
        body.unit_cost = cost;
      }
    }
    setBusy(true);
    setMessage("");
    try {
      const next = await api<Detail>(`/repairs/${ticketId}/parts`, { method: "POST", body });
      onAdded(next);
      setPicked(null);
      setSearch("");
      setQty("1");
      setDescription("");
      setPriceText("");
      setCostText("");
      setNonReturnable(false);
      toast.toast({
        kind: "success",
        title: "تمت إضافة القطعة",
        message: mode === "stock" ? "اتخصمت من المخزون" : "قطعة خارجية",
      });
    } catch (e) {
      setMessage(errorText(e, "تعذر إضافة القطعة"));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="mt-5 space-y-3 rounded-xl border border-slate-200 bg-slate-50 p-4">
      <div className="flex gap-2">
        {([["stock", "من المخزون"], ["external", "قطعة خارجية"]] as const).map(([key, label]) => (
          <button
            key={key}
            type="button"
            onClick={() => {
              setMode(key);
              setMessage("");
            }}
            className={`rounded-full border px-4 py-1.5 text-sm font-semibold ${
              mode === key ? "border-brand bg-brand text-white" : "border-line bg-white text-slate-600"
            }`}
          >
            {label}
          </button>
        ))}
      </div>
      <div className="grid grid-cols-1 gap-3 md:grid-cols-4">
        {mode === "stock" ? (
          <div className="md:col-span-2">
            <Field label="ابحث عن القطعة بالاسم أو الكود">
              <Input
                value={picked ? picked.name : search}
                onChange={(e) => {
                  setPicked(null);
                  setSearch(e.target.value);
                }}
              />
            </Field>
            {results.length > 0 && (
              <div className="mt-1 max-h-48 overflow-y-auto rounded-xl border border-slate-200 bg-white">
                {results.map((r) => (
                  <button
                    key={r.id}
                    type="button"
                    className="flex w-full items-center justify-between px-3 py-2 text-start text-sm hover:bg-slate-50"
                    onClick={() => {
                      setPicked(r);
                      setResults([]);
                    }}
                  >
                    <span>{r.name}</span>
                    <span className="text-slate-500">
                      {formatEGP(r.sale_price)}
                      {r.qty !== undefined ? ` — المتاح ${r.qty}` : ""}
                    </span>
                  </button>
                ))}
              </div>
            )}
          </div>
        ) : (
          <>
            <Field label="وصف القطعة">
              <Input maxLength={200} value={description} onChange={(e) => setDescription(e.target.value)} />
            </Field>
            <Field label="السعر للعميل (ج)">
              <Input inputMode="decimal" value={priceText} onChange={(e) => setPriceText(e.target.value)} />
            </Field>
            {fullView && (
              <Field label="التكلفة (ج) — للمالك فقط">
                <Input inputMode="decimal" value={costText} onChange={(e) => setCostText(e.target.value)} />
              </Field>
            )}
          </>
        )}
        <Field label="الكمية">
          <Input type="number" min={1} value={qty} onChange={(e) => setQty(e.target.value)} />
        </Field>
      </div>
      {mode === "stock" && (
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" className="size-5" checked={nonReturnable} onChange={(e) => setNonReturnable(e.target.checked)} />
          غير قابلة للإرجاع للمخزون (القطعة اتفتحت أو اتطلبت مخصوص)
        </label>
      )}
      {picked && (
        <div className="text-sm text-slate-600">
          سعر القطعة للعميل: <strong>{formatEGP(picked.sale_price)}</strong> للوحدة
        </div>
      )}
      {message && (
        <div role="alert" className="text-sm text-red-700">
          {message}
        </div>
      )}
      <Button disabled={busy} onClick={() => void submit()}>
        {busy ? "جاري الإضافة…" : "إضافة القطعة"}
      </Button>
    </div>
  );
}
