import {
  useCallback,
  useEffect,
  useState,
  type ChangeEvent,
  type FormEvent,
} from "react";
import { Truck } from "lucide-react";
import { SUPPLIER_CATEGORIES } from "@cashier/shared";
import { api, ApiRequestError } from "../lib/api";
import { usePermissions } from "../lib/usePermissions";
import { PageHeader } from "../components/PageHeader";
import { SupplierDetails } from "./SupplierDetails";
import { Button, Card, Field, Input, Select, Table } from "../components/ui";

type SupplierCategory = (typeof SUPPLIER_CATEGORIES)[number];
type Supplier = {
  id: number;
  name: string;
  phone: string | null;
  address: string | null;
  business: string | null;
  notes: string | null;
  categories: string | null;
  is_active: number;
  updated_at: string | null;
};
type Status = "active" | "inactive" | "all";
type FormState = {
  name: string;
  phone: string;
  business: string;
  address: string;
  notes: string;
  categories: SupplierCategory[];
};
const EMPTY: FormState = {
  name: "",
  phone: "",
  business: "",
  address: "",
  notes: "",
  categories: [],
};
const CATEGORY_LABELS: Record<SupplierCategory, string> = {
  phones: "هواتف",
  accessories: "إكسسوارات",
  parts: "قطع غيار",
};
const parseCategories = (value: string | null): SupplierCategory[] =>
  value
    ? (value
        .split(",")
        .filter((part): part is SupplierCategory =>
          SUPPLIER_CATEGORIES.includes(part as SupplierCategory),
        ))
    : [];

function errorText(error: unknown): string {
  return error instanceof ApiRequestError
    ? error.messageAr
    : "حدث خطأ غير متوقع";
}

export function SuppliersPage({
  onNewPurchase,
  focusSupplierId,
  onFocusUsed,
}: {
  onNewPurchase?: (supplierId: number) => void;
  focusSupplierId?: number | null;
  onFocusUsed?: () => void;
} = {}) {
  const { can } = usePermissions();
  const canView = can("page.suppliers");
  const canManage = can("action.supplier.manage");
  const [items, setItems] = useState<Supplier[]>([]);
  const [search, setSearch] = useState("");
  const [status, setStatus] = useState<Status>("all");
  const [category, setCategory] = useState<SupplierCategory | "">("");
  const [loading, setLoading] = useState(false);
  const [message, setMessage] = useState("");
  const [form, setForm] = useState<FormState | null>(null);
  const [editingId, setEditingId] = useState<number | null>(null);
  const [saving, setSaving] = useState(false);
  const [toggling, setToggling] = useState<Supplier | null>(null);
  const [reason, setReason] = useState("");
  const [selected, setSelected] = useState<Supplier | null>(null);

  useEffect(() => {
    if (focusSupplierId == null || items.length === 0) return;
    const match = items.find((s) => s.id === focusSupplierId);
    if (!match) return;
    setSelected(match);
    onFocusUsed?.();
  }, [focusSupplierId, items, onFocusUsed]);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const rows = await api<Supplier[]>(
        `/suppliers?search=${encodeURIComponent(search)}&status=${status}`,
      );
      setItems(rows);
    } catch (error) {
      setMessage(errorText(error));
    } finally {
      setLoading(false);
    }
  }, [search, status]);

  useEffect(() => {
    if (!canView) {
      setItems([]);
      setForm(null);
      setToggling(null);
      return;
    }
    const timer = window.setTimeout(() => void load(), 250);
    return () => window.clearTimeout(timer);
  }, [canView, load]);

  const setField =
    (key: keyof FormState) => (event: ChangeEvent<HTMLInputElement>) =>
      setForm((current) =>
        current ? { ...current, [key]: event.target.value } : current,
      );

  function toggleCategory(value: SupplierCategory, checked: boolean) {
    setForm((current) => {
      if (!current) return current;
      return {
        ...current,
        categories: checked
          ? [...new Set([...current.categories, value])]
          : current.categories.filter((item) => item !== value),
      };
    });
  }

  function openAdd() {
    if (!canManage) return;
    setEditingId(null);
    setForm({ ...EMPTY });
    setToggling(null);
    setMessage("");
  }

  function openEdit(supplier: Supplier) {
    if (!canManage) return;
    setEditingId(supplier.id);
    setForm({
      name: supplier.name,
      phone: supplier.phone ?? "",
      business: supplier.business ?? "",
      address: supplier.address ?? "",
      notes: supplier.notes ?? "",
      categories: parseCategories(supplier.categories),
    });
    setToggling(null);
    setMessage("");
  }

  function openToggle(supplier: Supplier) {
    if (!canManage) return;
    setToggling(supplier);
    setReason("");
    setForm(null);
    setEditingId(null);
    setMessage("");
  }

  async function save(event: FormEvent) {
    event.preventDefault();
    if (!canManage || !form || saving) return;
    setSaving(true);
    setMessage("");
    const body = {
      name: form.name,
      phone: form.phone,
      address: form.address,
      business: form.business,
      notes: form.notes,
      categories: form.categories,
    };
    try {
      await (editingId === null
        ? api<Supplier>("/suppliers", { method: "POST", body })
        : api<Supplier>(`/suppliers/${editingId}`, {
            method: "PATCH",
            body,
          }));
      setForm(null);
      setEditingId(null);
      await load();
    } catch (error) {
      setMessage(errorText(error));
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
      await api<Supplier>(`/suppliers/${target.id}/status`, {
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

  const visibleItems = category
    ? items.filter((supplier) =>
        parseCategories(supplier.categories).includes(category),
      )
    : items;

  if (!canView)
    return (
      <div className="space-y-6">
        <PageHeader
          icon={Truck}
          title="الموردون"
          subtitle="بيانات الموردين"
        />
        <Card className="space-y-4 p-6 text-center text-slate-600">
          لا تملك صلاحية عرض الموردين.
        </Card>
      </div>
    );

  if (selected)
    return (
      <SupplierDetails
        supplier={selected}
        onBack={() => setSelected(null)}
        onNewPurchase={
          onNewPurchase ? () => onNewPurchase(selected.id) : undefined
        }
        onEdit={() => {
          setSelected(null);
          openEdit(selected);
        }}
      />
    );

  return (
    <div className="space-y-6">
      <PageHeader
        icon={Truck}
        title="الموردون"
        subtitle="إدارة بيانات الموردين وتفعيلهم وتعطيلهم"
        action={canManage ? <Button onClick={openAdd}>إضافة مورد</Button> : undefined}
      />

      {message && (
        <div
          role="alert"
          className="rounded-xl border border-red-200 bg-red-50 p-3 text-sm text-red-700"
        >
          {message}
        </div>
      )}

      {form && (
        <Card>
          <form onSubmit={(event) => void save(event)} className="space-y-4">
            <h2 className="text-lg font-bold text-slate-900">
              {editingId === null ? "إضافة مورد" : "تعديل مورد"}
            </h2>
            <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
              <Field label="اسم المورد *">
                <Input
                  required
                  maxLength={160}
                  value={form.name}
                  onChange={setField("name")}
                />
              </Field>
              <Field label="الهاتف">
                <Input
                  maxLength={40}
                  value={form.phone}
                  onChange={setField("phone")}
                />
              </Field>
              <Field label="النشاط (بيشتغل في إيه)">
                <Input
                  maxLength={120}
                  placeholder="مثال: إكسسوارات، قطع غيار، هواتف"
                  value={form.business}
                  onChange={setField("business")}
                />
              </Field>
              <div className="md:col-span-2">
                <Field label="العنوان">
                  <Input
                    maxLength={300}
                    value={form.address}
                    onChange={setField("address")}
                  />
                </Field>
              </div>
              <Field label="ملاحظات">
                <Input
                  maxLength={500}
                  value={form.notes}
                  onChange={setField("notes")}
                />
              </Field>
              <div className="md:col-span-3">
                <div
                  role="group"
                  aria-label="التصنيفات"
                  className="space-y-1.5"
                >
                  <span className="block text-[13px] font-semibold text-slate-600">
                    التصنيفات
                  </span>
                  <div className="flex flex-wrap gap-4 rounded-xl border border-line bg-white px-4 py-3">
                    {SUPPLIER_CATEGORIES.map((value) => (
                      <label
                        key={value}
                        className="flex items-center gap-2 text-sm text-slate-700"
                      >
                        <input
                          type="checkbox"
                          className="h-4 w-4 rounded border-slate-300 text-brand focus:ring-brand"
                          checked={form.categories.includes(value)}
                          onChange={(event) =>
                            toggleCategory(value, event.target.checked)
                          }
                        />
                        {CATEGORY_LABELS[value]}
                      </label>
                    ))}
                  </div>
                </div>
              </div>
            </div>
            <div className="flex gap-2">
              <Button
                type="submit"
                variant="success"
                disabled={saving || !form.name.trim()}
              >
                {saving ? "جاري الحفظ…" : "حفظ"}
              </Button>
              <Button
                type="button"
                variant="ghost"
                onClick={() => {
                  setForm(null);
                  setEditingId(null);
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
            {toggling.is_active === 1 ? "تعطيل المورد" : "تفعيل المورد"}:{" "}
            {toggling.name}
          </div>
          {toggling.is_active === 1 && (
            <p className="text-sm text-slate-600">
              المورد المعطل لا يظهر في اختيار المورد داخل فواتير الشراء الجديدة،
              وتفضل فواتيره القديمة كما هي.
            </p>
          )}
          <Field label="السبب (اختياري)">
            <Input
              maxLength={300}
              value={reason}
              onChange={(event) => setReason(event.target.value)}
            />
          </Field>
          <div className="flex gap-2">
            <Button
              type="button"
              variant="success"
              disabled={saving}
              onClick={() => void confirmToggle()}
            >
              {saving
                ? "جاري الحفظ…"
                : toggling.is_active === 1
                  ? "تأكيد التعطيل"
                  : "تأكيد التفعيل"}
            </Button>
            <Button
              type="button"
              variant="ghost"
              onClick={() => setToggling(null)}
            >
              إلغاء
            </Button>
          </div>
        </div>
      )}

      <Card>
        <div className="mb-4 grid grid-cols-1 gap-3 md:grid-cols-3">
          <Field label="بحث">
            <Input
              placeholder="الاسم أو الهاتف أو النشاط"
              value={search}
              onChange={(event) => setSearch(event.target.value)}
            />
          </Field>
          <Field label="الحالة">
            <Select
              value={status}
              onChange={(event) => setStatus(event.target.value as Status)}
            >
              <option value="active">نشط</option>
              <option value="inactive">معطل</option>
              <option value="all">الكل</option>
            </Select>
          </Field>
          <Field label="التصنيف">
            <Select
              value={category}
              onChange={(event) =>
                setCategory(event.target.value as SupplierCategory | "")
              }
            >
              <option value="">كل التصنيفات</option>
              {SUPPLIER_CATEGORIES.map((value) => (
                <option key={value} value={value}>
                  {CATEGORY_LABELS[value]}
                </option>
              ))}
            </Select>
          </Field>
        </div>
        <Table>
          <thead>
            <tr>
              <th className="p-3">المورد</th>
              <th className="p-3">النشاط</th>
              <th className="p-3">التصنيفات</th>
              <th className="p-3">الهاتف</th>
              <th className="p-3">العنوان</th>
              <th className="p-3">الحالة</th>
              <th className="p-3">الإجراء</th>
            </tr>
          </thead>
          <tbody>
            {visibleItems.length === 0 && (
              <tr>
                <td colSpan={7} className="p-6 text-center text-slate-500">
                  {loading ? "جاري التحميل…" : "لا يوجد موردون مطابقون"}
                </td>
              </tr>
            )}
            {visibleItems.map((supplier) => (
              <tr key={supplier.id} className="border-t border-slate-100">
                <td className="p-3">
                  <button
                    type="button"
                    className="font-semibold text-brand hover:underline"
                    onClick={() => setSelected(supplier)}
                  >
                    {supplier.name}
                  </button>
                  {supplier.notes && (
                    <div className="text-xs text-slate-500">
                      {supplier.notes}
                    </div>
                  )}
                </td>
                <td className="p-3">{supplier.business || "—"}</td>
                <td className="p-3">
                  {parseCategories(supplier.categories).length ? (
                    <div className="flex flex-wrap gap-1">
                      {parseCategories(supplier.categories).map((value) => (
                        <span
                          key={value}
                          className="rounded-full bg-blue-50 px-2 py-1 text-xs font-semibold text-blue-700"
                        >
                          {CATEGORY_LABELS[value]}
                        </span>
                      ))}
                    </div>
                  ) : (
                    "—"
                  )}
                </td>
                <td className="p-3">
                  {supplier.phone ? <span dir="ltr">{supplier.phone}</span> : "—"}
                </td>
                <td className="p-3">{supplier.address || "—"}</td>
                <td className="p-3">
                  <span
                    className={`rounded-full px-2.5 py-1 text-xs font-semibold ${supplier.is_active === 1 ? "bg-emerald-50 text-emerald-700" : "bg-slate-100 text-slate-600"}`}
                  >
                    {supplier.is_active === 1 ? "نشط" : "معطل"}
                  </span>
                </td>
                <td className="p-3">
                  <div className="flex gap-2">
                    <Button
                      type="button"
                      variant="ghost"
                      className="h-9 px-3 text-sm"
                      onClick={() => setSelected(supplier)}
                    >
                      التفاصيل
                    </Button>
                    {canManage && (
                      <Button
                        type="button"
                        variant="ghost"
                        className="h-9 px-3 text-sm"
                        onClick={() => openEdit(supplier)}
                      >
                        تعديل
                      </Button>
                    )}
                    {canManage && (
                      <Button
                        type="button"
                        variant="ghost"
                        className="h-9 px-3 text-sm"
                        onClick={() => openToggle(supplier)}
                      >
                        {supplier.is_active === 1 ? "تعطيل" : "تفعيل"}
                      </Button>
                    )}
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </Table>
      </Card>
    </div>
  );
}
