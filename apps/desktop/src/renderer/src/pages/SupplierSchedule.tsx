import { useEffect, useState } from "react";
import {
  egpToPiasters,
  supplierScheduleCreateSchema,
  supplierSchedulePostponeSchema,
  type SupplierScheduleRow,
} from "@cashier/shared";
import { api, ApiRequestError } from "../lib/api";
import { useToast } from "../components/Toast";
import {
  Button,
  Card,
  Input,
  Modal,
  Money,
  Table,
  formatCount,
  formatAmountNumber,
} from "../components/ui";
import { ErrorSummary } from "../components/forms/ErrorSummary";
import { FormField } from "../components/forms/FormField";
import { serverErrorsToFormErrors } from "../components/forms/serverErrors";
import {
  useFormValidation,
  validateForm,
  type FieldSpec,
  type FormError,
} from "../components/forms/useFormValidation";

export type { SupplierScheduleRow } from "@cashier/shared";

type Mode = "add" | "edit" | "postpone" | "cancel";

const SPECS: FieldSpec[] = [
  { id: "scheduleDueDate", label: "الموعد", path: "due_date" },
  { id: "scheduleAmount", label: "المبلغ (ج.م)", path: "amount" },
  { id: "scheduleNote", label: "ملاحظة", path: "note" },
  { id: "scheduleReason", label: "السبب", path: "reason" },
];

const STATUS: Record<SupplierScheduleRow["status"], { label: string; cls: string }> = {
  scheduled: { label: "مجدول", cls: "bg-blue-50 text-blue-700" },
  paid: { label: "مسدد", cls: "bg-emerald-50 text-emerald-700" },
  cancelled: { label: "ملغي", cls: "bg-slate-100 text-slate-600" },
};

const digits = formatCount;

function errorText(error: unknown): string {
  return error instanceof ApiRequestError ? error.messageAr : "حدث خطأ غير متوقع";
}

export function SupplierSchedule({
  supplierId,
  rows,
  loading,
  error,
  canManage,
  canPay,
  remaining,
  scheduled,
  available,
  overage,
  onReload,
  onPay,
  postponeRequest,
  onPostponeHandled,
}: {
  supplierId: number;
  rows: SupplierScheduleRow[] | null;
  loading: boolean;
  error: string;
  canManage: boolean;
  canPay: boolean;
  /** Piasters, read from the supplier statement and this same schedule list. */
  remaining: number;
  scheduled: number;
  available: number;
  overage: number;
  onReload: () => void;
  onPay: (row: SupplierScheduleRow) => void;
  postponeRequest?: SupplierScheduleRow | null;
  onPostponeHandled?: () => void;
}) {
  const { toast } = useToast();
  const form = useFormValidation();
  const [mode, setMode] = useState<Mode | null>(null);
  const [current, setCurrent] = useState<SupplierScheduleRow | null>(null);
  const [dueDate, setDueDate] = useState("");
  const [amountText, setAmountText] = useState("");
  const [note, setNote] = useState("");
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [saveError, setSaveError] = useState("");
  const [initial, setInitial] = useState({ dueDate: "", amountText: "", note: "", reason: "" });

  // The edited row is not part of "already scheduled"; its own amount stays editable.
  const amountLimit = available + (mode === "edit" ? (current?.amount ?? 0) : 0);
  const enteredAmount =
    mode === "add" || mode === "edit" ? egpToPiasters(amountText) : null;
  const overLimit = enteredAmount !== null && enteredAmount > amountLimit;
  const scheduledForLimit = scheduled - (mode === "edit" ? (current?.amount ?? 0) : 0);
  const limitMessage = `المتاح للجدولة ${formatAmountNumber(amountLimit)} ج.م فقط (الباقي ${formatAmountNumber(remaining)}، المجدول ${formatAmountNumber(scheduledForLimit)})`;
  const dirty =
    mode !== null &&
    (dueDate !== initial.dueDate ||
      amountText !== initial.amountText ||
      note !== initial.note ||
      reason !== initial.reason);

  // The overdue alert can request a postponement without reaching into this modal's internals.
  useEffect(() => {
    if (!postponeRequest) return;
    const values = {
      dueDate: postponeRequest.due_date,
      amountText: formatAmountNumber(postponeRequest.amount),
      note: postponeRequest.note ?? "",
      reason: "",
    };
    setMode("postpone");
    setCurrent(postponeRequest);
    setDueDate(values.dueDate);
    setAmountText(values.amountText);
    setNote(values.note);
    setReason(values.reason);
    setInitial(values);
    setSaveError("");
    form.setErrors([]);
    onPostponeHandled?.();
  }, [postponeRequest, form.setErrors, onPostponeHandled]);

  function open(mode: Mode, row?: SupplierScheduleRow) {
    const values = {
      dueDate: mode === "add" ? "" : (row?.due_date ?? ""),
      amountText: row ? formatAmountNumber(row.amount) : formatAmountNumber(available),
      note: mode === "add" ? "" : (row?.note ?? ""),
      reason: "",
    };
    setMode(mode);
    setCurrent(row ?? null);
    setDueDate(values.dueDate);
    setAmountText(values.amountText);
    setNote(values.note);
    setReason(values.reason);
    setInitial(values);
    setSaveError("");
    form.setErrors([]);
  }

  function close() {
    setMode(null);
    setCurrent(null);
    setSaveError("");
    form.setErrors([]);
    setBusy(false);
  }

  async function save() {
    if (!mode || busy) return;
    setBusy(true);
    setSaveError("");
    form.setErrors([]);
    try {
      let body: Record<string, unknown> = {};
      if (mode === "add" || mode === "edit") {
        const amount = egpToPiasters(amountText);
        const local: FormError[] =
          amount === null || amount <= 0
            ? [{ fieldId: "scheduleAmount", label: "المبلغ (ج.م)", message: "أدخل مبلغاً صحيحاً" }]
            : [];
        body = {
          due_date: dueDate,
          amount: amount ?? 0,
          note: note.trim() || undefined,
        };
        const errors = validateForm(
          SPECS,
          supplierScheduleCreateSchema,
          body,
          local,
        );
        if (errors.length) {
          form.setErrors(errors);
          form.focusFirst();
          return;
        }
      } else if (mode === "postpone") {
        body = { due_date: dueDate, reason: reason.trim() || undefined };
        const errors = validateForm(SPECS, supplierSchedulePostponeSchema, body);
        if (errors.length) {
          form.setErrors(errors);
          form.focusFirst();
          return;
        }
      } else {
        body = { reason: reason.trim() || undefined };
      }

      const suffix =
        mode === "add"
          ? ""
          : mode === "edit"
            ? `/${current!.id}`
            : `/${current!.id}/${mode}`;
      await api(`/suppliers/${supplierId}/schedule${suffix}`, {
        method: mode === "add" ? "POST" : mode === "edit" ? "PATCH" : "POST",
        body,
      });
      toast({
        kind: "success",
        title: mode === "postpone" ? "تم تأجيل الموعد" : "تم حفظ الموعد",
        message: "",
      });
      close();
      onReload();
    } catch (error) {
      if (error instanceof ApiRequestError) {
        const mapped = serverErrorsToFormErrors(error, SPECS);
        if (mapped.length) {
          form.setErrors(mapped);
          form.focusFirst();
          setBusy(false);
          return;
        }
      }
      setSaveError(errorText(error));
    } finally {
      setBusy(false);
    }
  }

  const title =
    mode === "add"
      ? "إضافة موعد سداد"
      : mode === "edit"
        ? "تعديل موعد السداد"
        : mode === "postpone"
          ? "تأجيل موعد السداد"
          : "إلغاء موعد السداد";

  return (
    <Card className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-lg font-bold text-slate-900">جدول السداد</h2>
          <p className="mt-1 text-xs text-slate-500">
            المواعيد خطط فقط، ولا تغيّر باقي دين المورد إلا عند سداد دفعة فعلية.
          </p>
        </div>
        {canManage && !!rows?.length && (
          <div className="flex flex-wrap items-center gap-2">
            <Button
              type="button"
              variant="success"
              disabled={available <= 0}
              onClick={() => open("add")}
            >
              إضافة موعد
            </Button>
            {available <= 0 && (
              <span className="text-xs font-semibold text-amber-700">كل المستحق مجدول</span>
            )}
          </div>
        )}
      </div>

      {overage > 0 && (
        <p
          role="alert"
          data-testid="scheduled-over-remaining-table"
          className="rounded-lg bg-red-50 px-3 py-2 text-sm font-semibold text-red-700"
        >
          المجدول أكبر من المستحق بـ <Money value={overage} tone="payable" />
        </p>
      )}

      {error && (
        <div
          role="alert"
          className="rounded-xl border border-red-200 bg-red-50 p-3 text-sm text-red-700"
        >
          <span>{error}</span>
          <Button
            type="button"
            variant="ghost"
            className="mr-3 h-8 px-3 text-sm"
            onClick={onReload}
          >
            إعادة المحاولة
          </Button>
        </div>
      )}

      {loading && !rows?.length ? (
        <div role="status" className="rounded-xl bg-slate-50 px-4 py-3 text-sm text-slate-500">
          جاري التحميل…
        </div>
      ) : !rows?.length ? (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-dashed border-slate-200 bg-slate-50 px-4 py-3 text-sm text-slate-500">
          <span>لا توجد مواعيد مجدولة</span>
          {canManage && (
            <div className="flex flex-wrap items-center gap-2">
              <Button
                type="button"
                variant="success"
                className="h-9 px-3 text-sm"
                disabled={available <= 0}
                onClick={() => open("add")}
              >
                إضافة موعد
              </Button>
              {available <= 0 && (
                <span className="text-xs font-semibold text-amber-700">كل المستحق مجدول</span>
              )}
            </div>
          )}
        </div>
      ) : (
        <Table>
          <thead>
            <tr>
              <th className="p-3">الموعد</th>
              <th className="p-3">المبلغ</th>
              <th className="p-3">الحالة</th>
              <th className="p-3">ملاحظة</th>
              {(canManage || canPay) && <th className="p-3">الإجراء</th>}
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => {
              const status = STATUS[row.status];
              return (
                <tr key={row.id} className="border-t border-slate-100">
                  <td className="p-3">
                    <div className="font-semibold">
                      <bdi dir="ltr">{digits(row.due_date)}</bdi>
                    </div>
                    {row.postpone_count > 0 && (
                      <div className="text-xs text-amber-700">
                        <bdi dir="ltr">
                          أُجّل {digits(row.postpone_count)} مرة · أول موعد {digits(row.original_due_date)}
                        </bdi>
                      </div>
                    )}
                    {row.overdue && (
                      <div className="text-xs font-semibold text-red-700">متأخر</div>
                    )}
                  </td>
                  <td className="p-3">
                    <Money value={row.amount} tone="payable" />
                  </td>
                  <td className="p-3">
                    <span className={`rounded-full px-2.5 py-1 text-xs font-semibold ${status.cls}`}>
                      {status.label}
                    </span>
                  </td>
                  <td className="p-3 text-slate-600">{row.note ?? "—"}</td>
                  {(canManage || canPay) && (
                    <td className="p-3">
                      <div className="flex flex-wrap gap-2">
                        {row.status === "scheduled" && canPay && (
                          <Button
                            type="button"
                            variant="success"
                            className="h-9 px-3 text-sm"
                            onClick={() => onPay(row)}
                          >
                            سدّد الآن
                          </Button>
                        )}
                        {row.status === "scheduled" && canManage && (
                          <>
                            <Button
                              type="button"
                              variant="ghost"
                              className="h-9 px-3 text-sm"
                              onClick={() => open("edit", row)}
                            >
                              تعديل
                            </Button>
                            <Button
                              type="button"
                              variant="ghost"
                              className="h-9 px-3 text-sm"
                              onClick={() => open("postpone", row)}
                            >
                              أجّل
                            </Button>
                            <Button
                              type="button"
                              variant="ghost"
                              className="h-9 px-3 text-sm text-red-700"
                              onClick={() => open("cancel", row)}
                            >
                              إلغاء
                            </Button>
                          </>
                        )}
                      </div>
                    </td>
                  )}
                </tr>
              );
            })}
          </tbody>
        </Table>
      )}

      <Modal
        open={mode !== null}
        mode="form"
        dirty={dirty}
        size="md"
        title={title}
        subtitle={
          current ? (
            <>
              الموعد الحالي: <bdi dir="ltr">{digits(current.due_date)}</bdi>
            </>
          ) : undefined
        }
        onClose={close}
        footer={
          <>
            <Button
              type="button"
              variant="success"
              disabled={busy || overLimit}
              onClick={() => void save()}
            >
              {busy ? "جاري الحفظ…" : mode === "cancel" ? "تأكيد الإلغاء" : "حفظ"}
            </Button>
            <Button type="button" variant="ghost" onClick={close}>
              إلغاء
            </Button>
          </>
        }
      >
        <div className="space-y-4">
          <ErrorSummary form={form} />
          <p
            data-testid="schedule-budget-line"
            className="rounded-lg bg-slate-50 px-3 py-2 text-sm font-semibold text-slate-700"
          >
            الباقي <Money value={remaining} tone="inherit" /> · مجدول{" "}
            <Money value={scheduled} tone="inherit" /> · متاح للجدولة{" "}
            <Money value={available} tone="inherit" />
          </p>
          {(mode === "add" || mode === "edit" || mode === "postpone") && (
            <FormField id="scheduleDueDate" label="الموعد" form={form}>
              <Input
                id="scheduleDueDate"
                type="date"
                value={dueDate}
                onChange={(event) => setDueDate(event.target.value)}
              />
            </FormField>
          )}
          {(mode === "add" || mode === "edit") && (
            <>
              <FormField id="scheduleAmount" label="المبلغ (ج.م)" form={form}>
                <Input
                  id="scheduleAmount"
                  inputMode="decimal"
                  dir="ltr"
                  value={amountText}
                  max={formatAmountNumber(amountLimit)}
                  onChange={(event) => setAmountText(event.target.value)}
                />
              </FormField>
              <FormField id="scheduleNote" label="ملاحظة (اختياري)" form={form}>
                <Input
                  id="scheduleNote"
                  maxLength={300}
                  value={note}
                  onChange={(event) => setNote(event.target.value)}
                />
              </FormField>
              {overLimit && (
                <p role="alert" className="rounded-lg bg-red-50 px-3 py-2 text-sm font-semibold text-red-700">
                  {limitMessage}
                </p>
              )}
            </>
          )}
          {(mode === "postpone" || mode === "cancel") && (
            <FormField id="scheduleReason" label="السبب (اختياري)" form={form}>
              <Input
                id="scheduleReason"
                maxLength={300}
                value={reason}
                onChange={(event) => setReason(event.target.value)}
              />
            </FormField>
          )}
          {saveError && (
            <div role="alert" className="rounded-xl bg-red-50 p-3 text-sm text-red-700">
              {saveError}
            </div>
          )}
        </div>
      </Modal>
    </Card>
  );
}
