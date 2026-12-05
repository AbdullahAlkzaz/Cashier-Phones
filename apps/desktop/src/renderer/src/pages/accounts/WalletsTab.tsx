import { normalizeChannelIdentifier, toAsciiDigits } from "@cashier/shared";
import { useCallback, useEffect, useState, type FormEvent } from "react";
import { ApiRequestError, api } from "../../lib/api";
import { ErrorSummary } from "../../components/forms/ErrorSummary";
import { FormField } from "../../components/forms/FormField";
import { serverErrorsToFormErrors } from "../../components/forms/serverErrors";
import { useFormValidation, type FieldSpec, type FormError } from "../../components/forms/useFormValidation";
import { usePermissions } from "../../lib/usePermissions";
import { useToast } from "../../components/Toast";
import { Button, Card, Field, Input, Select, Table } from "../../components/ui";
import { WalletIcon } from "../../components/WalletIcon";
import { PhoneNumber, WhatsAppAction } from "../../components/PhoneNumber";
import { ErrorBox, errorText, Money, parseEgp, moneyText, type Account } from "./shared";

const ADD_SPECS: FieldSpec[] = [
  { id: "form.company", label: "الشركة (اختيار)", path: "form.company" },
  { id: "form.name", label: "اسم المحفظة", path: "form.name" },
  { id: "form.identifier", label: "رقم الموبايل / عنوان InstaPay", path: "form.identifier" },
  { id: "form.type", label: "النوع", path: "form.type" },
  { id: "form.opening", label: "الرصيد الحالي", path: "form.opening" },
  { id: "form.holderName", label: "اسم صاحب الحساب (كما يظهر للعميل عند التحويل)", path: "form.holderName" },
];
const EDIT_SPECS: FieldSpec[] = [
  { id: "editForm.name", label: "اسم المحفظة", path: "editForm.name" },
  { id: "editForm.identifier", label: "رقم الموبايل / عنوان InstaPay", path: "editForm.identifier" },
  { id: "editForm.company", label: "الشركة (اختيار)", path: "editForm.company" },
  { id: "editForm.holderName", label: "اسم صاحب الحساب", path: "editForm.holderName" },
];

type WalletRow = {
  code: string;
  name: string;
  brand: string | null;
  holder_name: string | null;
  identifier: string | null;
  is_service: boolean;
  is_active: boolean;
  balance: number;
};
type WalletForm = {
  company: string;
  name: string;
  identifier: string;
  holderName: string;
  isService: boolean;
  opening: string;
};

const BRAND_NAMES: Record<string, string> = {
  vodafone: "محفظة فودافون",
  etisalat: "محفظة اتصالات",
  orange: "محفظة أورنج",
  we: "محفظة we",
  instapay: "محفظة InstaPay",
  fawry: "محفظة فوري",
  other: "محفظة أخرى",
};

export function WalletsTab({
  accounts,
  onChanged,
}: {
  accounts: Account[];
  onChanged: () => void;
}) {
  const { can } = usePermissions();
  const canManage = can("action.wallet.manage");
  const { toast } = useToast();
  const [loading, setLoading] = useState(false);
  const [rows, setRows] = useState<WalletRow[] | null>(null);
  const [error, setError] = useState("");
  const [form, setForm] = useState<WalletForm>({
    company: "",
    name: "",
    identifier: "",
    holderName: "",
    isService: false,
    opening: "",
  });
  const [formError, setFormError] = useState("");
  const [saving, setSaving] = useState(false);
  const [editing, setEditing] = useState<WalletRow | null>(null);
  const [editForm, setEditForm] = useState({ name: "", identifier: "", holderName: "", company: "" });
  const [busy, setBusy] = useState<string | null>(null);
  const createForm = useFormValidation();
  const editValidation = useFormValidation();
  const [showDisabled, setShowDisabled] = useState(false);
  const [activateInsteadCode, setActivateInsteadCode] = useState("");

  const refresh = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const all = await api<Account[]>("/accounts");
      setRows(
        all
          .filter((a) => a.type === "wallet" || a.type === "instapay")
          .map((a) => ({
            code: a.code,
            name: a.name,
            brand: a.brand ?? null,
            holder_name: a.holder_name ?? null,
            identifier: a.identifier ?? null,
            is_service: a.is_service ?? false,
            is_active: a.is_active ?? true,
            balance: a.balance,
          })),
      );
    } catch (e) {
      setError(errorText(e));
    } finally {
      setLoading(false);
    }
  }, []);
  useEffect(() => {
    void refresh();
  }, [refresh]);

  // The name auto-fills from the chosen company; it stays editable.
  useEffect(() => {
    if (form.company)
      setForm((f) => ({ ...f, name: BRAND_NAMES[f.company] ?? "" }));
  }, [form.company]);

  const balance = (code: string) => accounts.find((a) => a.code === code)?.balance ?? 0;

  // While typing the InstaPay identifier: digits-shaped → show how many digits remain;
  // a letter start → the required address format.
  function instapayHint(value: string): string {
    const v = value.trim();
    if (!v) return "";
    if (/^[0-9٠-٩+\-]/.test(v)) {
      const digits = toAsciiDigits(v.replace(/\s/g, "")).replace(/[^0-9]/g, "");
      return `باقي ${Math.max(0, 11 - digits.length)} أرقام`;
    }
    return normalizeChannelIdentifier("instapay", v) !== null ? "" : "الشكل المطلوب name@bank";
  }

  async function createWallet(e: FormEvent) {
    e.preventDefault();
    if (saving) return;
    const name = form.name.trim();
    const identifier = form.identifier.trim();
    const local: FormError[] = [];
    if (!name) local.push({ fieldId: "form.name", label: "اسم المحفظة", message: "اسم المحفظة مطلوب" });
    if (!identifier) local.push({ fieldId: "form.identifier", label: "رقم الموبايل / عنوان InstaPay", message: "الرقم أو العنوان مطلوب" });
    const opening = parseEgp(form.opening);
    if (opening !== null && opening < 0)
      local.push({ fieldId: "form.opening", label: "الرصيد الحالي", message: "الرصيد الافتتاحي يجب أن يكون أكبر من أو يساوي الصفر" });
    const errs = createForm.validate(
      ADD_SPECS,
      null,
      { name, identifier, opening: form.opening, type: form.isService ? "instapay" : "wallet", holderName: form.holderName },
      local,
    );
    if (errs.length) {
      createForm.focusFirst();
      return;
    }
    setSaving(true);
    try {
      await api("/accounts/channels", {
        method: "POST",
        body: {
          type: form.isService ? "instapay" : "wallet",
          name,
          identifier,
          holder_name: form.holderName.trim() || null,
          is_service: form.isService,
          brand: form.company || null,
          opening_balance: opening ?? 0,
        },
      });
      toast({
        kind: "success",
        title: "تمت إضافة المحفظة",
        message: `الرصيد الافتتاحي: ${moneyText(opening ?? 0)}`,
      });
      setForm({ company: "", name: "", identifier: "", holderName: "", isService: false, opening: "" });
      await refresh();
      onChanged();
    } catch (err) {
      if (err instanceof ApiRequestError) {
        const list = serverErrorsToFormErrors(err, ADD_SPECS);
        if (list.length) {
          createForm.setErrors(list);
          createForm.focusFirst();
          return;
        }
        if (err.code === "CHANNEL_ACTIVATE_INSTEAD") {
          createForm.setErrors([{ fieldId: "form", label: "المحفظة", message: err.messageAr }]);
          setActivateInsteadCode(String((err.details as { code?: string } | undefined)?.code ?? ""));
          return;
        }
      }
      createForm.setErrors([{ fieldId: "form", label: "المحفظة", message: errorText(err) }]);
    } finally {
      setSaving(false);
    }
  }

  async function saveEdit(e: FormEvent) {
    e.preventDefault();
    if (!editing || busy === editing.code) return;
    const local: FormError[] = [];
    if (!editForm.name.trim()) local.push({ fieldId: "editForm.name", label: "اسم المحفظة", message: "اسم المحفظة مطلوب" });
    if (!editForm.identifier.trim()) local.push({ fieldId: "editForm.identifier", label: "رقم الموبايل / عنوان InstaPay", message: "الرقم أو العنوان مطلوب" });
    const errs = editValidation.validate(EDIT_SPECS, null, { name: editForm.name, identifier: editForm.identifier, holderName: editForm.holderName, company: editForm.company }, local);
    if (errs.length) {
      editValidation.focusFirst();
      return;
    }
    setBusy(editing.code);
    setError("");
    try {
      await api(`/accounts/channels/${editing.code}`, {
        method: "PATCH",
        body: {
          name: editForm.name.trim(),
          identifier: editForm.identifier.trim(),
          holder_name: editForm.holderName.trim() || null,
          brand: editForm.company || null,
        },
      });
      setEditing(null);
      await refresh();
      onChanged();
    } catch (err) {
      if (err instanceof ApiRequestError) {
        const list = serverErrorsToFormErrors(err, EDIT_SPECS);
        if (list.length) {
          editValidation.setErrors(list);
          editValidation.focusFirst();
          return;
        }
      }
      setError(errorText(err));
    } finally {
      setBusy(null);
    }
  }

  async function disableWallet(row: WalletRow) {
    setBusy(row.code);
    setError("");
    try {
      await api(`/accounts/channels/${row.code}`, {
        method: "PATCH",
        body: { is_active: false },
      });
      await refresh();
      onChanged();
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(null);
    }
  }

  async function activateWallet(code: string) {
    setBusy(code);
    setError("");
    setActivateInsteadCode("");
    try {
      await api(`/accounts/channels/${code}/activate`, { method: "POST", body: {} });
      await refresh();
      onChanged();
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(null);
    }
  }

  const brands = Object.keys(BRAND_NAMES) as Array<keyof typeof BRAND_NAMES>;
  const visible = (rows ?? []).filter((r): r is WalletRow => showDisabled || r.is_active);

  return (
    <div className="space-y-6">
      {error && <ErrorBox>{error}</ErrorBox>}

      {canManage && (
      <Card>
        <form className="space-y-4" onSubmit={(e) => void createWallet(e)}>
          <h2 className="text-lg font-bold">إضافة محفظة</h2>
          <ErrorSummary form={createForm} />
          <div className="grid gap-3 md:grid-cols-3">
            <FormField id="form.company" label="الشركة (اختيار)" form={createForm}>
              <Select
                value={form.company}
                onChange={(e) => setForm({ ...form, company: e.target.value })}
              >
                <option value="">اختر الشركة</option>
                {brands.map((brand) => (
                  <option key={brand} value={brand}>
                    {BRAND_NAMES[brand]}
                  </option>
                ))}
              </Select>
            </FormField>
            <FormField id="form.name" label="اسم المحفظة" form={createForm}>
              <Input
                maxLength={60}
                value={form.name}
                onChange={(e) => setForm({ ...form, name: e.target.value })}
              />
            </FormField>
            <FormField id="form.identifier" label={form.isService ? "رقم أو عنوان إنستاباي" : "رقم الموبايل"} form={createForm}>
              <div className="flex items-center gap-2">
                <Input
                  maxLength={60}
                  dir="ltr"
                  value={form.identifier}
                  onChange={(e) => setForm({ ...form, identifier: e.target.value })}
                />
                <WhatsAppAction value={form.identifier} />
              </div>
            </FormField>
            <FormField id="form.type" label="النوع" form={createForm}>
              <Select
                value={form.isService ? "service" : "payment"}
                onChange={(e) => setForm({ ...form, isService: e.target.value === "service" })}
              >
                <option value="payment">
                  محفظة دفع (تستقبل وتدفع ثمن بضاعة أو صيانة)
                </option>
                <option value="service">
                  محفظة خدمات (تحويلات العملاء بعمولة)
                </option>
              </Select>
            </FormField>
            <FormField id="form.opening" label="الرصيد الحالي" form={createForm}>
              <Input
                inputMode="decimal"
                placeholder="0.00"
                value={form.opening}
                onChange={(e) => setForm({ ...form, opening: e.target.value })}
              />
            </FormField>
            <FormField id="form.holderName" label="اسم صاحب الحساب (كما يظهر للعميل عند التحويل)" form={createForm}>
              <Input
                maxLength={60}
                value={form.holderName}
                onChange={(e) => setForm({ ...form, holderName: e.target.value })}
              />
            </FormField>
          </div>
          {form.isService && instapayHint(form.identifier) && (
            <p className="text-xs text-slate-400">{instapayHint(form.identifier)}</p>
          )}
          {createForm.errors.length > 0 && activateInsteadCode && (
            <ErrorBox>
              <div>{createForm.errors.map((e) => `${e.label}: ${e.message}`).join("\n")}</div>
              {canManage && (
                <div className="mt-2">
                  <Button
                    type="button"
                    variant="success"
                    onClick={() => void activateWallet(activateInsteadCode)}
                    disabled={busy === activateInsteadCode}
                  >
                    إعادة تفعيل
                  </Button>
                </div>
              )}
            </ErrorBox>
          )}
          <Button type="submit" variant="success" disabled={saving}>
            {saving ? "جاري الإضافة…" : "إضافة محفظة"}
          </Button>
        </form>
      </Card>
      )}

      {canManage && editing && (
        <Card>
          <form className="space-y-4" onSubmit={(e) => void saveEdit(e)}>
            <h3 className="font-bold">تعديل: {editing.name}</h3>
            <ErrorSummary form={editValidation} />
            <div className="grid gap-3 md:grid-cols-3">
              <FormField id="editForm.name" label="اسم المحفظة" form={editValidation}>
                <Input
                  maxLength={60}
                  value={editForm.name}
                  onChange={(e) => setEditForm({ ...editForm, name: e.target.value })}
                />
              </FormField>
              <FormField id="editForm.identifier" label={editing.is_service ? "رقم أو عنوان إنستاباي" : "رقم الموبايل"} form={editValidation}>
                <div className="flex items-center gap-2">
                  <Input
                    maxLength={60}
                    dir="ltr"
                    value={editForm.identifier}
                    onChange={(e) => setEditForm({ ...editForm, identifier: e.target.value })}
                  />
                  <WhatsAppAction value={editForm.identifier} />
                </div>
              </FormField>
              <FormField id="editForm.company" label="الشركة (اختيار)" form={editValidation}>
                <Select
                  value={editForm.company}
                  onChange={(e) => setEditForm({ ...editForm, company: e.target.value })}
                >
                  <option value="">بدون شركة</option>
                  {brands.map((brand) => (
                    <option key={brand} value={brand}>
                      {BRAND_NAMES[brand]}
                    </option>
                  ))}
                </Select>
              </FormField>
              <FormField id="editForm.holderName" label="اسم صاحب الحساب (كما يظهر للعميل عند التحويل)" form={editValidation}>
                <Input
                  maxLength={60}
                  value={editForm.holderName}
                  onChange={(e) => setEditForm({ ...editForm, holderName: e.target.value })}
                />
              </FormField>
            </div>
            {editing.is_service && instapayHint(editForm.identifier) && (
              <p className="text-xs text-slate-400">{instapayHint(editForm.identifier)}</p>
            )}
            {error && <ErrorBox>{error}</ErrorBox>}
            <div className="flex gap-2">
              <Button type="submit" disabled={busy === editing.code}>
                {busy === editing.code ? "جاري الحفظ…" : "حفظ"}
              </Button>
              <Button type="button" variant="ghost" onClick={() => setEditing(null)}>
                إلغاء
              </Button>
            </div>
          </form>
        </Card>
      )}

      <label className="flex items-center gap-2 text-sm text-slate-700">
        <input type="checkbox" checked={showDisabled} onChange={(e) => setShowDisabled(e.target.checked)} />
        إظهار المعطّلة
      </label>

      <Card>
        <h2 className="mb-4 text-lg font-bold">المحافظ ({visible.length})</h2>
        {!rows && <p className="text-slate-500">جاري التحميل…</p>}
        {rows && (
          <Table>
            <thead>
              <tr>
                <th className="p-3">المحفظة</th>
                <th className="p-3">الرقم / العنوان</th>
                <th className="p-3">النوع</th>
                <th className="p-3">الرصيد</th>
                <th className="p-3">الحالة</th>
                <th className="p-3">إجراء</th>
              </tr>
            </thead>
            <tbody>
              {visible.length === 0 && (
                <tr>
                  <td colSpan={6} className="p-6 text-center text-slate-500">
                    لا توجد محفظة
                  </td>
                </tr>
              )}
              {visible.map((row) => (
                <tr key={row.code} className="border-t border-slate-100">
                  <td className="p-3">
                    <div className="flex items-center gap-2">
                      <WalletIcon brand={row.brand} /> {row.name}
                    </div>
                    {row.holder_name ? <div className="text-xs text-slate-500">{row.holder_name}</div> : null}
                  </td>
                  <td className="p-3">
                    <PhoneNumber value={row.identifier} showCall={false} />
                  </td>
                  <td className="p-3">{row.is_service ? "خدمات" : "دفع"}</td>
                  <td className="p-3">
                    <Money value={balance(row.code)} tone="auto" />
                  </td>
                  <td className="p-3">{row.is_active ? "نشطة" : "معطلة"}</td>
                  <td className="p-3">
                    {!canManage ? (
                      "—"
                    ) : !row.is_active ? (
                      <Button
                        type="button"
                        variant="ghost"
                        className="h-9 px-3 text-sm text-emerald-700"
                        disabled={busy === row.code}
                        onClick={() => void activateWallet(row.code)}
                      >
                        إعادة تفعيل
                      </Button>
                    ) : (
                      <div className="flex gap-2">
                        <Button
                          type="button"
                          variant="ghost"
                          className="h-9 px-3 text-sm"
                          onClick={() => {
                            setEditing(row);
                            setEditForm({
                              name: row.name,
                              identifier: row.identifier ?? "",
                              holderName: row.holder_name ?? "",
                              company: row.brand ?? "",
                            });
                          }}
                        >
                          تعديل
                        </Button>
                        <Button
                          type="button"
                          variant="ghost"
                          className="h-9 px-3 text-sm text-red-700"
                          disabled={!row.is_active}
                          onClick={() => void disableWallet(row)}
                        >
                          تعطيل
                        </Button>
                      </div>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </Table>
        )}
      </Card>
    </div>
  );
}
