import { useEffect, useState } from "react";
import {
  egpToPiasters,
  formatMoney,
  supplierScheduleCreateSchema,
  supplierSchedulePostponeSchema,
} from "@cashier/shared";
import { api, ApiRequestError } from "../lib/api";
import { useToast } from "../components/Toast";
import {
  Button,
  Card,
  Drawer,
  Input,
  Table,
  formatAmount,
  formatCount,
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

export type SupplierScheduleRow = {
  id: number;
  supplier_id: number;
  due_date: string;
  original_due_date: string;
  postpone_count: number;
  amount: number;
  note: string | null;
  status: "scheduled" | "paid" | "cancelled";
  overdue: boolean;
};

type Mode = "add" | "edit" | "postpone" | "cancel";

const SPECS: FieldSpec[] = [
  { id: "scheduleDueDate", label: "الموعد", path: "due_date" },
  { id: "scheduleAmount", label: "المبلغ (ج.م)", path: "amount" },
  { id: "scheduleNote", label: "ملاحظة", path: "note" },
  { id: "scheduleReason", label: "السبب", path: "reason" },
];

const STATUS: Record<SupplierScheduleRow["status"], { label: string; cls: string }> = {
  scheduled: { label: "مجدول", cls: "bg-blue-50 text-blue-700" },
  paid: { label: "مسدود", cls: "bg-emerald-50 text-emerald-700" },
  cancelled: { label: "ملغي", cls: "bg-slate-100 text-slate-600" },
};

const money = formatAmount;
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

  // The overdue alert can request a postponement without reaching into this drawer's internals.
  useEffect(() => {
    if (!postponeRequest) return;
    setMode("postpone");
    setCurrent(postponeRequest);
    setDueDate(postponeRequest.due_date);
    setReason("");
    setSaveError("");
    form.setErrors([]);
    onPostponeHandled?.();
  }, [postponeRequest, form.setErrors, onPostponeHandled]);

  function open(mode: Mode, row?: SupplierScheduleRow) {
    setMode(mode);
    setCurrent(row ?? null);
    setDueDate(
      mode === "add" ? "" : (row?.due_date ?? ""),
    );
    setAmountText(row ? formatMoney(row.amount) : "");
    setNote(
      mode === "add" ? "" : (row?.note ?? ""),
    );
    setReason("");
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
          <Button type="button" variant="success" onClick={() => open("add")}>
            إضافة موعد
          </Button>
        )}
      </div>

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
            <Button
              type="button"
              variant="success"
              className="h-9 px-3 text-sm"
              onClick={() => open("add")}
            >
              إضافة موعد
            </Button>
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
                  <td className="p-3 ltr-num">
                    <bdi dir="ltr">{money(row.amount)}</bdi>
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

      <Drawer
        open={mode !== null}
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
            <Button type="button" variant="success" disabled={busy} onClick={() => void save()}>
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
      </Drawer>
    </Card>
  );
}
