import { useEffect, useState } from "react";
import {
  AlertTriangle,
  ArrowRight,
  Ban,
  Banknote,
  ClipboardList,
  MessageCircle,
  PencilLine,
  Receipt,
  Smartphone,
  Truck,
  Wrench,
} from "lucide-react";
import { api } from "../../lib/api";
import { ActionMenu, IconButton, type ActionMenuItem } from "../../components/ui";
import {
  Button,
  Card,
  Field,
  Input,
  Modal,
  Money,
  Select,
  Table,
  formatAmount,
} from "../../components/ui";
import { useToast } from "../../components/Toast";
import { LockCodeView } from "../../components/lock/LockCodeView";
import { PhoneNumber } from "../../components/PhoneNumber";
import { PaymentPanel, evaluatePayments, newPayRow, usePaymentMethods, type PayRow } from "../../components/PaymentPanel";
import { usePermissions } from "../../lib/usePermissions";
import { formatDateTime } from "../accounts/shared";
import { AccountCard } from "./AccountCard";
import { AddPart } from "./AddPart";
import { StatusBadge, TicketProgress } from "./components";
import { DepositForm } from "./DepositForm";
import { DeliverForm } from "./DeliverForm";
import { PriceDialog } from "./PriceDialog";
import { TicketForm, type FormValues } from "./IntakeForm";
import { buildRepairEditBody, repairEditCatalogPatch } from "./repairEditCatalog";
import { priceRequestDecisionPath } from "./PriceRequestForm";
import {
  agreedPrice,
  errorText,
  egpText,
  parseEGP,
  paymentMethodLabel,
  receivedAgoLabel,
  type Detail,
  type Panel,
  type Payment,
} from "./shared";

const PAYMENT_TYPE: Record<Payment["type"], { label: string; className: string }> = {
  deposit: { label: "عربون", className: "bg-sky-50 text-sky-800 ring-sky-200" },
  final: { label: "سداد نهائي", className: "bg-emerald-50 text-emerald-700 ring-emerald-200" },
  refund: { label: "إرجاع", className: "bg-slate-100 text-slate-600 ring-slate-200" },
};

/** The full ticket screen: fault banner, progress header, one primary action, then two columns. */
export function TicketDetail({
  ticket,
  initialPanel = null,
  onChange,
  onClose,
}: {
  ticket: Detail;
  initialPanel?: Panel;
  onChange: (next: Detail) => void;
  onClose: () => void;
}) {
  const toast = useToast();
  const { can, isOwner } = usePermissions();
  const [panel, setPanel] = useState<Panel>(initialPanel);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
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
  const [decideChannel, setDecideChannel] = useState("phone");
  const [decideNote, setDecideNote] = useState("");

  const mayPrint = can("action.print.repair");
  const mayStatus = can("action.repair.status");
  const mayDeliver = can("action.repair.deliver");
  const mayCollect = can("action.repair.collectPayment");
  const mayDecidePrice = can("action.repair.decidePrice");
  const mayRequestPrice = can("action.repair.requestPrice");
  const mayEdit = can("action.repair.intake") || can("action.repair.work");
  const mayCancel = can("action.repair.cancel");

  const mayAddPart = can("action.repair.addPart");
  const mayVoidPart = can("action.repair.voidPart");
  const canSeeMoney =
    isOwner || mayCollect || mayDeliver || mayDecidePrice || can("action.repair.cancel");
  const isOpen =
    ticket.status === "received" ||
    ticket.status === "in_progress" ||
    ticket.status === "ready";
  const partsEditable =
    ticket.status === "received" || ticket.status === "in_progress";
  const fullView = typeof ticket.parts_cost === "number";
  const activeParts = ticket.parts.filter((p) => !p.voided_at);
  const held = ticket.deposits_paid - ticket.refunded;
  const agreed = agreedPrice(ticket);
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

  function decidePrice(decision: "approve" | "reject") {
    if (!pending) return;
    void act(
      () =>
        api<Detail>(priceRequestDecisionPath(ticket.id, pending.id), {
          method: "POST",
          body: { decision, channel: decideChannel, note: decideNote.trim() || undefined },
        }),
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

  function saveEdit(values: FormValues, variant: "intake" | "edit" = "intake") {
    const patch = repairEditCatalogPatch({
      originalDeviceModel: ticket.device_model,
      currentDeviceModel: values.device_model,
      catalogModelId: values.catalog_model_id ?? null,
    });
    void act(
      () =>
        post(
          "/update",
          buildRepairEditBody(
            {
              customer_name: values.customer_name,
              customer_phone: values.customer_phone,
              device_model: values.device_model,
              fault: values.fault,
              accessories: values.accessories || null,
              lock_type: values.lock_type,
              lock_code: values.lock_type === "none" ? null : values.lock_code || null,
              notes: values.notes || null,
              ...(variant === "intake" && canSeeMoney
                ? { estimated_price: values.estimated, final_price: values.final }
                : {}),
            },
            patch,
          ),
        ),
      "تم حفظ التعديلات",
    );
  }

  const refundAmount = refundText.trim() ? parseEGP(refundText) : 0;
  const refundPay = evaluatePayments(payRows, refundAmount ?? 0);
  const payPanel = (total: number) =>
    payLoading ? (
      <div className="text-sm text-slate-500">جاري تحميل وسائل الدفع…</div>
    ) : payError || !payMethods.length ? (
      <div className="rounded-xl bg-red-50 p-3 text-sm text-red-700">{payError || "لا توجد وسيلة دفع متاحة"}</div>
    ) : (
      <PaymentPanel total={total} methods={payMethods} rows={payRows} setRows={setPayRows} context="repairs" />
    );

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
        post("/cancel", {
          reason: cancelReason.trim(),
          refund_amount: refund,
          refund_payments: customRefund && refund > 0 ? refundPay.splits : undefined,
          return_part_ids: returnIds,
        }),
      "تم إلغاء التذكرة",
    );
  }

  const primary: {
    label: string;
    icon: typeof Wrench;
    variant: "primary" | "success";
    disabled?: boolean;
    run: () => void;
  } | null =
    ticket.status === "received" && mayStatus
      ? {
          label: "بدء الصيانة",
          icon: Wrench,
          variant: "primary",
          disabled: busy,
          run: () => void act(() => post("/status", { status: "in_progress" }), "بدأت الصيانة"),
        }
      : ticket.status === "in_progress" && mayStatus
        ? {
            label: "جاهز للتسليم",
            icon: Smartphone,
            variant: "success",
            disabled: busy || Boolean(pending),
            run: () => void act(() => post("/status", { status: "ready" }), "الجهاز جاهز للتسليم"),
          }
        : ticket.status === "ready" && mayDeliver
          ? {
              label: "تسليم للعميل",
              icon: Truck,
              variant: "success",
              disabled: Boolean(pending),
              run: () => setPanel(panel === "deliver" ? null : "deliver"),
            }
          : null;

  const hasPaymentMethod = ticket.payments.some((payment) => paymentMethodLabel(payment));
  const paymentsTotal = ticket.payments.reduce(
    (sum, payment) => sum + (payment.type === "refund" ? -payment.amount : payment.amount),
    0,
  );

  const dropdownItems: ActionMenuItem[] = [];
  if (mayPrint) {
    dropdownItems.push(
      { label: "طباعة الإيصال", onSelect: () => void printReceipt() },
      { label: "طباعة الاستيكر", onSelect: () => void printStickerAgain() },
    );
  }
  if (mayEdit && !isOpen)
    dropdownItems.push({ label: "تعديل البيانات", onSelect: () => setPanel("edit") });
  if (mayCancel && isOpen)
    dropdownItems.push({ label: "إلغاء التذكرة", danger: true, onSelect: () => setPanel("cancel") });

  const showActionRow =
    isOpen && (mayCollect || mayEdit || (!pending && (mayDecidePrice || mayRequestPrice)));

  return (
    <div className="space-y-6">
      <div className="sticky -top-8 z-20 -mx-8 -mt-8 border-b border-slate-200 bg-surface px-8 pb-4 pt-8">
        <div className="flex items-start justify-between gap-4">
          <div className="min-w-0">
            <div className="flex items-center gap-3">
              <div className="grid h-12 w-12 shrink-0 place-items-center rounded-xl border border-slate-200 bg-white">
                <Wrench className="h-6 w-6 text-slate-400" aria-hidden="true" />
              </div>
              <h1 className="truncate text-2xl font-bold text-slate-900">
                تذكرة صيانة #{ticket.number}
              </h1>
            </div>
            <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-slate-500">
              <span>{ticket.device_model}</span>
              <span>·</span>
              <span>{ticket.customer_name}</span>
              <span>·</span>
              <span>{receivedAgoLabel(ticket.received_at)}</span>
              <span>·</span>
              <bdi dir="ltr">{formatDateTime(ticket.received_at)}</bdi>
              <StatusBadge status={ticket.status} />
            </div>
          </div>
          <div className="flex shrink-0 items-center gap-2">
            {primary && (
              <Button variant={primary.variant} disabled={primary.disabled} onClick={primary.run}>
                <primary.icon className="ml-2 h-4 w-4" aria-hidden="true" />
                {primary.label}
              </Button>
            )}
            {dropdownItems.length > 0 && (
              <ActionMenu label="خيارات التذكرة" items={dropdownItems} />
            )}
            <IconButton type="button" icon={ArrowRight} label="رجوع للقائمة" onClick={onClose} />
          </div>
        </div>
      </div>

      <TicketProgress status={ticket.status} />

      <div className="flex items-start gap-3 rounded-2xl border border-amber-200 bg-amber-50 p-4 text-amber-900">
        <AlertTriangle className="mt-0.5 h-6 w-6 shrink-0" aria-hidden="true" />
        <div>
          <div className="text-sm font-semibold">العطل</div>
          <div className="text-lg font-bold leading-relaxed">{ticket.fault}</div>
        </div>
      </div>

      {(showActionRow || message) && (
        <Card className="space-y-4">
          {showActionRow && (
            <div className="flex flex-wrap items-center gap-2">
              {mayCollect && (
                <Button variant="ghost" onClick={() => setPanel(panel === "deposit" ? null : "deposit")}>
                  <Banknote className="ml-2 h-4 w-4" aria-hidden="true" />
                  عربون
                </Button>
              )}
              {!pending && (mayDecidePrice || mayRequestPrice) && (
                <Button variant="ghost" onClick={() => setPanel(panel === "price" ? null : "price")}>
                  <PencilLine className="ml-2 h-4 w-4" aria-hidden="true" />
                  {agreed === null ? "تحديد السعر" : "تعديل السعر"}
                </Button>
              )}
              {mayEdit && (
                <Button variant="ghost" onClick={() => setPanel(panel === "edit" ? null : "edit")}>
                  <ClipboardList className="ml-2 h-4 w-4" aria-hidden="true" />
                  تعديل البيانات
                </Button>
              )}
            </div>
          )}
          {message && (
            <div role="alert" className="rounded-xl border border-red-200 bg-red-50 p-3 text-sm font-semibold text-red-700">
              {message}
            </div>
          )}
        </Card>
      )}

      {pending && (
        <div className="space-y-3 rounded-2xl border border-amber-300 bg-amber-50 p-4">
          <div className="flex items-center gap-2 font-bold text-amber-900">
            <MessageCircle className="h-5 w-5" aria-hidden="true" />
            بانتظار موافقة العميل على تعديل السعر
          </div>
          {canSeeMoney && (
            <div className="text-sm">
              من <strong>{pending.old_price !== null ? <Money value={pending.old_price} /> : "غير محدد"}</strong> إلى{" "}
              <strong>{<Money value={pending.new_price} />}</strong>
            </div>
          )}
          <div className="text-sm">السبب: {pending.reason}</div>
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
            {mayDecidePrice && (
              <>
                <Button variant="success" disabled={busy} onClick={() => decidePrice("approve")}>
                  العميل وافق
                </Button>
                <Button variant="danger" disabled={busy} onClick={() => decidePrice("reject")}>
                  العميل رفض
                </Button>
              </>
            )}
          </div>
          <div className="text-xs text-slate-600">لحد ما العميل يرد، مش هينفع تتحط «جاهز» ولا التسليم.</div>
        </div>
      )}

      {panel === "price" && !pending && (mayDecidePrice || mayRequestPrice) && (
        <PriceDialog
          ticket={ticket}
          busy={busy}
          mayDecide={mayDecidePrice}
          onClose={() => setPanel(null)}
          onChanged={(next) => {
            onChange(next);
            setPanel(null);
            toast.toast({
              kind: "success",
              title: agreed === null ? "تم تسجيل تحديد السعر" : "تم تعديل السعر",
              message: `تذكرة صيانة رقم ${ticket.number}`,
            });
          }}
        />
      )}

      {panel === "edit" && mayEdit && (
        <Modal open title="تعديل بيانات التذكرة" size="lg" mode="form" onClose={() => setPanel(null)}>
          <TicketForm
            initial={ticket}
            variant="edit"
            withEstimate={false}
            withFinal={false}
            busy={busy}
            submitLabel="حفظ التعديلات"
            onSubmit={(values) => saveEdit(values, "edit")}
            onCancel={() => setPanel(null)}
          />
        </Modal>
      )}

      {panel === "cancel" && mayCancel && (
        <Card className="border-red-200">
          <h3 className="mb-3 flex items-center gap-2 text-lg font-bold text-red-700">
            <Ban className="h-5 w-5" aria-hidden="true" />
            إلغاء التذكرة
          </h3>
          <div className="space-y-3">
            <p className="text-sm text-slate-600">القطع التي لا تُحدَّد تفضل مستهلكة ومحسوبة على التذكرة.</p>
            <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
              <Field label="سبب الإلغاء">
                <Input maxLength={300} value={cancelReason} onChange={(e) => setCancelReason(e.target.value)} />
              </Field>
              <Field label={`مبلغ الإرجاع للعميل (ج) — المتاح ${formatAmount(held)}`}>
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
                      {p.product_name ?? p.description} × {p.qty}
                      {p.non_returnable === 1 ? " (غير قابلة للإرجاع)" : ""}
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
            {fullView && canSeeMoney && (
              <div className="rounded-xl border border-slate-200 bg-white p-3 text-sm">
                <div className="flex flex-wrap items-center gap-3">
                  <span>
                    المبلغ المقترح للإرجاع: <strong>{<Money value={suggestedRefund} />}</strong> (العربون{" "}
                    {<Money value={held} />} ناقص تكلفة القطع اللي هتفضل: {<Money value={keptCost} />})
                  </span>
                  <Button variant="ghost" className="h-9 px-3" onClick={() => setRefundText(egpText(suggestedRefund))}>
                    استخدم المبلغ المقترح
                  </Button>
                </div>
              </div>
            )}
            <Button variant="danger" disabled={busy} onClick={cancelTicket}>
              تأكيد الإلغاء
            </Button>
          </div>
        </Card>
      )}

      <div className="grid grid-cols-1 gap-5 xl:grid-cols-[minmax(0,1fr)_360px]">
        <div className="space-y-5">
          <Card>
            <h3 className="mb-4 flex items-center gap-2 text-lg font-bold text-slate-900">
              <Smartphone className="h-5 w-5 text-slate-400" aria-hidden="true" />
              بيانات الجهاز والعميل
            </h3>
            <div className="grid grid-cols-1 gap-3 text-sm md:grid-cols-2">
              <div>العميل: <strong>{ticket.customer_name}</strong></div>
              <div className="flex flex-wrap items-center gap-1">
                <span>التليفون:</span>
                <PhoneNumber value={ticket.customer_phone} />
              </div>
              <div>الجهاز: <strong>{ticket.device_model}</strong></div>
              <div>الاستلام: <strong className="ltr-num">{formatDateTime(ticket.received_at)}</strong></div>
              {ticket.accessories && <div className="md:col-span-2">الملحقات: <strong>{ticket.accessories}</strong></div>}
              <div className="md:col-span-2 rounded-xl bg-slate-50 p-3">
                كود القفل: <LockCodeView lockType={ticket.lock_type} lockCode={ticket.lock_code} />
              </div>
              {ticket.notes && <div className="md:col-span-2">ملاحظات: <strong>{ticket.notes}</strong></div>}
              {ticket.cancel_reason && (
                <div className="md:col-span-2 text-red-700">سبب الإلغاء: <strong>{ticket.cancel_reason}</strong></div>
              )}
            </div>
          </Card>

          {(mayAddPart || mayVoidPart) && (
            <Card>
              <h3 className="mb-3 flex items-center gap-2 text-lg font-bold text-slate-900">
                <Wrench className="h-5 w-5 text-slate-400" aria-hidden="true" />
                القطع المستخدمة
              </h3>
              {ticket.parts.length === 0 ? (
                <div className="py-4 text-center text-slate-500">لا توجد قطع على هذه التذكرة</div>
              ) : (
                <Table>
                  <thead>
                    <tr>
                      <th className="p-3">القطعة</th>
                      <th className="p-3">الكمية</th>
                      {canSeeMoney && <th className="p-3">سعر الوحدة</th>}
                      {canSeeMoney && <th className="p-3">الإجمالي</th>}
                      {fullView && <th className="p-3">التكلفة</th>}
                      <th />
                    </tr>
                  </thead>
                  <tbody>
                    {ticket.parts.map((p) => (
                      <tr key={p.id} className={`border-t ${p.voided_at ? "text-slate-400 line-through" : ""}`}>
                        <td className="p-3">
                          {p.product_name ?? p.description ?? "—"}
                          {p.source === "customer" && <span className="mx-2 text-xs text-slate-500">(من العميل)</span>}
                          {p.source === "external" && <span className="mx-2 text-xs text-slate-500">(من الخارج)</span>}
                          {p.voided_at && <span className="mx-2 text-xs no-underline">(مُرجعة)</span>}
                          {!p.voided_at && p.non_returnable === 1 && p.product_id !== null && (
                            <span className="mx-2 text-xs text-amber-700">(غير قابلة للإرجاع)</span>
                          )}
                        </td>
                        <td className="p-3">{p.qty}</td>
                        {canSeeMoney && <td className="p-3">{<Money value={p.unit_price} />}</td>}
                        {canSeeMoney && <td className="p-3">{<Money value={p.unit_price * p.qty} />}</td>}
                        {fullView && <td className="p-3">{<Money value={p.cost_total ?? 0} />}</td>}
                        <td className="p-3">
                          {partsEditable && mayVoidPart && !p.voided_at && !(p.non_returnable === 1 && p.product_id !== null) && (
                            <Button
                              variant="ghost"
                              className="h-9 px-3"
                              disabled={busy}
                              onClick={() =>
                                void act(
                                  () => post(`/parts/${p.id}/void`),
                                  p.source === "stock" ? "رجعت القطعة للمخزون" : "تم حذف القطعة",
                                )
                              }
                            >
                              {p.source === "stock" ? "إرجاع للمخزون" : "حذف"}
                            </Button>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </Table>
              )}
              {partsEditable && mayAddPart && <AddPart ticketId={ticket.id} fullView={fullView} onAdded={onChange} />}
            </Card>
          )}

          {canSeeMoney && (
            <Card>
              <h3 className="mb-3 flex items-center gap-2 text-lg font-bold text-slate-900">
                <Receipt className="h-5 w-5 text-slate-400" aria-hidden="true" />
                سجل الدفعات
              </h3>
              {ticket.payments.length === 0 ? (
                <div className="py-4 text-center text-slate-500">لا توجد دفعات على هذه التذكرة</div>
              ) : (
                <Table>
                  <thead>
                    <tr>
                      <th className="p-3">النوع</th>
                      <th className="p-3">المبلغ</th>
                      {hasPaymentMethod && <th className="p-3">وسيلة الدفع</th>}
                      <th className="p-3">التاريخ</th>
                    </tr>
                  </thead>
                  <tbody>
                    {ticket.payments.map((pay) => {
                      const kind = PAYMENT_TYPE[pay.type];
                      return (
                        <tr className="border-t" key={pay.id}>
                          <td className="p-3">
                            <span className={`inline-block rounded-full px-2.5 py-0.5 text-xs font-semibold ring-1 ${kind.className}`}>
                              {kind.label}
                            </span>
                          </td>
                          <td className={`p-3 font-semibold ${pay.type === "refund" ? "text-red-700" : "text-emerald-700"}`}>
                            {pay.type === "refund" ? "−" : ""}
                            {<Money value={pay.amount} tone="inherit" />}
                          </td>
                          {hasPaymentMethod && <td className="p-3">{paymentMethodLabel(pay) ?? "—"}</td>}
                          <td className="p-3 ltr-num">{formatDateTime(pay.paid_at)}</td>
                        </tr>
                      );
                    })}
                  </tbody>
                  <tfoot>
                    <tr className="border-t bg-slate-50 font-bold">
                      <td className="p-3" colSpan={hasPaymentMethod ? 2 : 1}>
                        الإجمالي
                      </td>
                      <td className="p-3" colSpan={hasPaymentMethod ? 2 : 1}>
                        <Money value={paymentsTotal} tone="inherit" />
                      </td>
                    </tr>
                  </tfoot>
                </Table>
              )}
            </Card>
          )}
        </div>

        <aside className="space-y-5">
          {canSeeMoney && (
            <AccountCard ticket={ticket} held={held} fullView={fullView} canSeeMoney={canSeeMoney} />
          )}
        </aside>
      </div>

      <Modal
        open={panel === "deposit" && mayCollect}
        title="العربون"
        subtitle={`تذكرة صيانة #${ticket.number}`}
        size="md"
        mode="form"
        onClose={() => setPanel(null)}
      >
        <DepositForm
          ticketId={ticket.id}
          busy={busy}
          agreedPrice={agreed}
          paid={ticket.deposits_paid + ticket.final_paid - ticket.refunded}
          onDone={() => {
            void act(() => api<Detail>(`/repairs/${ticket.id}`), "تم تسجيل العربون");
          }}
        />
      </Modal>

      <Modal
        open={panel === "deliver" && mayDeliver && ticket.status === "ready"}
        title="تسليم العميل"
        subtitle={`تذكرة صيانة #${ticket.number}`}
        size="md"
        mode="form"
        onClose={() => setPanel(null)}
      >
        <DeliverForm
          ticketId={ticket.id}
          held={held}
          agreedPrice={agreed}
          busy={busy}
          onDone={() => {
            // The device is already delivered on the server: refresh, then print the receipt.
            void (async () => {
              await act(() => api<Detail>(`/repairs/${ticket.id}`), "تم تسليم الجهاز");
              if (mayPrint) void printReceipt();
            })();
          }}
        />
      </Modal>
    </div>
  );
}
