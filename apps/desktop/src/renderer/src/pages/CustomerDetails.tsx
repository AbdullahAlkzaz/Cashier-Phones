import { useCallback, useEffect, useState, type ReactNode } from "react";
import { ArrowRight, FilePlus2, Pencil, Printer } from "lucide-react";
import {
  customerOpeningCreateSchema,
  customerPaymentCreateSchema,
  customerStatementSchema,
  customerSummarySchema,
  egpToPiasters,
  paymentAccountLabel,
  type CustomerPaymentResult,
  type CustomerStatement,
} from "@cashier/shared";
import { api, apiParsed, ApiRequestError } from "../lib/api";
import {
  creditLimitMode,
  customerDocumentLabel,
  customerLineLabel,
  type CustomerView,
} from "../lib/customers";
import { usePermissions } from "../lib/usePermissions";
import { useToast } from "../components/Toast";
import { ErrorSummary } from "../components/forms/ErrorSummary";
import { FormField } from "../components/forms/FormField";
import { serverErrorsToFormErrors } from "../components/forms/serverErrors";
import { useFormValidation, type FieldSpec, type FormError } from "../components/forms/useFormValidation";
import {
  Button,
  Card,
  Field,
  IconButton,
  Input,
  Modal,
  Money,
  Select,
  StatCard,
  Table,
  arabicDate,
  arabicDateTime,
  formatAmount,
  formatCount,
} from "../components/ui";

type Tab = "statement" | "sales" | "openings";
type SummaryStats = {
  invoice_count: number;
  opening_count: number;
  sales_total: number;
  openings_total: number;
  collected: number;
  returned: number;
  remaining: number;
  credit_limit: number | null;
};
type Summary = { customer: { id: number; name: string; phone?: string | null }; stats: SummaryStats };
type Line = CustomerStatement["lines"][number];
type DocumentRow = CustomerStatement["documents"][number];
type Allocation = CustomerPaymentResult["allocations"][number];

const digits = formatCount;
const TABS: Array<{ key: Tab; label: string }> = [
  { key: "statement", label: "كشف الحساب" },
  { key: "sales", label: "فواتير البيع" },
  { key: "openings", label: "الرصيد الافتتاحي" },
];

const COLLECT_SPECS: FieldSpec[] = [
  { id: "collectAmount", label: "المبلغ (ج.م)", path: "amount" },
  { id: "collectNote", label: "ملاحظة", path: "note" },
];
const OPENING_SPECS: FieldSpec[] = [
  { id: "openingDate", label: "تاريخ الرصيد", path: "opening_date" },
  { id: "openingTotal", label: "المبلغ (ج.م)", path: "total" },
  { id: "openingNote", label: "ملاحظة", path: "notes" },
];

function errorText(error: unknown): string {
  if (error instanceof ApiRequestError) return error.messageAr;
  if (error instanceof Error && error.name === "ZodError")
    return "الرد القادم من السيرفر غير مطابق للصيغة المتوقعة";
  return "حدث خطأ غير متوقع";
}

function methodLabel(line: Line): string {
  if (!line.method && !line.method_code) return "—";
  return paymentAccountLabel({
    code: line.method_code ?? undefined,
    name: line.method ?? undefined,
    type: line.method_code?.startsWith("instapay")
      ? "instapay"
      : line.method_code?.startsWith("wallet")
        ? "wallet"
        : undefined,
  });
}

function lineTitle(line: Line): string {
  const base = customerLineLabel(line.type);
  return line.number === null ? base : `${base} #${digits(line.number)}`;
}

function lineMethod(line: Line): string {
  if (line.type === "payment") return methodLabel(line);
  if (line.type === "return") {
    if ((line.refund_amount ?? 0) > 0) return "استرداد نقدي";
    if ((line.debt_reduction ?? 0) > 0) return "خصم من الباقي";
    return "—";
  }
  return line.method ?? "آجل";
}

function TabState({
  loading,
  error,
  empty,
  children,
}: {
  loading: boolean;
  error: string;
  empty: boolean;
  children: ReactNode;
}) {
  if (loading && empty)
    return (
      <div className="space-y-3 p-4" data-testid="customer-tab-skeleton">
        {[0, 1, 2].map((i) => (
          <div key={i} className="h-12 animate-pulse rounded-xl bg-slate-100" />
        ))}
      </div>
    );
  if (error)
    return (
      <div role="alert" className="m-3 rounded-xl border border-red-200 bg-red-50 p-4 text-red-800">
        <p className="font-semibold">تعذّر تحميل بيانات هذا التبويب</p>
        <p className="mt-1 text-sm">{error}</p>
      </div>
    );
  if (empty) return <p className="p-6 text-center text-slate-500">لا توجد بيانات مطابقة</p>;
  return (
    <>
      {loading && <p className="px-4 pt-2 text-xs text-slate-500">جاري التحديث…</p>}
      {children}
    </>
  );
}

export function CustomerDetails({
  customer,
  onBack,
  onEdit,
  onNewSale,
}: {
  customer: CustomerView;
  onBack: () => void;
  onEdit: () => void;
  onNewSale?: () => void;
}) {
  const { can } = usePermissions();
  const canManage = can("action.customer.manage");
  const canCollect = can("action.customer.collect");
  const toast = useToast();
  const collectForm = useFormValidation();
  const openingForm = useFormValidation();
  const [tab, setTab] = useState<Tab>(canCollect ? "statement" : "sales");
  const [summary, setSummary] = useState<Summary | null>(null);
  const [statement, setStatement] = useState<CustomerStatement | null>(null);
  const [summaryError, setSummaryError] = useState("");
  const [statementError, setStatementError] = useState("");
  const [loading, setLoading] = useState(false);
  const [revision, setRevision] = useState(0);
  const [statementStatus, setStatementStatus] = useState<"all" | "paid" | "unpaid">("all");
  const [statementFrom, setStatementFrom] = useState("");
  const [statementTo, setStatementTo] = useState("");
  const [collectOpen, setCollectOpen] = useState(false);
  const [collectAmount, setCollectAmount] = useState("");
  const [collectNote, setCollectNote] = useState("");
  const [collectPlan, setCollectPlan] = useState<Allocation[] | null>(null);
  const [collectBusy, setCollectBusy] = useState(false);
  const [lastCollectionId, setLastCollectionId] = useState<number | null>(null);
  const [openingOpen, setOpeningOpen] = useState(false);
  const [openingDate, setOpeningDate] = useState("");
  const [openingTotal, setOpeningTotal] = useState("");
  const [openingNote, setOpeningNote] = useState("");
  const [openingBusy, setOpeningBusy] = useState(false);

  const statementQuery = [
    `status=${statementStatus}`,
    statementFrom ? `date_from=${statementFrom}` : "",
    statementTo ? `date_to=${statementTo}` : "",
  ]
    .filter(Boolean)
    .join("&");

  const reloadSummary = useCallback(async () => {
    setSummaryError("");
    try {
      setSummary(await apiParsed(`/customers/${customer.id}/summary`, customerSummarySchema));
    } catch (error) {
      setSummaryError(errorText(error));
    }
  }, [customer.id]);

  const reloadStatement = useCallback(async () => {
    if (!canCollect) return;
    setStatementError("");
    setLoading(true);
    try {
      setStatement(
        await apiParsed(
          `/customers/${customer.id}/statement?${statementQuery}`,
          customerStatementSchema,
        ),
      );
    } catch (error) {
      setStatementError(errorText(error));
    } finally {
      setLoading(false);
    }
  }, [canCollect, customer.id, statementQuery]);

  useEffect(() => {
    void reloadSummary();
  }, [reloadSummary, revision]);

  useEffect(() => {
    if (!canCollect) return;
    void reloadStatement();
  }, [canCollect, reloadStatement, revision]);

  function openCollect() {
    setCollectAmount("");
    setCollectNote("");
    setCollectPlan(null);
    setLastCollectionId(null);
    collectForm.setErrors([]);
    setCollectOpen(true);
  }

  async function previewCollect() {
    const amount = egpToPiasters(collectAmount);
    const body = {
      amount: amount ?? 0,
      note: collectNote.trim() || undefined,
      dry_run: true,
    };
    const local: FormError[] =
      !amount || amount <= 0
        ? [{ fieldId: "collectAmount", label: "المبلغ", message: "أدخل المبلغ الذي تريد استلامه" }]
        : [];
    const errs = collectForm.validate(COLLECT_SPECS, customerPaymentCreateSchema, body, local);
    if (errs.length) {
      collectForm.focusFirst();
      return;
    }
    setCollectBusy(true);
    setCollectPlan(null);
    try {
      const result = await api<CustomerPaymentResult>(
        `/customers/${customer.id}/collections`,
        { method: "POST", body },
      );
      setCollectPlan(result.allocations);
    } catch (error) {
      if (error instanceof ApiRequestError)
        collectForm.setErrors(serverErrorsToFormErrors(error, COLLECT_SPECS));
      toast.toast({ kind: "error", title: "تعذر حساب التحصيل", message: errorText(error) });
    } finally {
      setCollectBusy(false);
    }
  }

  async function commitCollect() {
    if (!collectPlan) {
      collectForm.setErrors([
        { fieldId: "collectAmount", label: "المبلغ", message: "احسب التحصيل أولاً" },
      ]);
      collectForm.focusFirst();
      return;
    }
    const amount = collectPlan.reduce((sum, row) => sum + row.amount, 0);
    setCollectBusy(true);
    try {
      const result = await api<CustomerPaymentResult>(
        `/customers/${customer.id}/collections`,
        {
          method: "POST",
          body: {
            amount,
            note: collectNote.trim() || undefined,
            expected_allocations: collectPlan.map(({ doc_id, doc_type, amount: part }) => ({
              doc_type,
              doc_id,
              amount: part,
            })),
          },
        },
      );
      setLastCollectionId(result.transaction_id ?? null);
      setCollectPlan(null);
      setCollectAmount("");
      setCollectNote("");
      setCollectOpen(false);
      toast.toast({ kind: "success", title: "تم استلام الدفعة", message: "" });
      setRevision((value) => value + 1);
    } catch (error) {
      if (error instanceof ApiRequestError) {
        collectForm.setErrors(serverErrorsToFormErrors(error, COLLECT_SPECS));
        if (error.code === "CUSTOMER_PAYMENT_PLAN_MISMATCH") {
          setCollectPlan(null);
          void reloadSummary();
          void reloadStatement();
        }
      }
      toast.toast({ kind: "error", title: "تعذر استلام الدفعة", message: errorText(error) });
    } finally {
      setCollectBusy(false);
    }
  }

  async function printCollection() {
    if (lastCollectionId === null) return;
    try {
      await api(
        `/print/customers/${customer.id}/collections/${lastCollectionId}`,
        { method: "POST" },
      );
      toast.toast({ kind: "success", title: "تم إرسال إيصال التحصيل للطابعة", message: "" });
    } catch (error) {
      toast.toast({ kind: "error", title: "تعذرت الطباعة", message: errorText(error) });
    }
  }

  function openOpening() {
    setOpeningDate("");
    setOpeningTotal("");
    setOpeningNote("");
    openingForm.setErrors([]);
    setOpeningOpen(true);
  }

  async function saveOpening() {
    const total = egpToPiasters(openingTotal);
    const body = {
      opening_date: openingDate,
      total: total ?? 0,
      notes: openingNote.trim() || undefined,
    };
    const errs = openingForm.validate(OPENING_SPECS, customerOpeningCreateSchema, body);
    if (errs.length) {
      openingForm.focusFirst();
      return;
    }
    setOpeningBusy(true);
    try {
      await api(`/customers/${customer.id}/opening`, { method: "POST", body });
      setOpeningOpen(false);
      setOpeningDate("");
      setOpeningTotal("");
      setOpeningNote("");
      toast.toast({ kind: "success", title: "تم تسجيل الرصيد الافتتاحي", message: "" });
      setRevision((value) => value + 1);
    } catch (error) {
      if (error instanceof ApiRequestError)
        openingForm.setErrors(serverErrorsToFormErrors(error, OPENING_SPECS));
      toast.toast({ kind: "error", title: "تعذر تسجيل الرصيد", message: errorText(error) });
    } finally {
      setOpeningBusy(false);
    }
  }

  const stats = summary?.stats;
  const remaining = stats?.remaining ?? statement?.total_remaining ?? customer.remaining;
  const documents = statement?.documents ?? [];
  const salesDocs = documents.filter((doc) => doc.doc_type === "sales_invoice");
  const openingDocs = documents.filter((doc) => doc.doc_type === "customer_opening");
  const lines = statement?.lines ?? [];

  return (
    <div className="space-y-6" data-testid="customer-details">
      <div className="sticky -top-8 z-20 -mx-8 -mt-8 flex flex-wrap items-start justify-between gap-4 border-b border-slate-200 bg-surface px-8 pb-4 pt-8">
        <div className="min-w-0">
          <h1 className="truncate text-2xl font-bold text-slate-900">{customer.name}</h1>
          <div className="mt-1 flex flex-wrap gap-x-5 gap-y-1 text-sm text-slate-600">
            {customer.phone && <span>الهاتف: <bdi dir="ltr">{digits(customer.phone)}</bdi></span>}
            <span>{customer.is_active === 0 ? "معطل" : "نشط"}</span>
            {customer.notes && <span>{customer.notes}</span>}
          </div>
        </div>
        <div className="flex shrink-0 flex-wrap gap-2">
          {onNewSale && customer.is_active !== 0 && (
            <IconButton
              type="button"
              icon={FilePlus2}
              label="فاتورة بيع جديدة"
              variant="success"
              onClick={onNewSale}
            />
          )}
          {canManage && (
            <IconButton type="button" icon={Pencil} label="تعديل" onClick={onEdit} />
          )}
          <IconButton type="button" icon={ArrowRight} label="رجوع للعملاء" onClick={onBack} />
        </div>
      </div>

      {summaryError && (
        <div role="alert" className="rounded-xl border border-red-200 bg-red-50 p-4 text-red-800">
          <p className="font-semibold">تعذّر تحميل ملخص العميل</p>
          <p className="mt-1 text-sm">{summaryError}</p>
          <Button type="button" variant="ghost" className="mt-3 h-9 px-3 text-sm" onClick={() => void reloadSummary()}>
            إعادة المحاولة
          </Button>
        </div>
      )}

      <Card>
        <div className="grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-5">
          <StatCard
            label="باقي عليه"
            tone={remaining > 0 ? "payable" : "default"}
            value={stats ? <Money value={remaining} tone="inherit" /> : "—"}
            action={
              canCollect && remaining > 0 ? (
                <Button type="button" variant="success" className="h-9 px-3 text-sm" onClick={openCollect}>
                  استلم دفعة
                </Button>
              ) : undefined
            }
          />
          <StatCard label="إجمالي المبيع" value={stats ? <Money value={stats.sales_total} tone="inherit" /> : "—"} />
          <StatCard label="الرصيد الافتتاحي" value={stats ? <Money value={stats.openings_total} tone="inherit" /> : "—"} />
          <StatCard label="استُلم من قبله" value={stats ? <Money value={stats.collected} tone="inherit" /> : "—"} />
          <StatCard
            label="حد الدين"
            value={
              !stats
                ? "—"
                : creditLimitMode(stats.credit_limit) === "unlimited"
                  ? "بدون حد"
                  : creditLimitMode(stats.credit_limit) === "blocked"
                    ? "ممنوع الآجل"
                    : <Money value={stats.credit_limit!} tone="inherit" />
            }
          />
        </div>
        {canManage && stats && stats.opening_count === 0 && (
          <div className="mt-4 flex flex-wrap items-center justify-between gap-3 rounded-xl bg-slate-50 p-3 text-sm">
            <span className="text-slate-600">لو كان له رصيد قبل النظام، سجّله مرة واحدة فقط.</span>
            <Button type="button" className="h-9 px-3 text-sm" onClick={openOpening}>
              تسجيل رصيد افتتاحي
            </Button>
          </div>
        )}
        {lastCollectionId !== null && (
          <div className="mt-4 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-emerald-200 bg-emerald-50 p-3 text-sm text-emerald-800">
            <span className="font-semibold">تم استلام الدفعة. يمكنك طباعة الإيصال الآن.</span>
            <Button type="button" variant="success" className="h-9 px-3 text-sm" onClick={() => void printCollection()}>
              <Printer className="ml-2 inline h-4 w-4" aria-hidden="true" />
              طباعة إيصال التحصيل
            </Button>
          </div>
        )}
      </Card>

      {!canCollect ? (
        <Card className="p-6 text-center text-slate-600">
          لا تملك صلاحية كشف حساب العملاء.
        </Card>
      ) : (
        <>
          <div className="flex flex-wrap gap-2">
            {TABS.map((item) => (
              <Button
                key={item.key}
                type="button"
                variant={tab === item.key ? "primary" : "ghost"}
                className="h-10 px-4 text-sm"
                onClick={() => setTab(item.key)}
              >
                {item.label}
              </Button>
            ))}
          </div>

          {tab === "statement" && (
            <Card>
              <div className="mb-4 flex flex-wrap items-end gap-2">
                <Field label="الحالة">
                  <Select
                    aria-label="حالة السداد"
                    value={statementStatus}
                    onChange={(event) => setStatementStatus(event.target.value as "all" | "paid" | "unpaid")}
                  >
                    <option value="all">الكل</option>
                    <option value="paid">مسدد</option>
                    <option value="unpaid">غير مسدد</option>
                  </Select>
                </Field>
                <Field label="من تاريخ">
                  <Input type="date" aria-label="من تاريخ الحساب" value={statementFrom} onChange={(event) => setStatementFrom(event.target.value)} />
                </Field>
                <Field label="إلى تاريخ">
                  <Input type="date" aria-label="إلى تاريخ الحساب" value={statementTo} onChange={(event) => setStatementTo(event.target.value)} />
                </Field>
              </div>
              {statementError && (
                <div role="alert" className="mb-3 rounded-xl border border-red-200 bg-red-50 p-4 text-red-800">
                  <p className="font-semibold">تعذّر تحميل كشف الحساب</p>
                  <p className="mt-1 text-sm">{statementError}</p>
                  <Button type="button" variant="ghost" className="mt-3 h-9 px-3 text-sm" onClick={() => void reloadStatement()}>
                    إعادة المحاولة
                  </Button>
                </div>
              )}
              <TabState loading={loading} error="" empty={!statement || lines.length === 0}>
                <Table>
                  <thead>
                    <tr>
                      <th className="p-3">التاريخ</th>
                      <th className="p-3">البيان</th>
                      <th className="p-3">المبلغ</th>
                      <th className="p-3">الطريقة</th>
                      <th className="p-3">الحالة</th>
                      <th className="p-3">الباقي بعده</th>
                    </tr>
                  </thead>
                  <tbody>
                    {lines.map((line) => (
                      <tr key={line.key} className="border-t border-slate-100" data-testid={`customer-statement-${line.key}`}>
                        <td className="p-3">{arabicDateTime(line.at, line.date)}</td>
                        <td className="p-3 font-semibold">
                          {lineTitle(line)}
                          {line.type === "return" && line.refund_amount !== undefined && (
                            <span className="mt-1 block text-xs text-slate-500">
                              خصم من الباقي {formatAmount(line.debt_reduction ?? 0)} · استرداد {formatAmount(line.refund_amount)}
                            </span>
                          )}
                          {line.note && <span className="mt-1 block text-xs text-slate-500">{line.note}</span>}
                        </td>
                        <td className="p-3">
                          <Money
                            value={Math.abs(line.amount)}
                            tone={line.type === "payment" || line.type === "return" ? "success" : "payable"}
                          />
                        </td>
                        <td className="p-3">{lineMethod(line)}</td>
                        <td className="p-3">{line.status === "paid" ? "مسدد" : "عليه باقي"}</td>
                        <td className="p-3"><Money value={line.balance_after} tone="inherit" /></td>
                      </tr>
                    ))}
                  </tbody>
                </Table>
              </TabState>
            </Card>
          )}

          {(tab === "sales" || tab === "openings") && (
            <Card>
              <TabState
                loading={loading}
                error={statementError}
                empty={(tab === "sales" ? salesDocs : openingDocs).length === 0}
              >
                <Table>
                  <thead>
                    <tr>
                      <th className="p-3">البيان</th>
                      <th className="p-3">التاريخ</th>
                      <th className="p-3">الإجمالي</th>
                      <th className="p-3">المُستلم</th>
                      <th className="p-3">المرتجع</th>
                      <th className="p-3">باقي عليه</th>
                    </tr>
                  </thead>
                  <tbody>
                    {(tab === "sales" ? salesDocs : openingDocs).map((doc: DocumentRow) => (
                      <tr key={`${doc.doc_type}-${doc.id}`} className="border-t border-slate-100">
                        <td className="p-3 font-semibold">
                          {customerDocumentLabel(doc.doc_type)} #{digits(doc.number)}
                        </td>
                        <td className="p-3"><bdi dir="ltr">{arabicDate(doc.date)}</bdi></td>
                        <td className="p-3"><Money value={doc.total} tone="inherit" /></td>
                        <td className="p-3"><Money value={doc.paid} tone="success" /></td>
                        <td className="p-3"><Money value={doc.returned} tone="inherit" /></td>
                        <td className="p-3"><Money value={doc.remaining} tone={doc.remaining > 0 ? "payable" : "success"} /></td>
                      </tr>
                    ))}
                  </tbody>
                </Table>
              </TabState>
            </Card>
          )}
        </>
      )}

      <Modal
        open={collectOpen && canCollect}
        title="استلم دفعة"
        subtitle="وزّع المبلغ على أقدم ما عليه، ثم اعتمد الاستلام."
        size="md"
        mode="form"
        onClose={() => {
          setCollectOpen(false);
          setCollectPlan(null);
          collectForm.setErrors([]);
        }}
        footer={
          <div className="flex flex-wrap gap-2">
            <Button type="button" variant="success" disabled={collectBusy} onClick={() => void previewCollect()}>
              {collectBusy ? "جاري التحقق…" : "احسب التوزيع"}
            </Button>
            {collectPlan && (
              <Button type="button" disabled={collectBusy} onClick={() => void commitCollect()}>
                تأكيد الاستلام
              </Button>
            )}
            <Button
              type="button"
              variant="ghost"
              onClick={() => {
                setCollectOpen(false);
                setCollectPlan(null);
                collectForm.setErrors([]);
              }}
            >
              إلغاء
            </Button>
          </div>
        }
      >
        <div className="space-y-3">
          <ErrorSummary form={collectForm} />
          <div className="grid gap-3 md:grid-cols-2">
            <FormField id="collectAmount" label="المبلغ (ج.م)" form={collectForm}>
              <Input inputMode="decimal" dir="ltr" value={collectAmount} onChange={(event) => setCollectAmount(event.target.value)} />
            </FormField>
            <FormField id="collectNote" label="ملاحظة (اختياري)" form={collectForm}>
              <Input maxLength={300} value={collectNote} onChange={(event) => setCollectNote(event.target.value)} />
            </FormField>
          </div>
          {collectPlan && (
            <div className="space-y-2 rounded-xl border border-slate-200 bg-white p-3">
              <div className="font-semibold">التوزيع المتوقع:</div>
              <ul className="space-y-1">
                {collectPlan.map((row, index) => (
                  <li key={`${row.doc_type}-${row.doc_id}-${index}`} className="flex justify-between gap-3">
                    <span>
                      {customerDocumentLabel(row.doc_type)} #{digits(row.number)} — {arabicDate(row.date)}
                    </span>
                    <strong><Money value={row.amount} /></strong>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </div>
      </Modal>

      <Modal
        open={openingOpen && canManage}
        title="تسجيل رصيد افتتاحي"
        subtitle="رصيد مديونية فقط، دون أي حركة نقدية. يُسجّل مرة واحدة."
        size="md"
        mode="form"
        onClose={() => {
          setOpeningOpen(false);
          openingForm.setErrors([]);
        }}
        footer={
          <div className="flex flex-wrap gap-2">
            <Button type="button" variant="success" disabled={openingBusy} onClick={() => void saveOpening()}>
              {openingBusy ? "جاري الحفظ…" : "حفظ الرصيد"}
            </Button>
            <Button type="button" variant="ghost" onClick={() => setOpeningOpen(false)}>
              إلغاء
            </Button>
          </div>
        }
      >
        <div className="space-y-3">
          <ErrorSummary form={openingForm} />
          <div className="grid gap-3 md:grid-cols-2">
            <FormField id="openingDate" label="تاريخ الرصيد" form={openingForm}>
              <Input type="date" value={openingDate} onChange={(event) => setOpeningDate(event.target.value)} />
            </FormField>
            <FormField id="openingTotal" label="المبلغ (ج.م)" form={openingForm}>
              <Input inputMode="decimal" dir="ltr" value={openingTotal} onChange={(event) => setOpeningTotal(event.target.value)} />
            </FormField>
          </div>
          <FormField id="openingNote" label="ملاحظة (اختياري)" form={openingForm}>
            <Input maxLength={300} value={openingNote} onChange={(event) => setOpeningNote(event.target.value)} />
          </FormField>
        </div>
      </Modal>
    </div>
  );
}
