import { useEffect, useRef, useState } from "react";
import { egpToPiasters } from "@cashier/shared";
import { api } from "../../lib/api";
import { Button, Input, formatAmount } from "../../components/ui";
import { ErrorSummary } from "../../components/forms/ErrorSummary";
import { FormField } from "../../components/forms/FormField";
import {
  useFormValidation,
  type FieldSpec,
  type FormError,
} from "../../components/forms/useFormValidation";
import { PaymentPanel, evaluatePayments, newPayRow, usePaymentMethods, type PayRow } from "../../components/PaymentPanel";
import { applyServerErrors, errorText, toLatinDigits, uid, type Detail } from "./shared";

/** One number in the dialog summary. */
export function SummaryStat({
  label,
  value,
  tone = "default",
}: {
  label: string;
  value: number | null;
  tone?: "default" | "success";
}) {
  return (
    <div className="rounded-xl border border-slate-200 bg-white px-3 py-2">
      <div className="text-xs font-semibold text-slate-500">{label}</div>
      <div
        className={`mt-0.5 text-base font-bold ${
          tone === "success" ? "text-emerald-700" : "text-slate-900"
        }`}
      >
        {value === null ? "بدون حد" : formatAmount(value)}
      </div>
    </div>
  );
}

/**
 * Deposit dialog content: summary first (agreed, held, max allowed), one clear error
 * (under the field only), then the amount and its payment split.
 */
export function DepositForm({
  ticketId,
  busy,
  agreedPrice = null,
  paid = 0,
  onDone,
}: {
  ticketId: number;
  busy: boolean;
  /** Agreed price (final, else estimate); null = no ceiling. */
  agreedPrice?: number | null;
  /** Net paid on the ticket (deposits + final − refunds). */
  paid?: number;
  onDone: () => void;
}) {
  const form = useFormValidation();
  const SPECS: FieldSpec[] = [{ id: "amount", label: "مبلغ العربون (ج)", path: "amount" }];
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
  const maxAllowed = agreedPrice === null ? null : Math.max(0, agreedPrice - paid);

  function submit() {
    if (savingRef.current || saving) return;
    savingRef.current = true;
    const amount = egpToPiasters(text);
    const local: FormError[] =
      amount === null || amount <= 0
        ? [{ fieldId: "amount", label: "مبلغ العربون (ج)", message: "اكتب مبلغ عربون صحيح" }]
        : maxAllowed !== null && amount > maxAllowed
          ? [
              {
                fieldId: "amount",
                label: "مبلغ العربون (ج)",
                message:
                  "العربون أكبر من السعر المتفق عليه. اطلب تعديل السعر بموافقة العميل أولًا",
              },
            ]
          : [];
    const errs = form.validate(SPECS, null, { amount }, local);
    if (errs.length) {
      form.focusFirst();
      savingRef.current = false;
      return;
    }
    void save(amount!);
  }

  async function save(amount: number) {
    setSaving(true);
    setServerError("");
    try {
      await api<Detail>(`/repairs/${ticketId}/deposit`, {
        method: "POST",
        body: { amount, request_id: uid(), payments: evaluatePayments(payRows, amount ?? 0).splits },
      });
      setText("");
      onDone();
    } catch (e) {
      if (!applyServerErrors(form, SPECS, e))
        setServerError(errorText(e, "تعذر تسجيل العربون"));
    } finally {
      setSaving(false);
      savingRef.current = false;
    }
  }

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
        <SummaryStat label="السعر المتفق عليه" value={agreedPrice} />
        <SummaryStat label="المحتجز" value={paid} />
        <SummaryStat label="الحد الأقصى المتاح" value={maxAllowed} tone="success" />
      </div>
      {maxAllowed !== null && (
        <p className="text-xs text-slate-500">
          الحد الأقصى المتاح للعربون: <strong>{formatAmount(maxAllowed)}</strong>
        </p>
      )}

      <ErrorSummary form={form} showDetails={false} />
      {serverError && (
        <div role="alert" className="rounded-xl border border-red-200 bg-red-50 p-3 text-sm text-red-700">
          {serverError}
        </div>
      )}

      <FormField id="amount" label="مبلغ العربون (ج)" form={form}>
        <Input inputMode="decimal" value={text} onChange={(e) => setText(toLatinDigits(e.target.value))} />
      </FormField>

      {loading ? (
        <div className="text-sm text-slate-500">جاري تحميل وسائل الدفع…</div>
      ) : error || !methods.length ? (
        <div className="rounded-xl bg-red-50 p-3 text-sm text-red-700">{error || "لا توجد وسيلة دفع متاحة"}</div>
      ) : (
        <PaymentPanel total={egpToPiasters(text) ?? 0} methods={methods} rows={payRows} setRows={setPayRows} context="repairs" />
      )}
      <Button variant="success" disabled={busy || saving} onClick={submit}>
        {saving ? "جاري التسجيل…" : "تسجيل العربون"}
      </Button>
    </div>
  );
}
