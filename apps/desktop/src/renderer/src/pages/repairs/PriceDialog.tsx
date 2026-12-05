import { useRef, useState } from "react";
import { CheckCircle2, MessageCircle } from "lucide-react";
import { egpToPiasters } from "@cashier/shared";
import { api } from "../../lib/api";
import { Button, Input, Modal, Select, formatAmount, formatAmountNumber } from "../../components/ui";
import { ErrorSummary } from "../../components/forms/ErrorSummary";
import { FormField } from "../../components/forms/FormField";
import {
  useFormValidation,
  type FieldSpec,
  type FormError,
} from "../../components/forms/useFormValidation";
import { priceRequestDecisionPath } from "./PriceRequestForm";
import { agreedPrice, errorText, type Detail } from "./shared";

const QUICK_REASONS = ["قطعة إضافية", "عطل جديد", "خصم للعميل", "تصحيح خطأ"] as const;

/**
 * Price-change dialog: current agreed price, held deposit, minimum allowed price, the new
 * price with its live diff, quick reasons, local validation, then either «approve now»
 * (create the request and decide approve in sequence) or «request only» (register pending).
 */
export function PriceDialog({
  ticket,
  busy,
  mayDecide,
  onClose,
  onChanged,
}: {
  ticket: Detail;
  busy: boolean;
  /** Owner/manager: may approve immediately or register the customer's response. */
  mayDecide: boolean;
  onClose: () => void;
  onChanged?: (next: Detail) => void;
}) {
  const form = useFormValidation();
  const SPECS: FieldSpec[] = [
    { id: "new_price", label: "السعر الجديد (ج)", path: "new_price" },
    { id: "reason", label: "سبب التعديل", path: "reason" },
  ];
  const [text, setText] = useState(
    ticket.final_price ? String(ticket.final_price / 100) : ticket.estimated_price ? String(ticket.estimated_price / 100) : "",
  );
  const [reason, setReason] = useState("");
  const [channel, setChannel] = useState("phone");
  const [note, setNote] = useState("");
  const [serverError, setServerError] = useState("");
  const [saving, setSaving] = useState(false);
  const savingRef = useRef(false);
  const [createdRequestId, setCreatedRequestId] = useState<number | null>(null);

  const agreed = agreedPrice(ticket);
  const held = ticket.deposits_paid - ticket.refunded;
  const newPrice = egpToPiasters(text);
  const diff = newPrice === null ? null : agreed === null ? null : newPrice - agreed;
  const unchanged = agreed !== null && newPrice === agreed;

  /** Validates (local + unchanged/below-paid guards) and runs the chosen price action. */
  function validateAndRun(run: (price: number) => void) {
    if (savingRef.current || saving || busy || unchanged) return;
    const local: FormError[] = [];
    if (newPrice === null || newPrice <= 0) {
      local.push({ fieldId: "new_price", label: "السعر الجديد (ج)", message: "اكتب سعرًا جديدًا صحيحًا" });
    } else if (agreed !== null && newPrice < held) {
      local.push({ fieldId: "new_price", label: "السعر الجديد (ج)", message: "السعر أقل من العربون المحتجز" });
    }
    if (!reason.trim()) {
      local.push({ fieldId: "reason", label: "سبب التعديل", message: "اكتب سبب تعديل السعر" });
    }
    const errs = form.validate(SPECS, null, { new_price: newPrice, reason }, local);
    if (errs.length) {
      form.focusFirst();
      savingRef.current = false;
      return;
    }
    run(newPrice!);
  }

  /** Creates the pending request (only once) and decides on it — approve or reject. */
  async function decideOn(requestId: number, decision: "approve" | "reject") {
    setSaving(true);
    setServerError("");
    try {
      const decided = await api<Detail>(priceRequestDecisionPath(ticket.id, requestId), {
        method: "POST",
        body: { decision, channel, note: note.trim() || undefined },
      });
      onChanged?.(decided);
    } catch (e) {
      setServerError(
        errorText(e, decision === "approve" ? "تعذر تطبيق الموافقة على تعديل السعر" : "تعذر تسجيل الرفض"),
      );
    } finally {
      setSaving(false);
    }
  }

  async function create(price: number): Promise<{ detail: Detail; requestId: number }> {
    const created = await api<Detail>(`/repairs/${ticket.id}/price-requests`, {
      method: "POST",
      body: { new_price: price, reason: reason.trim() },
    });
    const pending = created.price_requests?.find((r) => r.status === "pending");
    const requestId = pending?.id;
    if (requestId === undefined) throw new Error("PRICE_REQUEST_NOT_FOUND");
    setCreatedRequestId(requestId);
    return { detail: created, requestId };
  }

  /** «العميل وافق الآن»: create (if needed) then decide approve — never re-create after a failed decision. */
  async function apply(price: number) {
    setSaving(true);
    setServerError("");
    try {
      let requestId = createdRequestId;
      if (requestId === null) {
        ({ requestId } = await create(price));
      }
      await decideOn(requestId, "approve");
    } catch (e) {
      setServerError(errorText(e, "تعذر تسجيل أو تطبيق تعديل السعر"));
    } finally {
      setSaving(false);
      savingRef.current = false;
    }
  }

  function saveRequestOnly(price: number) {
    if (savingRef.current) return;
    savingRef.current = true;
    setSaving(true);
    setServerError("");
    void (async () => {
      try {
        const { detail: created } = await create(price);
        onChanged?.(created);
      } catch (e) {
        setServerError(errorText(e, "تعذر تسجيل طلب تعديل السعر"));
      } finally {
        setSaving(false);
        savingRef.current = false;
      }
    })();
  }

  const diffText =
    diff === null ? null : diff > 0 ? `+${formatAmountNumber(diff)}` : diff < 0 ? `−${formatAmountNumber(-diff)}` : null;
  const diffColor = diff === null || diff === 0 ? "" : diff > 0 ? "text-emerald-700" : "text-red-700";

  return (
    <Modal
      open
      title={agreed === null ? "تحديد السعر" : "تعديل السعر"}
      subtitle={`تذكرة صيانة #${ticket.number}`}
      size="md"
      mode="form"
      onClose={onClose}
      footer={
        <div className="flex flex-wrap items-center gap-2">
          <Button
            variant="success"
            disabled={busy || saving || !!serverError || unchanged}
            onClick={() => validateAndRun((price) => void (mayDecide ? apply(price) : saveRequestOnly(price)))}
          >
            <CheckCircle2 className="ml-2 h-4 w-4" aria-hidden="true" />
            {saving ? "جاري التسجيل…" : mayDecide ? "تسجيل وتطبيق السعر" : "تسجيل الطلب"}
          </Button>
          {mayDecide && (
            <Button variant="ghost" disabled={busy || saving} onClick={() => validateAndRun((price) => void saveRequestOnly(price))}>
              <MessageCircle className="ml-2 h-4 w-4" aria-hidden="true" />
              بانتظار رد العميل
            </Button>
          )}
        </div>
      }
    >
      <div className="space-y-4">
        <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
          <div className="rounded-xl border border-slate-200 bg-slate-50 p-3">
            <div className="text-xs font-semibold text-slate-500">السعر الحالي المتفق عليه</div>
            <div className="mt-0.5 text-base font-bold text-slate-900">{agreed === null ? "غير محدد" : formatAmount(agreed)}</div>
          </div>
          <div className="rounded-xl border border-slate-200 bg-slate-50 p-3">
            <div className="text-xs font-semibold text-slate-500">العربون المحتجز</div>
            <div className="mt-0.5 text-base font-bold text-slate-900">{formatAmount(held)}</div>
          </div>
          <div className="rounded-xl border border-slate-200 bg-slate-50 p-3">
            <div className="text-xs font-semibold text-slate-500">أقل سعر مسموح</div>
            <div className="mt-0.5 text-base font-bold text-red-700">{formatAmount(held)}</div>
          </div>
        </div>

        {agreed !== null && diffText !== null && (
          <div className="rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-sm font-semibold text-slate-900">
            الفرق: <span className={diffColor}>{diffText}</span>
          </div>
        )}

        {!mayDecide && (
          <div className="rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-900">
            الطلب بيتسجل ويستنى رد العميل، والموافقة تتسجل من المسؤول.
          </div>
        )}

        <ErrorSummary form={form} />
        {serverError && (
          <div role="alert" className="rounded-xl border border-red-200 bg-red-50 p-3 text-sm font-semibold text-red-700">
            {serverError}
          </div>
        )}

        <FormField id="new_price" label="السعر الجديد (ج)" form={form}>
          <Input inputMode="decimal" value={text} onChange={(e) => setText(e.target.value)} />
        </FormField>

        <div>
          <div className="mb-2 text-[13px] font-semibold text-slate-600">سبب التعديل</div>
          <div className="flex flex-wrap gap-2" role="group" aria-label="أسباب التعديل السريعة">
            {QUICK_REASONS.map((reasonItem) => (
              <button
                key={reasonItem}
                type="button"
                onClick={() => setReason(reasonItem)}
                className={`rounded-full border px-3.5 py-1.5 text-sm font-semibold transition ${
                  reason === reasonItem
                    ? "border-brand bg-brand text-white shadow-sm"
                    : "border-slate-200 bg-white text-slate-600 hover:border-brand/40 hover:text-brand"
                }`}
              >
                {reasonItem}
              </button>
            ))}
          </div>
          <div className="mt-2">
            <FormField id="reason" label="سبب التعديل" form={form}>
              <Input maxLength={300} value={reason} onChange={(e) => setReason(e.target.value)} />
            </FormField>
          </div>
        </div>

        {mayDecide && (
          <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
            <div>
              <div className="mb-2 text-[13px] font-semibold text-slate-600">طريقة الموافقة</div>
              <Select value={channel} onChange={(e) => setChannel(e.target.value)}>
                <option value="phone">اتصال تليفوني</option>
                <option value="in_person">حضوري</option>
                <option value="message">رسالة</option>
              </Select>
            </div>
            <div>
              <div className="mb-2 text-[13px] font-semibold text-slate-600">ملاحظة (اختياري)</div>
              <Input maxLength={300} value={note} onChange={(e) => setNote(e.target.value)} />
            </div>
          </div>
        )}
      </div>
    </Modal>
  );
}
