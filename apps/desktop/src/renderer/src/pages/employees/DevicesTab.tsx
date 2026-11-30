import { useEffect, useState } from "react";
import { KeyRound, MonitorSmartphone, RefreshCw } from "lucide-react";
import { deviceRenameSchema, pairingCodeCreateSchema } from "@cashier/shared";
import { api, ApiRequestError } from "../../lib/api";
import { useOwner } from "../../lib/useOwner";
import { useToast } from "../../components/Toast";
import { Button, Card, Input, Modal, Select, Table } from "../../components/ui";
import { ErrorSummary } from "../../components/forms/ErrorSummary";
import { FormField } from "../../components/forms/FormField";
import {
  useFormValidation,
  type FieldSpec,
} from "../../components/forms/useFormValidation";

interface Device {
  id: number;
  name: string;
  kind: string;
  paired_at: string | null;
  last_seen_at: string | null;
  revoked_at: string | null;
  is_current: boolean;
}

interface PairingCode {
  code: string;
  expires_in: number;
}

type DeviceKind = "cashier_pc" | "repair_pc" | "mobile";

const ERROR_TEXT = (e: unknown, fallback: string) =>
  e instanceof ApiRequestError ? e.messageAr : fallback;

const PAIR_SPECS: FieldSpec[] = [
  { id: "pair-kind", label: "نوع الجهاز", path: "kind" },
];

const RENAME_SPECS: FieldSpec[] = [
  { id: "device-name", label: "اسم الجهاز", path: "name" },
];

const KIND_LABEL: Record<string, string> = {
  cashier_pc: "جهاز بيع (كاونتر)",
  repair_pc: "جهاز الصيانة",
  mobile: "جوال المالك",
};

function formatDate(value: string | null): string {
  if (!value) return "—";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "—";
  return new Intl.DateTimeFormat("en-GB", {
    timeZone: "Africa/Cairo",
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).format(date);
}

export function DevicesTab() {
  const owner = useOwner();
  const toast = useToast();
  const form = useFormValidation();
  const renameForm = useFormValidation();
  const [devices, setDevices] = useState<Device[]>([]);
  const [kind, setKind] = useState<DeviceKind>("cashier_pc");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [pairCode, setPairCode] = useState("");
  const [expiresAt, setExpiresAt] = useState<number | null>(null);
  const [remaining, setRemaining] = useState(0);
  const [showRevoked, setShowRevoked] = useState(false);
  const [renaming, setRenaming] = useState<Device | null>(null);
  const [renameName, setRenameName] = useState("");

  const visibleDevices = devices.filter(
    (device) => showRevoked || !device.revoked_at,
  );

  async function load() {
    setLoading(true);
    setError("");
    try {
      setDevices(await owner.run(() => api<Device[]>("/devices")));
    } catch (e) {
      setError(ERROR_TEXT(e, "تعذر تحميل الأجهزة"));
    } finally {
      setLoading(false);
    }
  }
  useEffect(() => {
    void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (expiresAt === null) return;
    const tick = () => {
      const left = Math.max(0, Math.ceil((expiresAt - Date.now()) / 1000));
      setRemaining(left);
      if (left === 0) {
        setPairCode("");
        setExpiresAt(null);
      }
    };
    tick();
    const timer = window.setInterval(tick, 1000);
    return () => window.clearInterval(timer);
  }, [expiresAt]);

  async function createCode() {
    if (busy) return;
    const payload = { kind };
    if (form.validate(PAIR_SPECS, pairingCodeCreateSchema, payload).length) {
      form.focusFirst();
      return;
    }
    setBusy(true);
    try {
      const result = await owner.run(() =>
        api<PairingCode>("/pairing-codes", { method: "POST", body: payload }),
      );
      setPairCode(result.code);
      setRemaining(Math.max(0, Math.ceil(result.expires_in)));
      setExpiresAt(Date.now() + result.expires_in * 1000);
      toast.toast({ kind: "success", title: "كود الربط جاهز", message: "" });
    } catch (e) {
      toast.toast({
        kind: "error",
        title: "تعذر إنشاء كود الربط",
        message: ERROR_TEXT(e, "حدث خطأ"),
        persistent: true,
      });
    } finally {
      setBusy(false);
    }
  }

  function startRename(device: Device) {
    setRenaming(device);
    setRenameName(device.name);
    renameForm.setErrors([]);
  }

  async function saveRename() {
    if (!renaming || busy) return;
    const payload = { name: renameName };
    if (renameForm.validate(RENAME_SPECS, deviceRenameSchema, payload).length) {
      renameForm.focusFirst();
      return;
    }
    setBusy(true);
    try {
      await owner.run(() =>
        api(`/devices/${renaming.id}`, { method: "PATCH", body: payload }),
      );
      setRenaming(null);
      await load();
      toast.toast({ kind: "success", title: "تم تعديل اسم الجهاز", message: "" });
    } catch (e) {
      toast.toast({
        kind: "error",
        title: "تعذر تعديل اسم الجهاز",
        message: ERROR_TEXT(e, "حدث خطأ"),
        persistent: true,
      });
    } finally {
      setBusy(false);
    }
  }

  async function revoke(device: Device) {
    if (busy || device.is_current) return;
    if (!window.confirm(`إلغاء جهاز ${device.name}؟`)) return;
    setBusy(true);
    try {
      await owner.run(() =>
        api(`/devices/${device.id}/revoke`, { method: "POST" }),
      );
      await load();
      toast.toast({ kind: "success", title: "تم إلغاء الجهاز", message: "" });
    } catch (e) {
      toast.toast({
        kind: "error",
        title: "تعذر إلغاء الجهاز",
        message: ERROR_TEXT(e, "حدث خطأ"),
        persistent: true,
      });
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_320px]">
      <div className="space-y-4">
        <Card>
          <div className="mb-3 flex items-center justify-between gap-3">
            <label className="flex items-center gap-2 text-sm text-slate-600">
              <input
                type="checkbox"
                checked={showRevoked}
                onChange={(event) => setShowRevoked(event.target.checked)}
              />
              عرض الملغاة
            </label>
            <span className="text-xs text-slate-500">
              {visibleDevices.length} من {devices.length} جهاز
            </span>
          </div>
          {error ? (
            <div className="space-y-3" role="alert">
              <div className="text-red-700">{error}</div>
              <Button onClick={() => void load()}>إعادة المحاولة</Button>
            </div>
          ) : loading ? (
            <div className="py-8 text-center text-slate-500">جاري التحميل…</div>
          ) : (
            <Table>
              <thead>
                <tr>
                  <th>الجهاز</th>
                  <th>النوع</th>
                  <th>تاريخ الربط</th>
                  <th>آخر ظهور</th>
                  <th>الحالة</th>
                  <th>إجراء</th>
                </tr>
              </thead>
              <tbody>
                {visibleDevices.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="text-center text-slate-500">
                      {showRevoked
                        ? "لا توجد أجهزة مرتبطة"
                        : "لا توجد أجهزة نشطة. فعّل «عرض الملغاة» إن لزم."}
                    </td>
                  </tr>
                ) : (
                  visibleDevices.map((device) => (
                    <tr key={device.id}>
                      <td className="font-semibold">
                        <div className="flex flex-wrap items-center gap-2">
                          <span>{device.name}</span>
                          {device.is_current && (
                            <span className="rounded-full bg-brand/10 px-2 py-1 text-xs font-bold text-brand">
                              هذا الجهاز
                            </span>
                          )}
                        </div>
                      </td>
                      <td>{KIND_LABEL[device.kind] ?? device.kind}</td>
                      <td>{formatDate(device.paired_at)}</td>
                      <td>{formatDate(device.last_seen_at)}</td>
                      <td>
                        <span
                          className={`rounded-full px-2 py-1 text-xs font-semibold ${
                            device.revoked_at
                              ? "bg-red-50 text-red-700"
                              : "bg-emerald-50 text-emerald-700"
                          }`}
                        >
                          {device.revoked_at ? "ملغى" : "مرتبط"}
                        </span>
                      </td>
                      <td>
                        <div className="flex flex-wrap items-center gap-2">
                          <Button
                            variant="ghost"
                            className="h-9 px-3 text-xs"
                            disabled={busy || Boolean(device.revoked_at)}
                            onClick={() => startRename(device)}
                          >
                            تعديل الاسم
                          </Button>
                          <Button
                            variant="danger"
                            className="h-9 px-3 text-xs"
                            disabled={
                              busy || Boolean(device.revoked_at) || device.is_current
                            }
                            title={
                              device.is_current
                                ? "لا يمكن إلغاء الجهاز الذي تستخدمه الآن"
                                : undefined
                            }
                            onClick={() => void revoke(device)}
                          >
                            إلغاء الجهاز
                          </Button>
                          {device.is_current && (
                            <span className="w-full text-[11px] text-slate-500">
                              لا يمكن إلغاء الجهاز المستخدم حاليًا؛ أكمل العمل من جهاز آخر.
                            </span>
                          )}
                        </div>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </Table>
          )}
        </Card>
      </div>

      <Card className="space-y-4">
        <div className="flex items-center gap-2 font-bold text-slate-800">
          <KeyRound className="h-5 w-5 text-brand" aria-hidden="true" />
          كود ربط جديد
        </div>
        <p className="text-xs text-slate-500">
          الكود صالح 5 دقائق، ويُستخدم مرة واحدة على الجهاز المراد ربطه.
        </p>
        <ErrorSummary form={form} />
        <FormField id="pair-kind" label="نوع الجهاز" form={form}>
          <Select value={kind} onChange={(event) => setKind(event.target.value as DeviceKind)}>
            <option value="cashier_pc">جهاز بيع (كاونتر)</option>
            <option value="repair_pc">جهاز الصيانة</option>
            <option value="mobile">جوال المالك</option>
          </Select>
        </FormField>
        <Button variant="success" disabled={busy} onClick={() => void createCode()}>
          {busy ? "جاري الإنشاء…" : "كود ربط جديد"}
        </Button>
        {pairCode && (
          <div className="rounded-xl border border-brand/20 bg-brand/5 p-4 text-center">
            <div className="text-xs text-slate-500">أعطِ هذا الكود للجهاز</div>
            <div
              className="my-2 text-4xl font-bold tracking-[0.35em] text-brand"
              aria-label="كود الربط"
            >
              {pairCode}
            </div>
            <div className="text-sm font-semibold text-slate-700" role="timer">
              تبقى {String(Math.floor(remaining / 60)).padStart(2, "0")}:
              {String(remaining % 60).padStart(2, "0")}
            </div>
          </div>
        )}
        {!pairCode && (
          <div className="flex items-center gap-2 text-xs text-slate-500">
            <MonitorSmartphone className="h-4 w-4" aria-hidden="true" />
            لم يُنشأ كود في هذه الجلسة
          </div>
        )}
        <Button
          variant="ghost"
          className="h-9 px-3 text-xs"
          onClick={() => void load()}
        >
          <RefreshCw className="ml-2 inline h-4 w-4" aria-hidden="true" />
          تحديث القائمة
        </Button>
      </Card>

      <Modal
        open={renaming !== null}
        mode="form"
        title="تعديل اسم الجهاز"
        subtitle="اكتب اسمًا يوضح مكان الجهاز، مثل: كاشير المحل الرئيسي."
        onClose={() => setRenaming(null)}
        footer={
          <>
            <Button variant="success" disabled={busy} onClick={() => void saveRename()}>
              {busy ? "جاري الحفظ…" : "حفظ الاسم"}
            </Button>
            <Button variant="ghost" onClick={() => setRenaming(null)}>
              إلغاء
            </Button>
          </>
        }
      >
        <ErrorSummary form={renameForm} />
        <FormField id="device-name" label="اسم الجهاز" form={renameForm}>
          <Input
            id="device-name"
            value={renameName}
            onChange={(event) => {
              setRenameName(event.target.value);
              renameForm.clear("device-name");
            }}
          />
        </FormField>
      </Modal>
    </div>
  );
}
