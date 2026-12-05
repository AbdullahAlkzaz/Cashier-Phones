import { useEffect, useRef, useState } from "react";
import QRCode from "qrcode";
import {
  Copy,
  KeyRound,
  MonitorSmartphone,
  RefreshCw,
} from "lucide-react";
import {
  deviceRenameSchema,
  pairingCodeCreateSchema,
  remoteUrlUpdateSchema,
} from "@cashier/shared";
import { api, ApiRequestError } from "../../lib/api";
import { useOwner } from "../../lib/useOwner";
import { useToast } from "../../components/Toast";
import { Button, Card, Input, Modal, Select, Table } from "../../components/ui";
import { ErrorSummary } from "../../components/forms/ErrorSummary";
import { FormField } from "../../components/forms/FormField";
import { serverErrorsToFormErrors } from "../../components/forms/serverErrors";
import {
  useFormValidation,
  type FieldSpec,
} from "../../components/forms/useFormValidation";
import { formatCountdown } from "../../lib/pairing";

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
  expires_at: string;
  kind: string;
  pair_url: string;
  server_id: string;
  lan_url: string;
  remote_url: string;
  server_time?: string;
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

const REMOTE_SPECS: FieldSpec[] = [
  { id: "remote-url", label: "رابط الوصول البعيد", path: "remote_url" },
];

const KIND_OPTIONS: Array<{ value: DeviceKind; label: string }> = [
  { value: "mobile", label: "موبايل" },
  { value: "cashier_pc", label: "لابتوب" },
  { value: "repair_pc", label: "جهاز صيانة" },
];

const KIND_LABEL: Record<string, string> = {
  mobile: "موبايل",
  cashier_pc: "لابتوب",
  repair_pc: "جهاز صيانة",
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
  const toastRef = useRef(toast);
  toastRef.current = toast;
  const pairForm = useFormValidation();
  const renameForm = useFormValidation();
  const remoteForm = useFormValidation();
  const [devices, setDevices] = useState<Device[]>([]);
  const [kind, setKind] = useState<DeviceKind>("mobile");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [addOpen, setAddOpen] = useState(false);
  const [codeInfo, setCodeInfo] = useState<PairingCode | null>(null);
  const [endMonoMs, setEndMonoMs] = useState<number | null>(null);
  const [tick, setTick] = useState(0);
  const [qrSvg, setQrSvg] = useState("");
  const [qrError, setQrError] = useState("");
  const [pairedNotice, setPairedNotice] = useState("");
  const [showRevoked, setShowRevoked] = useState(false);
  const [renaming, setRenaming] = useState<Device | null>(null);
  const [renameName, setRenameName] = useState("");
  const [remoteUrl, setRemoteUrl] = useState("");
  const [remoteLoaded, setRemoteLoaded] = useState(false);
  const [remoteBusy, setRemoteBusy] = useState(false);
  const existingIds = useRef<Set<number>>(new Set());

  const visibleDevices = devices.filter(
    (device) => showRevoked || !device.revoked_at,
  );
  void tick; // monotonic re-render driver
  const remaining =
    endMonoMs === null
      ? 0
      : Math.max(0, Math.ceil((endMonoMs - performance.now()) / 1000));
  const expired = Boolean(codeInfo) && remaining <= 0;

  async function fetchDevices(): Promise<Device[]> {
    return api<Device[]>("/devices");
  }

  async function load() {
    setLoading(true);
    setError("");
    try {
      setDevices(await owner.run(fetchDevices));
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
    if (!codeInfo) return;
    setTick((n) => n + 1);
    const timer = window.setInterval(() => setTick((n) => n + 1), 1000);
    return () => window.clearInterval(timer);
  }, [codeInfo]);

  useEffect(() => {
    const pairUrl = codeInfo?.pair_url;
    if (!pairUrl) return;
    let active = true;
    setQrSvg("");
    setQrError("");
    QRCode.toString(pairUrl, { type: "svg", margin: 1, width: 190 })
      .then((svg) => {
        if (active) setQrSvg(svg);
      })
      .catch(() => {
        if (active) setQrError("تعذر إنشاء رمز QR، استخدم الرابط بالأسفل");
      });
    return () => {
      active = false;
    };
  }, [codeInfo?.pair_url]);

  /** Poll only while the dialog is open and the code is still valid. */
  useEffect(() => {
    if (!addOpen || !codeInfo || expired) return;
    let cancelled = false;
    async function detect() {
      try {
        const list = await fetchDevices();
        if (cancelled) return;
        const fresh = list.find(
          (device) => !device.revoked_at && !existingIds.current.has(device.id),
        );
        if (!fresh) return;
        setDevices(list);
        setPairedNotice(`تم ربط الجهاز: ${fresh.name}`);
        setAddOpen(false);
        setCodeInfo(null);
        setEndMonoMs(null);
        setQrSvg("");
        toastRef.current.toast({
          kind: "success",
          title: `تم ربط الجهاز: ${fresh.name}`,
          message: "",
        });
      } catch {
        // The dialog still shows a working code; the next tick retries.
      }
    }
    const timer = window.setInterval(() => {
      void detect();
    }, 2000);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [addOpen, codeInfo, expired]);

  function openAdd() {
    setCodeInfo(null);
    setEndMonoMs(null);
    setQrSvg("");
    setQrError("");
    pairForm.setErrors([]);
    setKind("mobile");
    setAddOpen(true);
  }

  function closeAdd() {
    setAddOpen(false);
    setCodeInfo(null);
    setEndMonoMs(null);
    setQrSvg("");
    setQrError("");
    pairForm.setErrors([]);
  }

  async function createCode() {
    if (busy) return;
    const payload = { kind };
    if (pairForm.validate(PAIR_SPECS, pairingCodeCreateSchema, payload).length) {
      pairForm.focusFirst();
      return;
    }
    setBusy(true);
    setPairedNotice("");
    try {
      const result = await owner.run(() =>
        api<PairingCode>("/pairing-codes", { method: "POST", body: payload }),
      );
      existingIds.current = new Set(devices.map((device) => device.id));
      const expiresAt = Date.parse(result.expires_at);
      const serverTime = result.server_time
        ? Date.parse(result.server_time)
        : NaN;
      const remainingMs = Number.isFinite(serverTime)
        ? Math.max(0, expiresAt - serverTime)
        : Math.max(0, expiresAt - (Date.now() + 10_000)); // fallback only when server_time missing
      setEndMonoMs(performance.now() + remainingMs);
      setCodeInfo(result);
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

  async function copyLink() {
    if (!codeInfo) return;
    try {
      await navigator.clipboard.writeText(codeInfo.pair_url);
      toast.toast({ kind: "success", title: "تم نسخ الرابط", message: "" });
    } catch {
      toast.toast({
        kind: "info",
        title: "انسخ الرابط من الحقل",
        message: "",
      });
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
    if (!window.confirm(`إلغاء ربط جهاز ${device.name}؟`)) return;
    setBusy(true);
    try {
      await owner.run(() =>
        api(`/devices/${device.id}/revoke`, { method: "POST" }),
      );
      setPairedNotice("");
      await load();
      toast.toast({ kind: "success", title: "تم إلغاء الربط", message: "" });
    } catch (e) {
      toast.toast({
        kind: "error",
        title: "تعذر إلغاء الربط",
        message: ERROR_TEXT(e, "حدث خطأ"),
        persistent: true,
      });
    } finally {
      setBusy(false);
    }
  }

  async function loadRemoteUrl() {
    if (remoteBusy || remoteLoaded) return;
    setRemoteBusy(true);
    try {
      const result = await owner.run(() =>
        api<{ remote_url: string }>("/settings/remote-url"),
      );
      setRemoteUrl(result.remote_url);
      setRemoteLoaded(true);
    } catch (e) {
      toast.toast({
        kind: "error",
        title: "تعذر تحميل الرابط البعيد",
        message: ERROR_TEXT(e, "حدث خطأ"),
        persistent: true,
      });
    } finally {
      setRemoteBusy(false);
    }
  }

  async function saveRemoteUrl() {
    if (remoteBusy) return;
    const payload = { remote_url: remoteUrl.trim().replace(/\/+$/, "") };
    if (remoteForm.validate(REMOTE_SPECS, remoteUrlUpdateSchema, payload).length) {
      remoteForm.focusFirst();
      return;
    }
    setRemoteBusy(true);
    try {
      const result = await owner.run(() =>
        api<{ remote_url: string }>("/settings/remote-url", {
          method: "PUT",
          body: payload,
        }),
      );
      setRemoteUrl(result.remote_url);
      remoteForm.setErrors([]);
      toast.toast({
        kind: "success",
        title: "تم حفظ رابط الوصول البعيد",
        message: "",
      });
    } catch (e) {
      const fields =
        e instanceof ApiRequestError
          ? serverErrorsToFormErrors(e, REMOTE_SPECS)
          : [];
      if (fields.length) {
        remoteForm.setErrors(fields);
        remoteForm.focusFirst();
      } else {
        toast.toast({
          kind: "error",
          title: "تعذر حفظ الرابط البعيد",
          message: ERROR_TEXT(e, "حدث خطأ"),
          persistent: true,
        });
      }
    } finally {
      setRemoteBusy(false);
    }
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="text-sm font-bold text-slate-700">الأجهزة المرتبطة</div>
        <div className="flex flex-wrap items-center gap-2">
          <Button variant="success" disabled={busy} onClick={openAdd}>
            <MonitorSmartphone className="me-2 h-5 w-5" aria-hidden="true" />
            إضافة جهاز
          </Button>
          <Button variant="ghost" className="h-9 px-3 text-xs" onClick={() => void load()}>
            <RefreshCw className="ml-2 inline h-4 w-4" aria-hidden="true" />
            تحديث القائمة
          </Button>
        </div>
      </div>

      {pairedNotice && (
        <div
          role="status"
          className="rounded-xl border border-emerald-200 bg-emerald-50 p-3 text-sm font-bold text-emerald-800"
        >
          {pairedNotice}
        </div>
      )}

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
                          إلغاء الربط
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

      <Card>
        <details
          className="group"
          onToggle={(event) => {
            if (event.currentTarget.open) void loadRemoteUrl();
          }}
        >
          <summary className="cursor-pointer list-none text-sm font-bold text-slate-700">
            متقدم
          </summary>
          <div className="mt-4 space-y-3 border-t border-slate-100 pt-4">
            <p className="text-xs text-slate-500">
              رابط الوصول من خارج المحل (نفق HTTPS). اتركه فارغًا إن لم يكن مستخدمًا.
            </p>
            <ErrorSummary form={remoteForm} />
            <FormField id="remote-url" label="رابط الوصول البعيد" form={remoteForm}>
              <Input
                dir="ltr"
                value={remoteUrl}
                onChange={(event) => setRemoteUrl(event.target.value)}
                placeholder="https://tunnel.example.com"
              />
            </FormField>
            <Button
              variant="success"
              disabled={remoteBusy || !remoteLoaded}
              onClick={() => void saveRemoteUrl()}
            >
              {remoteBusy ? "جاري الحفظ…" : "حفظ الرابط"}
            </Button>
          </div>
        </details>
      </Card>

      <Modal
        open={addOpen}
        mode="form"
        title={codeInfo ? "كود ربط جديد" : "إضافة جهاز"}
        subtitle={
          codeInfo
            ? "أعطِ الكود أو امسح رمز QR على الجهاز الجديد. ينتهي الكود بعد 5 دقائق."
            : "اختر نوع الجهاز ثم أنشئ كود ربط لمرة واحدة."
        }
        onClose={closeAdd}
        footer={
          <>
            {!codeInfo || expired ? (
              <Button variant="success" disabled={busy} onClick={() => void createCode()}>
                {busy
                  ? "جاري الإنشاء…"
                  : codeInfo
                    ? "كود جديد"
                    : "إنشاء كود الربط"}
              </Button>
            ) : null}
            <Button variant="ghost" onClick={closeAdd}>
              إغلاق
            </Button>
          </>
        }
      >
        <ErrorSummary form={pairForm} />
        {!codeInfo ? (
          <FormField id="pair-kind" label="نوع الجهاز" form={pairForm}>
            <Select
              value={kind}
              onChange={(event) => setKind(event.target.value as DeviceKind)}
            >
              {KIND_OPTIONS.map((option) => (
                <option key={option.value} value={option.value}>
                  {option.label}
                </option>
              ))}
            </Select>
          </FormField>
        ) : expired ? (
          <div className="space-y-3 rounded-xl border border-amber-200 bg-amber-50 p-4 text-center">
            <div className="text-lg font-bold text-amber-800">انتهى الكود</div>
            <p className="text-sm text-amber-700">
              لم يعد هذا الكود صالحًا. أنشئ كودًا جديدًا.
            </p>
          </div>
        ) : (
          <div className="space-y-4">
            <div className="rounded-xl border border-brand/20 bg-brand/5 p-4 text-center">
              <div className="text-xs text-slate-500">أعطِ هذا الكود للجهاز</div>
              <div
                className="my-2 text-4xl font-bold tracking-[0.35em] text-brand"
                aria-label="كود الربط"
              >
                {codeInfo.code}
              </div>
              <div className="text-sm font-semibold text-slate-700" role="timer">
                تبقى {formatCountdown(remaining)}
              </div>
            </div>
            <div className="flex justify-center">
              {qrSvg ? (
                <div
                  role="img"
                  aria-label="QR لرابط الربط"
                  className="rounded-xl border border-slate-200 bg-white p-2 [&_svg]:h-44 [&_svg]:w-44"
                  dangerouslySetInnerHTML={{ __html: qrSvg }}
                />
              ) : (
                <div
                  role="img"
                  aria-label="QR لرابط الربط"
                  className="rounded-xl border border-slate-200 bg-white p-2"
                >
                  <div className="grid h-44 w-44 place-items-center text-center text-xs text-slate-500">
                    {qrError || "جاري إنشاء رمز QR…"}
                  </div>
                </div>
              )}
            </div>
            <div className="space-y-2">
              <Input
                readOnly
                dir="ltr"
                aria-label="رابط الربط"
                value={codeInfo.pair_url}
                onFocus={(event) => event.currentTarget.select()}
              />
              <Button variant="ghost" className="w-full" onClick={() => void copyLink()}>
                <Copy className="me-2 h-4 w-4" aria-hidden="true" />
                نسخ الرابط
              </Button>
            </div>
            <p className="flex items-center justify-center gap-2 text-xs text-slate-500">
              <KeyRound className="h-4 w-4" aria-hidden="true" />
              الكود يُستخدم مرة واحدة ويُلغى تلقائيًا بعد انتهاء الوقت.
            </p>
          </div>
        )}
      </Modal>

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
