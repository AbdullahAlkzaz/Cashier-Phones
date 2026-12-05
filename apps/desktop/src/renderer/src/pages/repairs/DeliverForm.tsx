import { useEffect, useRef, useState } from "react";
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
import { PaymentPanel, evaluatePayments, newPayRow, usePaymentMethods, type PayRow } from "../../components/PaymentPanel";
import { SummaryStat } from "./DepositForm";
import { applyServerErrors, errorText, toLatinDigits, type Detail } from "./shared";

/** Delivery dialog content: agreed/held/due on top, one clear error, then the amount. */
export function DeliverForm({
  ticketId,
  held,
  agreedPrice = null,
  busy,
  onDone,
}: {
  ticketId: number;
  held: number;
  /** Agreed price (final, else estimate); null = no ceiling. */
  agreedPrice?: number | null;
  busy: boolean;
  onDone: () => void;
}) {
  const form = useFormValidation();
  const SPECS: FieldSpec[] = [{ id: "final_price", label: "السعر النهائي (ج)" }];
  const [text, setText] = useState("");
  const [serverError, setServerError] = useState("");
  const [saving, setSaving] = useState(false);
  const savingRef = useRef(false);
  const { methods, loading, error } = usePaymentMethods("repair");
  const [payRows, setPayRows] = useState<PayRow[]>([]);
  useEffect(() => {
    const code = (methods.find((m) => m.code === "repair") ?? methods[0])?.code;
    if (code) setPayRows([newPayRow(code)]);
  }, [methods]);
  const finalPrice = egpToPiasters(text);
  const due = finalPrice === null ? null : finalPrice - held;
  const expectedDue = agreedPrice === null ? null : Math.max(agreedPrice - held, 0);
  const shownDue = due === null ? expectedDue : Math.max(due, 0);
  const deliverPay = evaluatePayments(payRows, due !== null && due > 0 ? due : 0);

  function submit() {
    if (savingRef.current || saving) return;
    savingRef.current = true;
    const local: FormError[] = [];
    if (finalPrice === null || finalPrice <= 0) {
      local.push({ fieldId: "final_price", label: "السعر النهائي (ج)", message: "اكتب السعر النهائي" });
    } else if (agreedPrice !== null && finalPrice > agreedPrice) {
      local.push({
        fieldId: "final_price",
        label: "السعر النهائي (ج)",
        message: "السعر أعلى من المتفق عليه. استخدم «تعديل السعر» لأخذ موافقة العميل أولًا.",
      });
    }
    if (due !== null && due < 0) {
      local.push({
        fieldId: "final_price",
        label: "السعر النهائي (ج)",
        message: "العربون أكبر من السعر النهائي. عدّل السعر أو ألغِ التذكرة مع إرجاع.",
      });
    }
    const errs = form.validate(SPECS, null, { final_price: finalPrice }, local);
    if (errs.length) {
      form.focusFirst();
      savingRef.current = false;
      return;
    }
    void save();
  }

  async function save() {
    setSaving(true);
    setServerError("");
    try {
      await api<Detail>(`/repairs/${ticketId}/deliver`, {
        method: "POST",
        body: { final_price: finalPrice, payments: due !== null && due > 0 ? deliverPay.splits : undefined },
      });
      onDone();
    } catch (e) {
      if (!applyServerErrors(form, SPECS, e))
        setServerError(errorText(e, "تعذر تسليم الجهاز"));
    } finally {
      setSaving(false);
      savingRef.current = false;
    }
  }

  const payPanel = loading ? (
    <div className="text-sm text-slate-500">جاري تحميل وسائل الدفع…</div>
  ) : error || !methods.length ? (
    <div className="rounded-xl bg-red-50 p-3 text-sm text-red-700">{error || "لا توجد وسيلة دفع متاحة"}</div>
  ) : (
    <PaymentPanel total={due ?? 0} methods={methods} rows={payRows} setRows={setPayRows} context="repairs" />
  );

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
        <SummaryStat label="السعر المتفق عليه" value={agreedPrice} />
        <SummaryStat label="العربون المحتجز" value={held} />
        <SummaryStat label="المتبقي المطلوب" value={shownDue} tone="success" />
      </div>

      <ErrorSummary form={form} showDetails={false} />
      {serverError && (
        <div role="alert" className="rounded-xl border border-red-200 bg-red-50 p-3 text-sm text-red-700">
          {serverError}
        </div>
      )}

      <FormField id="final_price" label="السعر النهائي (ج)" form={form}>
        <Input inputMode="decimal" value={text} onChange={(e) => setText(toLatinDigits(e.target.value))} />
      </FormField>

      {due !== null && due > 0 && payPanel}
      <Button variant="success" disabled={busy || saving} onClick={submit}>
        {saving ? "جاري التأكيد…" : "تأكيد التسليم وقبض المتبقي"}
      </Button>
    </div>
  );
}
