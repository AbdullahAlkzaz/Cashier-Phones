import { useEffect, useState } from "react";
import {
  KeyRound,
  MonitorSmartphone,
  Pencil,
  Power,
  Shield,
  UserPlus,
  Users,
} from "lucide-react";
import {
  resetPinSchema,
  toAsciiDigits,
  userCreateSchema,
  userUpdateSchema,
  type StaffRole,
} from "@cashier/shared";
import { api, ApiRequestError } from "../../lib/api";
import { useOwner } from "../../lib/useOwner";
import { useToast } from "../../components/Toast";
import { PageHeader } from "../../components/PageHeader";
import { Tabs, type TabItem } from "../../components/Tabs";
import {
  Button,
  Card,
  IconButton,
  Input,
  Modal,
  Select,
  Table,
} from "../../components/ui";
import { ErrorSummary } from "../../components/forms/ErrorSummary";
import { FormField } from "../../components/forms/FormField";
import { serverErrorsToFormErrors } from "../../components/forms/serverErrors";
import {
  useFormValidation,
  type FieldSpec,
  type FormError,
} from "../../components/forms/useFormValidation";
import { DevicesTab } from "./DevicesTab";
import { PermissionsPanel } from "./PermissionsPanel";

interface ManagedUser {
  id: number;
  name: string;
  role: StaffRole;
  is_active: boolean;
}

const TABS: TabItem[] = [
  { key: "employees", label: "الموظفون", icon: Users },
  { key: "devices", label: "الأجهزة", icon: MonitorSmartphone },
];

const ADD_SPECS: FieldSpec[] = [
  { id: "emp-name", label: "اسم الموظف", path: "name" },
  { id: "emp-role", label: "الدور", path: "role" },
  { id: "emp-pin", label: "PIN من 4 إلى 6 أرقام", path: "pin" },
  { id: "emp-pin-confirm", label: "تأكيد PIN" },
];
const EDIT_SPECS: FieldSpec[] = [
  { id: "edit-name", label: "اسم الموظف", path: "name" },
  { id: "edit-role", label: "الدور", path: "role" },
];
const RESET_SPECS: FieldSpec[] = [
  { id: "reset-pin", label: "PIN الجديد", path: "pin" },
  { id: "reset-pin-confirm", label: "تأكيد PIN" },
];

const EMPTY_ADD = {
  name: "",
  role: "cashier" as StaffRole,
  pin: "",
  confirm: "",
};
const EMPTY_RESET = { pin: "", confirm: "" };

const errorText = (e: unknown, fallback: string) =>
  e instanceof ApiRequestError ? e.messageAr : fallback;

const roleLabel = (role: StaffRole) =>
  role === "cashier" ? "كاشير" : "فني";

function mismatchError(pin: string, confirm: string, fieldId: string): FormError | null {
  if (toAsciiDigits(pin) === toAsciiDigits(confirm)) return null;
  return { fieldId, label: "تأكيد PIN", message: "PIN غير مطابق" };
}

export function EmployeesPage() {
  const owner = useOwner();
  const toast = useToast();
  const addForm = useFormValidation();
  const editForm = useFormValidation();
  const resetForm = useFormValidation();
  const [tab, setTab] = useState("employees");
  const [users, setUsers] = useState<ManagedUser[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState("");
  const [add, setAdd] = useState(EMPTY_ADD);
  const [editing, setEditing] = useState<ManagedUser | null>(null);
  const [edit, setEdit] = useState({ name: "", role: "cashier" as StaffRole });
  const [resetting, setResetting] = useState<ManagedUser | null>(null);
  const [reset, setReset] = useState(EMPTY_RESET);
  const [permissionsUser, setPermissionsUser] = useState<ManagedUser | null>(null);
  const [form, setForm] = useState<"add" | "edit" | "reset" | null>(null);
  const [busy, setBusy] = useState(false);

  async function load() {
    setLoading(true);
    setLoadError("");
    try {
      const list = await owner.run(() => api<ManagedUser[]>("/users"));
      // Defence in depth: the server already hides the owner identity row.
      setUsers(list.filter((u) => (u.role as string) !== "owner"));
    } catch (e) {
      setLoadError(errorText(e, "تعذر تحميل الموظفين"));
    } finally {
      setLoading(false);
    }
  }
  useEffect(() => {
    if (owner.active) void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [owner.active]);

  async function addEmployee() {
    if (busy) return;
    const payload = {
      name: add.name.trim(),
      role: add.role,
      pin: toAsciiDigits(add.pin),
    };
    const local: FormError[] = [];
    const mismatch = mismatchError(add.pin, add.confirm, "emp-pin-confirm");
    if (mismatch) local.push(mismatch);
    if (addForm.validate(ADD_SPECS, userCreateSchema, payload, local).length) {
      addForm.focusFirst();
      return;
    }
    setBusy(true);
    try {
      await owner.run(() => api("/users", { method: "POST", body: payload }));
      setAdd(EMPTY_ADD);
      addForm.setErrors([]);
      setForm(null);
      await load();
      toast.toast({ kind: "success", title: "تمت إضافة الموظف", message: "" });
    } catch (e) {
      const fields = e instanceof ApiRequestError
        ? serverErrorsToFormErrors(e, ADD_SPECS)
        : [];
      if (fields.length) {
        addForm.setErrors(fields);
        addForm.focusFirst();
      } else {
        toast.toast({
          kind: "error",
          title: "تعذر إضافة الموظف",
          message: errorText(e, "حدث خطأ"),
          persistent: true,
        });
      }
    } finally {
      setBusy(false);
    }
  }

  function openEdit(user: ManagedUser) {
    setEditing(user);
    setEdit({ name: user.name, role: user.role });
    editForm.setErrors([]);
    setForm("edit");
  }

  async function saveEdit() {
    if (busy || !editing) return;
    const payload = { name: edit.name.trim(), role: edit.role };
    const local: FormError[] = [];
    const errs = editForm.validate(EDIT_SPECS, userUpdateSchema, payload, local);
    if (errs.length) {
      editForm.focusFirst();
      return;
    }
    setBusy(true);
    try {
      await owner.run(() =>
        api(`/users/${editing.id}`, { method: "PATCH", body: payload }),
      );
      setEditing(null);
      setForm(null);
      await load();
      toast.toast({ kind: "success", title: "تم تعديل الموظف", message: "" });
    } catch (e) {
      const fields = e instanceof ApiRequestError
        ? serverErrorsToFormErrors(e, EDIT_SPECS)
        : [];
      if (fields.length) {
        editForm.setErrors(fields);
        editForm.focusFirst();
      } else {
        toast.toast({
          kind: "error",
          title: "تعذر تعديل الموظف",
          message: errorText(e, "حدث خطأ"),
          persistent: true,
        });
      }
    } finally {
      setBusy(false);
    }
  }

  async function toggleActive(user: ManagedUser) {
    if (busy) return;
    const question = user.is_active
      ? "هل تريد تعطيل هذا الموظف؟"
      : "هل تريد تفعيل هذا الموظف؟";
    if (!window.confirm(question)) return;
    setBusy(true);
    try {
      await owner.run(() =>
        api(`/users/${user.id}`, {
          method: "PATCH",
          body: { is_active: !user.is_active },
        }),
      );
      await load();
      toast.toast({
        kind: "success",
        title: user.is_active ? "تم تعطيل الموظف" : "تم تفعيل الموظف",
        message: "",
      });
    } catch (e) {
      toast.toast({
        kind: "error",
        title: "تعذر تغيير حالة الموظف",
        message: errorText(e, "حدث خطأ"),
        persistent: true,
      });
    } finally {
      setBusy(false);
    }
  }

  async function saveResetPin() {
    if (busy || !resetting) return;
    const payload = { pin: toAsciiDigits(reset.pin) };
    const local: FormError[] = [];
    const mismatch = mismatchError(reset.pin, reset.confirm, "reset-pin-confirm");
    if (mismatch) local.push(mismatch);
    if (resetForm.validate(RESET_SPECS, resetPinSchema, payload, local).length) {
      resetForm.focusFirst();
      return;
    }
    setBusy(true);
    try {
      await owner.run(() =>
        api(`/users/${resetting.id}/reset-pin`, {
          method: "POST",
          body: payload,
        }),
      );
      setResetting(null);
      setReset(EMPTY_RESET);
      resetForm.setErrors([]);
      setForm(null);
      toast.toast({ kind: "success", title: "تم تغيير PIN", message: "" });
    } catch (e) {
      const fields = e instanceof ApiRequestError
        ? serverErrorsToFormErrors(e, RESET_SPECS)
        : [];
      if (fields.length) {
        resetForm.setErrors(fields);
        resetForm.focusFirst();
      } else {
        toast.toast({
          kind: "error",
          title: "تعذر تغيير PIN",
          message: errorText(e, "حدث خطأ"),
          persistent: true,
        });
      }
    } finally {
      setBusy(false);
    }
  }

  const dirty =
    form === "add"
      ? add.name !== "" || add.role !== "cashier" || add.pin !== "" || add.confirm !== ""
      : form === "edit"
        ? edit.name !== (editing?.name ?? "") || edit.role !== (editing?.role ?? "cashier")
        : form === "reset"
          ? reset.pin !== "" || reset.confirm !== ""
          : false;

  if (!owner.active)
    return (
      <div className="space-y-6">
        <PageHeader
          icon={Users}
          title="الموظفين"
          subtitle="إدارة الموظفين والأجهزة تتطلب صلاحية المالك"
        />
        <Card className="space-y-4 text-center">
          <p className="text-slate-600">
            افتح صلاحية المالك لعرض الموظفين والأجهزة.
          </p>
          <Button onClick={() => void owner.request()}>فتح صلاحية المالك</Button>
        </Card>
      </div>
    );

  if (permissionsUser)
    return (
      <PermissionsPanel
        user={permissionsUser}
        onBack={() => setPermissionsUser(null)}
      />
    );

  return (
    <div className="space-y-4">
      <PageHeader
        icon={Users}
        title="الموظفين"
        subtitle="إضافة المستخدمين وضبط صلاحياتهم والأجهزة المرتبطة"
        action={
          tab === "employees" ? (
            <Button onClick={() => setForm("add")} disabled={busy}>
              <UserPlus className="me-2 h-5 w-5" aria-hidden="true" />
              إضافة موظف
            </Button>
          ) : undefined
        }
      />
      <Tabs tabs={TABS} active={tab} onChange={setTab} />

      {tab !== "employees" ? (
        <DevicesTab />
      ) : (
        <>
          <Card>
            {loadError ? (
              <div className="space-y-3" role="alert">
                <div className="text-red-700">{loadError}</div>
                <Button onClick={() => void load()}>إعادة المحاولة</Button>
              </div>
            ) : loading ? (
              <div className="py-8 text-center text-slate-500">جاري التحميل…</div>
            ) : (
              <Table>
                <thead>
                  <tr>
                    <th>الاسم</th>
                    <th>الدور</th>
                    <th>الحالة</th>
                    <th>إجراءات</th>
                  </tr>
                </thead>
                <tbody>
                  {users.length === 0 ? (
                    <tr>
                      <td colSpan={4} className="text-center text-slate-500">
                        لا يوجد موظفون
                      </td>
                    </tr>
                  ) : (
                    users.map((user) => (
                      <tr key={user.id}>
                        <td className="font-semibold">{user.name}</td>
                        <td>
                          <span className="inline-flex items-center gap-1.5 rounded-full bg-brand-soft px-2.5 py-1 text-xs font-bold text-brand">
                            <Shield className="h-3.5 w-3.5" aria-hidden="true" />
                            {roleLabel(user.role)}
                          </span>
                        </td>
                        <td>
                          <span
                            className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs font-bold ${
                              user.is_active
                                ? "border-emerald-200 bg-emerald-50 text-emerald-700"
                                : "border-slate-200 bg-slate-50 text-slate-600"
                            }`}
                          >
                            <Power className="h-3.5 w-3.5" aria-hidden="true" />
                            {user.is_active ? "مفعّل" : "معطّل"}
                          </span>
                        </td>
                        <td>
                          <div className="flex flex-wrap items-center gap-2">
                            <Button
                              className="h-9 px-3 text-xs"
                              disabled={busy}
                              onClick={() => setPermissionsUser(user)}
                            >
                              <Shield className="me-1 inline h-4 w-4" aria-hidden="true" />
                              الصلاحيات
                            </Button>
                            <IconButton
                              icon={Pencil}
                              label="تعديل"
                              className="h-9"
                              disabled={busy}
                              onClick={() => openEdit(user)}
                            />
                            <IconButton
                              icon={KeyRound}
                              label="إعادة PIN"
                              className="h-9"
                              disabled={busy}
                              onClick={() => {
                                setResetting(user);
                                setReset(EMPTY_RESET);
                                resetForm.setErrors([]);
                                setForm("reset");
                              }}
                            />
                            <Button
                              variant="warning"
                              className="h-9 px-3 text-xs"
                              disabled={busy}
                              onClick={() => void toggleActive(user)}
                            >
                              {user.is_active ? "تعطيل" : "تفعيل"}
                            </Button>
                          </div>
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </Table>
            )}
          </Card>
        </>
      )}

      <Modal
        open={form !== null && tab === "employees"}
        mode="form"
        dirty={dirty}
        size="md"
        title={
          form === "edit"
            ? `تعديل الموظف: ${editing?.name ?? ""}`
            : form === "reset"
              ? `إعادة تعيين PIN لـ ${resetting?.name ?? ""}`
              : "إضافة موظف"
        }
        subtitle={
          form === "edit"
            ? "تغيير الدور لا يغيّر الصلاحيات؛ استخدم «تطبيق القالب» إن أردت ذلك."
            : undefined
        }
        onClose={() => setForm(null)}
        footer={
          form === "add" ? (
            <>
              <Button variant="success" disabled={busy} onClick={() => void addEmployee()}>
                {busy ? "جاري الحفظ…" : "حفظ الموظف"}
              </Button>
              <Button variant="ghost" onClick={() => setForm(null)}>
                إلغاء
              </Button>
            </>
          ) : form === "edit" ? (
            <>
              <Button variant="success" disabled={busy} onClick={() => void saveEdit()}>
                حفظ التعديل
              </Button>
              <Button
                variant="ghost"
                onClick={() => {
                  setForm(null);
                  setEditing(null);
                  editForm.setErrors([]);
                }}
              >
                إلغاء
              </Button>
            </>
          ) : (
            <>
              <Button variant="success" disabled={busy} onClick={() => void saveResetPin()}>
                حفظ PIN
              </Button>
              <Button
                variant="ghost"
                onClick={() => {
                  setForm(null);
                  setResetting(null);
                  setReset(EMPTY_RESET);
                  resetForm.setErrors([]);
                }}
              >
                إلغاء
              </Button>
            </>
          )
        }
      >
        {form === "add" && (
          <div className="space-y-4">
            <ErrorSummary form={addForm} />
            <div className="grid gap-3">
              <FormField id="emp-name" label="اسم الموظف" form={addForm}>
                <Input
                  value={add.name}
                  onChange={(event) => setAdd({ ...add, name: event.target.value })}
                />
              </FormField>
              <FormField id="emp-role" label="الدور" form={addForm}>
                <Select
                  value={add.role}
                  onChange={(event) =>
                    setAdd({ ...add, role: event.target.value as StaffRole })
                  }
                >
                  <option value="cashier">كاشير</option>
                  <option value="technician">فني</option>
                </Select>
              </FormField>
              <FormField id="emp-pin" label="PIN من 4 إلى 6 أرقام" form={addForm}>
                <Input
                  type="password"
                  inputMode="numeric"
                  value={add.pin}
                  onChange={(event) => setAdd({ ...add, pin: event.target.value })}
                />
              </FormField>
              <FormField id="emp-pin-confirm" label="تأكيد PIN" form={addForm}>
                <Input
                  type="password"
                  inputMode="numeric"
                  value={add.confirm}
                  onChange={(event) =>
                    setAdd({ ...add, confirm: event.target.value })
                  }
                />
              </FormField>
            </div>
          </div>
        )}
        {form === "edit" && (
          <div className="space-y-4">
            <ErrorSummary form={editForm} />
            <div className="grid gap-3">
              <FormField id="edit-name" label="اسم الموظف" form={editForm}>
                <Input
                  value={edit.name}
                  onChange={(event) => setEdit({ ...edit, name: event.target.value })}
                />
              </FormField>
              <FormField id="edit-role" label="الدور" form={editForm}>
                <Select
                  value={edit.role}
                  onChange={(event) =>
                    setEdit({ ...edit, role: event.target.value as StaffRole })
                  }
                >
                  <option value="cashier">كاشير</option>
                  <option value="technician">فني</option>
                </Select>
              </FormField>
            </div>
          </div>
        )}
        {form === "reset" && (
          <div className="space-y-4">
            <ErrorSummary form={resetForm} />
            <div className="grid gap-3">
              <FormField id="reset-pin" label="PIN الجديد" form={resetForm}>
                <Input
                  type="password"
                  inputMode="numeric"
                  value={reset.pin}
                  onChange={(event) => setReset({ ...reset, pin: event.target.value })}
                />
              </FormField>
              <FormField id="reset-pin-confirm" label="تأكيد PIN" form={resetForm}>
                <Input
                  type="password"
                  inputMode="numeric"
                  value={reset.confirm}
                  onChange={(event) =>
                    setReset({ ...reset, confirm: event.target.value })
                  }
                />
              </FormField>
            </div>
          </div>
        )}
      </Modal>
    </div>
  );
}
