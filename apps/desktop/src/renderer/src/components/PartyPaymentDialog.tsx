import { useEffect, useMemo, useState } from "react";
import { Printer } from "lucide-react";
import { egpToPiasters } from "@cashier/shared";
import { api, ApiRequestError } from "../lib/api";
import { useToast } from "./Toast";
import { Button, Field, Input, Modal, Money, formatAmountNumber } from "./ui";
import {
  PaymentPanel,
  evaluatePayments,
  newPayRow,
  usePaymentMethods,
  type PayRow,
} from "./PaymentPanel";

export type PartyPaymentKind = "customer" | "supplier";

export type PaymentAllocation = {
  doc_id: number;
  doc_type?: "sales_invoice" | "customer_opening";
  number?: number;
  invoice_number?: number;
  date?: string;
  amount: number;
};

export type PartyPaymentResult = {
  allocations: PaymentAllocation[];
  transaction_id?: number;
  warning?: { code: string; message_ar: string };
};

const plain = (piasters: number) => formatAmountNumber(piasters);
const editable = (piasters: number) => formatAmountNumber(piasters, "western", false);

/**
 * One dialog for both directions: paying a supplier debt and collecting from a customer.
 * Every entry point (supplier page, customer page, debts tab) renders this component so the
 * behaviour never drifts again. It uses the same PaymentPanel as sales/purchases (single
 * method or a split), previews the oldest-first allocation, then commits with `payments` so
 * every part posts on its own account row.
 *
 * Supplier payments may use the main safe (the server only offers/accepts it for the owner).
 * Collections may not. The service box is never offered and the server rejects it too.
 */
export function PartyPaymentDialog({
  kind,
  partyId,
  partyName,
  remaining,
  initialAmount,
  scheduleId,
  onClose,
  onDone,
}: {
  kind: PartyPaymentKind;
  partyId: number;
  partyName: string;
  remaining: number;
  /** undefined = the full remaining, null = start empty, number = prefilled amount. */
  initialAmount?: number | null;
  /** Supplier payment schedule row to link on commit. */
  scheduleId?: number | null;
  onClose: () => void;
  onDone?: (result?: PartyPaymentResult) => void;
}) {
  const toast = useToast();
  const { methods, loading: methodsLoading, error: methodsError } = usePaymentMethods("shop", {
    includeMain: kind === "supplier",
  });
  const starting = initialAmount === undefined ? remaining : initialAmount;
  const [amount, setAmount] = useState(() =>
    starting && starting > 0 ? editable(starting) : "",
  );
  const [note, setNote] = useState("");
  const [rows, setRows] = useState<PayRow[]>([]);
  const [plan, setPlan] = useState<PaymentAllocation[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [success, setSuccess] = useState<PartyPaymentResult | null>(null);

  useEffect(() => {
    if (!methods.length || rows.length) return;
    setRows([newPayRow(methods[0]!.code)]);
  }, [methods, rows.length]);

  // A changed amount or method means the previewed distribution is stale.
  useEffect(() => {
    setPlan(null);
  }, [amount, rows]);

  const piasters = egpToPiasters(amount);
  // Only complain after the cashier typed something; an empty field gets the button message.
  const amountError =
    amount.trim() === ""
      ? ""
      : piasters === null || piasters <= 0
        ? "اكتب مبلغًا صحيحًا أكبر من صفر"
        : piasters > remaining
          ? "المبلغ أكبر من الباقي عليه"
          : "";

  const evaluation = useMemo(
    () => (piasters && piasters > 0 ? evaluatePayments(rows, piasters) : null),
    [rows, piasters],
  );

  const splitError = useMemo(() => {
    if (!evaluation) return "";
    if (evaluation.error) return evaluation.error;
    if (evaluation.remaining !== 0)
      return `مجموع الأجزاء ${plain(evaluation.paid)} لا يساوي المبلغ ${plain(piasters ?? 0)} — عدّل الأجزاء قبل المتابعة`;
    return "";
  }, [evaluation, piasters]);

  const lowBalances = useMemo(() => {
    if (!evaluation) return [];
    return evaluation.splits
      .map((split) => {
        const method = methods.find((item) => item.code === split.account);
        if (method?.balance === undefined || method.balance >= split.amount) return null;
        return method;
      })
      .filter((item): item is NonNullable<typeof item> => item !== null);
  }, [evaluation, methods]);

  function allocationLabel(row: PaymentAllocation): string {
    if (kind === "customer") {
      const label = row.doc_type === "customer_opening" ? "رصيد افتتاحي" : "فاتورة بيع";
      return `${label} #${row.number ?? row.doc_id}`;
    }
    return `فاتورة شراء #${row.invoice_number ?? row.number ?? row.doc_id}`;
  }

  function buildBody(withPlan: boolean): Record<string, unknown> {
    const splits = evaluation?.splits ?? [];
    const body: Record<string, unknown> = {
      amount: piasters,
      note: note.trim() || undefined,
      payments: splits,
    };
    if (scheduleId !== undefined && scheduleId !== null) body.schedule_id = scheduleId;
    if (withPlan && kind === "customer" && plan) {
      body.expected_allocations = plan.map((row) => ({
        doc_type: row.doc_type,
        doc_id: row.doc_id,
        amount: row.amount,
      }));
    }
    return body;
  }

  function invalidMessage(): string {
    if (!amount.trim()) return "اكتب المبلغ أولًا";
    if (!evaluation?.splits.length) return "وزّع المبلغ على وسائل الدفع أولاً";
    return "";
  }

  const ready = Boolean(
    amount.trim() && !amountError && evaluation?.valid && evaluation.splits.length,
  );

  async function preview() {
    if (!ready) {
      setError(invalidMessage());
      return;
    }
    setBusy(true);
    setError("");
    try {
      const result = await api<PartyPaymentResult>(
        kind === "customer"
          ? `/customers/${partyId}/collections`
          : `/suppliers/${partyId}/payments`,
        { method: "POST", body: { ...buildBody(false), dry_run: true } },
      );
      setPlan(result.allocations);
    } catch (e) {
      setError(e instanceof ApiRequestError ? e.messageAr : "تعذر حساب التوزيع");
    } finally {
      setBusy(false);
    }
  }

  async function commit() {
    if (!ready) {
      setError(invalidMessage());
      return;
    }
    if (!plan) {
      setError("احسب التوزيع أولاً");
      return;
    }
    setBusy(true);
    setError("");
    try {
      const result = await api<PartyPaymentResult>(
        kind === "customer"
          ? `/customers/${partyId}/collections`
          : `/suppliers/${partyId}/payments`,
        { method: "POST", body: buildBody(true) },
      );
      if (result.warning)
        toast.toast({
          kind: "warning",
          title: "الرصيد منخفض",
          message: result.warning.message_ar,
        });
      setSuccess(result);
      toast.toast({
        kind: "success",
        title: kind === "customer" ? "تم استلام الدفعة" : "تم سداد الدفعة",
        message: "",
      });
      onDone?.(result);
    } catch (e) {
      setError(e instanceof ApiRequestError ? e.messageAr : "تعذر حفظ الدفعة");
      if (e instanceof ApiRequestError && e.code === "CUSTOMER_PAYMENT_PLAN_MISMATCH") {
        setPlan(null);
        onDone?.();
      }
    } finally {
      setBusy(false);
    }
  }

  async function printCollection() {
    if (!success?.transaction_id) return;
    try {
      await api(`/print/customers/${partyId}/collections/${success.transaction_id}`, {
        method: "POST",
      });
      toast.toast({ kind: "success", title: "تم إرسال الإيصال للطابعة", message: "" });
    } catch (e) {
      toast.toast({
        kind: "error",
        title: "تعذرت الطباعة",
        message: e instanceof ApiRequestError ? e.messageAr : "",
      });
    }
  }

  function close() {
    if (busy) return;
    onClose();
  }

  return (
    <Modal
      open
      title={kind === "customer" ? "استلم دفعة" : "سدّد دفعة"}
      subtitle={`${partyName} — الباقي ${plain(remaining)} ج.م`}
      size="md"
      mode="form"
      onClose={close}
      footer={
        success ? (
          <div className="flex flex-wrap gap-2">
            {kind === "customer" && success.transaction_id ? (
              <Button
                type="button"
                variant="success"
                disabled={busy}
                onClick={() => void printCollection()}
              >
                <Printer className="ml-2 inline h-4 w-4" aria-hidden="true" />
                اطبع إيصال
              </Button>
            ) : null}
            <Button type="button" variant="ghost" onClick={close}>
              تم
            </Button>
          </div>
        ) : (
          <div className="flex flex-wrap gap-2">
            <Button
              type="button"
              variant="success"
              disabled={busy || methodsLoading}
              onClick={() => void preview()}
            >
              {busy && !plan ? "جاري التحقق…" : "احسب التوزيع"}
            </Button>
            {plan && (
              <Button type="button" disabled={busy} onClick={() => void commit()}>
                {busy
                  ? "جاري الحفظ…"
                  : kind === "customer"
                    ? "تأكيد الاستلام"
                    : "تأكيد الدفع"}
              </Button>
            )}
            <Button type="button" variant="ghost" onClick={close}>
              إلغاء
            </Button>
          </div>
        )
      }
    >
      {success ? (
        <div className="space-y-3">
          <div className="rounded-xl border border-emerald-200 bg-emerald-50 p-3 font-semibold text-emerald-800">
            {kind === "customer" ? "تم استلام الدفعة." : "تم سداد الدفعة."}
          </div>
          <div className="space-y-2 rounded-xl border border-slate-200 bg-white p-3">
            <div className="font-semibold">التوزيع:</div>
            <ul className="space-y-1">
              {success.allocations.map((row, index) => (
                <li key={`${row.doc_id}-${index}`} className="flex justify-between gap-3">
                  <span>{allocationLabel(row)}</span>
                  <strong>
                    <Money value={row.amount} />
                  </strong>
                </li>
              ))}
            </ul>
          </div>
        </div>
      ) : (
        <div className="space-y-4">
          <div className="grid gap-3 md:grid-cols-2">
            <Field label="المبلغ (ج.م)" error={amountError}>
              <Input
                inputMode="decimal"
                dir="ltr"
                value={amount}
                onChange={(event) => setAmount(event.target.value)}
              />
            </Field>
            <Field label="ملاحظة (اختياري)">
              <Input
                maxLength={300}
                value={note}
                onChange={(event) => setNote(event.target.value)}
              />
            </Field>
          </div>

          {methodsLoading ? (
            <div className="py-6 text-center text-slate-500">جاري تحميل وسائل الدفع…</div>
          ) : methodsError ? (
            <div className="rounded-xl bg-red-50 p-3 text-red-700">{methodsError}</div>
          ) : (
            <PaymentPanel
              total={piasters ?? 0}
              methods={methods}
              rows={rows}
              setRows={setRows}
              methodsLoading={methodsLoading}
              methodsError={methodsError}
            />
          )}

          {splitError && (
            <div
              role="alert"
              className="rounded-xl border border-red-200 bg-red-50 p-3 text-sm font-semibold text-red-700"
            >
              {splitError}
            </div>
          )}

          {lowBalances.length > 0 && (
            <div className="rounded-xl border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900">
              رصيد {lowBalances.map((item) => item.name).join("، ")} أقل من المبلغ — تقدر تكمل،
              وسيظهر تنبيه بعد الحفظ.
            </div>
          )}

          {plan && (
            <div className="space-y-2 rounded-xl border border-slate-200 bg-white p-3">
              <div className="font-semibold">التوزيع المتوقع (الأقدم أولًا):</div>
              <ul className="space-y-1">
                {plan.map((row, index) => (
                  <li
                    key={`${row.doc_id}-${index}`}
                    className="flex justify-between gap-3"
                  >
                    <span>{allocationLabel(row)}</span>
                    <strong>
                      <Money value={row.amount} />
                    </strong>
                  </li>
                ))}
              </ul>
            </div>
          )}

          {error && (
            <div role="alert" className="rounded-xl bg-red-50 p-3 text-sm text-red-700">
              {error}
            </div>
          )}
        </div>
      )}
    </Modal>
  );
}
