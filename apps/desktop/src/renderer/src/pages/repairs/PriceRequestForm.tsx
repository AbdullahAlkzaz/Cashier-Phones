import { useRef, useState } from "react";
import { egpToPiasters } from "@cashier/shared";
import { api } from "../../lib/api";
import { Button, Input } from "../../components/ui";
import { ErrorSummary } from "../../components/forms/ErrorSummary";
import { FormField } from "../../components/forms/FormField";
import {
  useFormValidation,
  type FieldSpec,
  type FormError,
} from "../../components/forms/useFormValidation";
import { applyServerErrors, toLatinDigits, type Detail } from "./shared";

/** Full API path; the server registers POST /repairs/:id/price-requests/:reqId/decide. */
export function priceRequestDecisionPath(ticketId: number, requestId: number): string {
  return `/repairs/${ticketId}/price-requests/${requestId}/decide`;
}

/** Asks the owner/manager to re-price the ticket after the customer agrees. */
export function PriceRequestForm({
  ticketId,
  busy,
  onDone,
}: {
  ticketId: number;
  busy: boolean;
  onDone: () => void;
}) {
  const form = useFormValidation();
  const SPECS: FieldSpec[] = [
    { id: "new_price", label: "السعر الجديد (ج)" },
    { id: "reason", label: "سبب التعديل (مثلًا: قطعة إضافية، عطل جديد)" },
  ];
  const [text, setText] = useState("");
  const [reason, setReason] = useState("");
  const savingRef = useRef(false);

  function submit() {
    if (savingRef.current || busy) return;
    savingRef.current = true;
    const local: FormError[] = [];
    const price = egpToPiasters(text);
    if (price === null || price <= 0) {
      local.push({ fieldId: "new_price", label: "السعر الجديد (ج)", message: "اكتب سعرًا جديدًا صحيحًا" });
    }
    if (!reason.trim()) {
      local.push({ fieldId: "reason", label: "سبب التعديل (مثلًا: قطعة إضافية، عطل جديد)", message: "اكتب سبب تعديل السعر" });
    }
    const errs = form.validate(SPECS, null, { new_price: price, reason }, local);
    if (errs.length) {
      form.focusFirst();
      savingRef.current = false;
      return;
    }
    void save(price!);
  }

  async function save(price: number) {
    try {
      await api<Detail>(`/repairs/${ticketId}/price-requests`, {
        method: "POST",
        body: { new_price: price, reason: reason.trim() },
      });
      setText("");
      setReason("");
      onDone();
    } catch (e) {
      applyServerErrors(form, SPECS, e);
    } finally {
      savingRef.current = false;
    }
  }

  return (
    <div className="space-y-3">
      <p className="text-sm text-slate-600">كلّم العميل الأول. الطلب بيتسجل ومحتاج رده قبل ما السعر يتغير.</p>
      <ErrorSummary form={form} />
      <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
        <FormField id="new_price" label="السعر الجديد (ج)" form={form}>
          <Input inputMode="decimal" value={text} onChange={(e) => setText(toLatinDigits(e.target.value))} />
        </FormField>
        <FormField id="reason" label="سبب التعديل (مثلًا: قطعة إضافية، عطل جديد)" form={form}>
          <Input maxLength={300} value={reason} onChange={(e) => setReason(e.target.value)} />
        </FormField>
      </div>
      <Button disabled={busy} onClick={submit}>
        تسجيل الطلب
      </Button>
    </div>
  );
}
