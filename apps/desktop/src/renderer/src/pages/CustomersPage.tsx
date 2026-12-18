import {
  useCallback,
  useEffect,
  useState,
  type ChangeEvent,
  type FormEvent,
} from "react";
import { Users } from "lucide-react";
import {
  customerCreateSchema,
  customerUpdateSchema,
  egpToPiasters,
} from "@cashier/shared";
import { api, ApiRequestError } from "../lib/api";
import {
  creditLimitMode,
  type CreditLimitMode,
  type CustomerView,
  type SaleCustomer,
} from "../lib/customers";
import { usePermissions } from "../lib/usePermissions";
import { PageHeader } from "../components/PageHeader";
import { CustomerDetails } from "./CustomerDetails";
import { ErrorSummary } from "../components/forms/ErrorSummary";
import { FormField } from "../components/forms/FormField";
import { serverErrorsToFormErrors } from "../components/forms/serverErrors";
import { useFormValidation, type FieldSpec, type FormError } from "../components/forms/useFormValidation";
import {
  ActionMenu,
  Button,
  Card,
  Field,
  Input,
  Money,
  Select,
  StatCard,
  Table,
  arabicDate,
  formatCount,
} from "../components/ui";
import { PhoneNumber, WhatsAppAction } from "../components/PhoneNumber";

type Status = "active" | "inactive" | "all";
type CustomerPage = { items: CustomerView[]; page: number; page_size: number; total: number };
const PAGE_SIZE = 20;
type FormState = {
  name: string;
  phone: string;
  notes: string;
  creditMode: CreditLimitMode;
  creditLimit: string;
};
const EMPTY: FormState = {
  name: "",
  phone: "",
  notes: "",
  creditMode: "unlimited",
  creditLimit: "",
};
const FORM_SPECS: FieldSpec[] = [
  { id: "customerName", label: "اسم العميل", path: "name" },
  { id: "customerPhone", label: "الهاتف", path: "phone" },
  { id: "customerNotes", label: "ملاحظات", path: "notes" },
  { id: "customerCreditMode", label: "حد الآجل", path: "credit_limit" },
  { id: "customerCreditLimit", label: "الحد (ج.م)", path: "credit_limit" },
];

const digits = formatCount;

function errorText(error: unknown): string {
  if (error instanceof ApiRequestError) return error.messageAr;
  if (error instanceof Error && error.name === "ZodError")
    return "الرد القادم من السيرفر غير مطابق للصيغة المتوقعة";
  return "حدث خطأ غير متوقع";
}

export function CustomersPage({
  onNewSale,
  focusCustomerId,
  onFocusUsed,
}: {
  onNewSale?: (customer: SaleCustomer) => void;
  focusCustomerId?: number | null;
  onFocusUsed?: () => void;
} = {}) {
  const { can } = usePermissions();
  const canView = can("page.customers");
  const canManage = can("action.customer.manage");
  const form = useFormValidation();
  const [items, setItems] = useState<CustomerView[]>([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [search, setSearch] = useState("");
  const [status, setStatus] = useState<Status>("active");
  const [dueOnly, setDueOnly] = useState(false);
  const [loading, setLoading] = useState(false);
  const [message, setMessage] = useState("");
  const [formState, setFormState] = useState<FormState | null>(null);
  const [editingId, setEditingId] = useState<number | null>(null);
  const [saving, setSaving] = useState(false);
  const [toggling, setToggling] = useState<CustomerView | null>(null);
  const [reason, setReason] = useState("");
  const [selected, setSelected] = useState<CustomerView | null>(null);

  useEffect(() => {
    if (focusCustomerId == null || items.length === 0) return;
    const match = items.find((customer) => customer.id === focusCustomerId);
    if (!match) return;
    setSelected(match);
    onFocusUsed?.();
  }, [focusCustomerId, items, onFocusUsed]);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const q = search.trim();
      if (!q) {
        const query = new URLSearchParams({
          search,
          status,
          page: String(page),
          page_size: String(PAGE_SIZE),
        });
        if (dueOnly) query.set("due_only", "1");
        const result = await api<CustomerPage>(`/customers?${query}`);
        setItems(result.items);
        setTotal(result.total);
        return;
      }
      const result = await api<{ items: Array<{ data?: Record<string, unknown> }> }>(
        `/search?q=${encodeURIComponent(q)}&types=customer&limit=50`,
      );
      let items = result.items
        .map((item) => item.data as CustomerView | undefined)
        .filter(Boolean) as CustomerView[];
      if (status !== "all")
        items = items.filter((c) => (status === "active" ? c.is_active !== 0 : c.is_active === 0));
      if (dueOnly) items = items.filter((c) => c.remaining > 0);
      const paged = items.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE);
      setItems(paged);
      setTotal(items.length);
      setMessage("");
    } catch (error) {
      setMessage(errorText(error));
    } finally {
      setLoading(false);
    }
  }, [search, status, dueOnly, page]);

  useEffect(() => {
    if (!canView) {
      setItems([]);
      setFormState(null);
      setToggling(null);
      return;
    }
    const timer = window.setTimeout(() => void load(), 250);
    return () => window.clearTimeout(timer);
  }, [canView, load]);

  const setField =
    (key: keyof FormState) => (event: ChangeEvent<HTMLInputElement>) =>
      setFormState((current) =>
        current ? { ...current, [key]: event.target.value } : current,
      );

  function openAdd() {
    if (!canManage) return;
    setEditingId(null);
    setFormState({ ...EMPTY });
    setToggling(null);
    form.setErrors([]);
    setMessage("");
  }

  function openEdit(customer: CustomerView) {
    if (!canManage) return;
    setEditingId(customer.id);
    setFormState({
      name: customer.name,
      phone: customer.phone ?? "",
      notes: customer.notes ?? "",
      creditMode: creditLimitMode(customer.credit_limit),
      creditLimit:
        customer.credit_limit && customer.credit_limit > 0
          ? formatCount(customer.credit_limit / 100).replace(/,/g, "")
          : "",
    });
    setToggling(null);
    form.setErrors([]);
    setMessage("");
  }

  function openToggle(customer: CustomerView) {
    if (!canManage) return;
    setToggling(customer);
    setReason("");
    setFormState(null);
    form.setErrors([]);
    setMessage("");
  }

  async function save(event: FormEvent) {
    event.preventDefault();
    if (!canManage || !formState || saving) return;
    const rawLimit = formState.creditLimit.trim();
    const parsedLimit = rawLimit ? egpToPiasters(rawLimit) : null;
    const limit =
      formState.creditMode === "unlimited"
        ? null
        : formState.creditMode === "blocked"
          ? 0
          : parsedLimit;
    const local: FormError[] =
      formState.creditMode === "limit" && (parsedLimit === null || parsedLimit <= 0)
        ? [{ fieldId: "customerCreditLimit", label: "الحد", message: "اكتب حدًا أكبر من صفر" }]
        : [];
    const body = {
      name: formState.name,
      phone: formState.phone.trim() || undefined,
      notes: formState.notes.trim() || undefined,
      credit_limit: limit,
    };
    const errs = form.validate(
      FORM_SPECS,
      editingId === null ? customerCreateSchema : customerUpdateSchema,
      body,
      local,
    );
    if (errs.length) {
      form.focusFirst();
      return;
    }
    setSaving(true);
    setMessage("");
    try {
      await (editingId === null
        ? api<CustomerView>("/customers", { method: "POST", body })
        : api<CustomerView>(`/customers/${editingId}`, {
            method: "PATCH",
            body,
          }));
      setFormState(null);
      setEditingId(null);
      form.setErrors([]);
      await load();
    } catch (error) {
      setMessage(errorText(error));
      if (error instanceof ApiRequestError)
        form.setErrors(serverErrorsToFormErrors(error, FORM_SPECS));
    } finally {
      setSaving(false);
    }
  }

  async function confirmToggle() {
    if (!canManage || !toggling || saving) return;
    const target = toggling;
    setSaving(true);
    setMessage("");
    try {
      await api<CustomerView>(`/customers/${target.id}/status`, {
        method: "PATCH",
        body: {
          is_active: target.is_active !== 1,
          reason: reason.trim() || undefined,
        },
      });
      setToggling(null);
      setReason("");
      await load();
    } catch (error) {
      setMessage(errorText(error));
    } finally {
      setSaving(false);
    }
  }

  const activeCount = items.filter((customer) => customer.is_active !== 0).length;
  const totalDue = items.reduce((sum, customer) => sum + customer.remaining, 0);
  const dueCount = items.filter((customer) => customer.remaining > 0).length;
  const pages = Math.max(1, Math.ceil(total / PAGE_SIZE));

  if (!canView)
    return (
      <div className="space-y-6">
        <PageHeader icon={Users} title="العملاء" subtitle="باقي العملاء وحساباتهم" />
        <Card className="p-6 text-center text-slate-600">
          لا تملك صلاحية عرض العملاء.
        </Card>
      </div>
    );

  if (selected)
    return (
      <CustomerDetails
        customer={selected}
        onBack={() => setSelected(null)}
        onEdit={() => {
          setSelected(null);
          openEdit(selected);
        }}
        onNewSale={
          onNewSale
            ? () =>
                onNewSale({
                  id: selected.id,
                  name: selected.name,
                  phone: selected.phone,
                  credit_limit: selected.credit_limit,
                  remaining: selected.remaining,
                })
            : undefined
        }
      />
    );

  return (
    <div className="space-y-6" data-testid="customers-list">
      <PageHeader
        icon={Users}
        title="العملاء"
        subtitle="أسماء العملاء وباقيهم، وسداد ما عليهم"
        action={canManage ? <Button onClick={openAdd}>إضافة عميل</Button> : undefined}
      />

      {message && (
        <div role="alert" className="rounded-xl border border-red-200 bg-red-50 p-3 text-sm text-red-700">
          {message}
        </div>
      )}

      <div className="grid grid-cols-1 gap-3 md:grid-cols-3">
        <StatCard compact label="العملاء النشطون" value={digits(activeCount)} />
        <StatCard compact
          label="إجمالي باقي عليهم"
          tone={totalDue > 0 ? "payable" : "default"}
          value={<Money compact value={totalDue} tone="inherit" />}
        />
        <StatCard compact label="عملاء عليهم باقي" value={digits(dueCount)} />
      </div>

      {formState && (
        <Card>
          <form onSubmit={(event) => void save(event)} className="space-y-4">
            <h2 className="text-lg font-bold text-slate-900">
              {editingId === null ? "إضافة عميل" : "تعديل عميل"}
            </h2>
            <ErrorSummary form={form} />
            <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
              <FormField id="customerName" label="اسم العميل *" form={form}>
                <Input required maxLength={160} value={formState.name} onChange={setField("name")} />
              </FormField>
              <FormField id="customerPhone" label="الهاتف" form={form} action={<WhatsAppAction value={formState.phone} />}>
                <Input dir="ltr" inputMode="tel" maxLength={40} value={formState.phone} onChange={setField("phone")} />
              </FormField>
              <FormField id="customerCreditMode" label="حد الآجل" form={form}>
                <Select
                  value={formState.creditMode}
                  onChange={(event) =>
                    setFormState((current) =>
                      current
                        ? { ...current, creditMode: event.target.value as CreditLimitMode }
                        : current,
                    )
                  }
                >
                  <option value="unlimited">بدون حد</option>
                  <option value="blocked">ممنوع الآجل</option>
                  <option value="limit">حد معيّن</option>
                </Select>
              </FormField>
              {formState.creditMode === "limit" && (
                <FormField id="customerCreditLimit" label="أقصى باقي مسموح (ج.م)" form={form}>
                  <Input
                    inputMode="decimal"
                    dir="ltr"
                    value={formState.creditLimit}
                    onChange={setField("creditLimit")}
                    placeholder="مثال: 5000"
                  />
                </FormField>
              )}
              <FormField id="customerNotes" label="ملاحظات" form={form}>
                <Input maxLength={500} value={formState.notes} onChange={setField("notes")} />
              </FormField>
            </div>
            <div className="flex gap-2">
              <Button type="submit" variant="success" disabled={saving}>
                {saving ? "جاري الحفظ…" : "حفظ"}
              </Button>
              <Button
                type="button"
                variant="ghost"
                onClick={() => {
                  setFormState(null);
                  setEditingId(null);
                  form.setErrors([]);
                }}
              >
                إلغاء
              </Button>
            </div>
          </form>
        </Card>
      )}

      {toggling && (
        <div className="space-y-3 rounded-2xl border border-amber-200 bg-amber-50 p-5">
          <div className="font-semibold text-slate-900">
            {toggling.is_active === 1 ? "تعطيل العميل" : "تفعيل العميل"}: {toggling.name}
          </div>
          {toggling.is_active === 1 && (
            <p className="text-sm text-slate-600">
              العميل المعطل لا يظهر في اختيار العملاء داخل فواتير البيع الجديدة، وتظل فواتيره القديمة كما هي.
            </p>
          )}
          <Field label="السبب (اختياري)">
            <Input maxLength={300} value={reason} onChange={(event) => setReason(event.target.value)} />
          </Field>
          <div className="flex gap-2">
            <Button type="button" variant="success" disabled={saving} onClick={() => void confirmToggle()}>
              {saving
                ? "جاري الحفظ…"
                : toggling.is_active === 1
                  ? "تأكيد التعطيل"
                  : "تأكيد التفعيل"}
            </Button>
            <Button type="button" variant="ghost" onClick={() => setToggling(null)}>
              إلغاء
            </Button>
          </div>
        </div>
      )}

      <Card>
        <div className="mb-4 flex flex-wrap items-end gap-3">
          <Field label="بحث">
            <Input
              placeholder="الاسم أو الهاتف"
              value={search}
              onChange={(event) => {
                setSearch(event.target.value);
                setPage(1);
              }}
            />
          </Field>
          <Field label="الحالة">
            <Select
              value={status}
              onChange={(event) => {
                setStatus(event.target.value as Status);
                setPage(1);
              }}
            >
              <option value="active">نشط</option>
              <option value="inactive">معطل</option>
              <option value="all">الكل</option>
            </Select>
          </Field>
          <label className="flex h-10 items-center gap-2 text-sm text-slate-700">
            <input
              type="checkbox"
              className="h-4 w-4 rounded border-slate-300 text-brand focus:ring-brand"
              checked={dueOnly}
              onChange={(event) => {
                setDueOnly(event.target.checked);
                setPage(1);
              }}
            />
            عليهم باقي فقط
          </label>
        </div>
        <Table>
          <thead>
            <tr>
              <th className="p-3">العميل</th>
              <th className="p-3">الهاتف</th>
              <th className="p-3">باقي عليه</th>
              <th className="p-3">أقدم مستند</th>
              <th className="p-3">عدد المستندات</th>
              <th className="p-3">الإجراء</th>
            </tr>
          </thead>
          <tbody>
            {items.length === 0 && (
              <tr>
                <td colSpan={6} className="p-6 text-center text-slate-500">
                  {loading ? "جاري التحميل…" : "لا يوجد عملاء مطابقون"}
                </td>
              </tr>
            )}
            {items.map((customer) => (
              <tr
                key={customer.id}
                className="cursor-pointer border-t border-slate-100 hover:bg-slate-50"
                onClick={() => setSelected(customer)}
              >
                <td className="p-3">
                  <button
                    type="button"
                    className="font-semibold text-brand hover:underline"
                    onClick={() => setSelected(customer)}
                  >
                    {customer.name}
                  </button>
                  <div className="text-xs text-slate-500">
                    {customer.is_active === 0 ? "معطل" : "نشط"}
                    {customer.notes ? ` · ${customer.notes}` : ""}
                  </div>
                  <div className="text-xs text-slate-500">
                    {creditLimitMode(customer.credit_limit) === "unlimited"
                      ? "بدون حد للآجل"
                      : creditLimitMode(customer.credit_limit) === "blocked"
                        ? "ممنوع الآجل"
                        : (
                            <>
                              حد الدين: <Money value={customer.credit_limit!} tone="inherit" />
                            </>
                          )}
                  </div>
                </td>
                <td className="p-3">
                  <PhoneNumber value={customer.phone} />
                </td>
                <td className="p-3">
                  <Money value={customer.remaining} tone={customer.remaining > 0 ? "payable" : "success"} />
                </td>
                <td className="p-3">
                  {customer.oldest_doc_date ? arabicDate(customer.oldest_doc_date) : "—"}
                </td>
                <td className="p-3">{digits(customer.document_count ?? 0)}</td>
                <td className="p-3" onClick={(event) => event.stopPropagation()}>
                  {canManage ? (
                    <ActionMenu
                      label={`خيارات ${customer.name}`}
                      items={[
                        { label: "تعديل", onSelect: () => openEdit(customer) },
                        {
                          label: customer.is_active === 0 ? "تفعيل" : "تعطيل",
                          danger: customer.is_active !== 0,
                          onSelect: () => openToggle(customer),
                        },
                      ]}
                    />
                  ) : (
                    <Button
                      type="button"
                      variant="ghost"
                      className="h-9 px-3 text-sm"
                      onClick={() => setSelected(customer)}
                    >
                      كشف الحساب
                    </Button>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </Table>
        <div className="mt-4 flex flex-wrap items-center justify-between gap-2 text-sm">
          <span>إجمالي النتائج: {digits(total)}</span>
          <div className="flex items-center gap-2">
            <Button variant="ghost" className="h-9 px-3" disabled={page <= 1} onClick={() => setPage(page - 1)}>
              السابق
            </Button>
            <span>صفحة {digits(page)} من {digits(pages)}</span>
            <Button variant="ghost" className="h-9 px-3" disabled={page >= pages} onClick={() => setPage(page + 1)}>
              التالي
            </Button>
          </div>
        </div>
      </Card>
    </div>
  );
}
