import { useEffect, useState } from "react";
import { Archive, LockKeyhole, Shield } from "lucide-react";
import {
  authEnforcedUpdateSchema,
  autoLockUpdateSchema,
  toAsciiDigits,
} from "@cashier/shared";
import { api, ApiRequestError } from "../../lib/api";
import { useOwner } from "../../lib/useOwner";
import { usePermissions } from "../../lib/usePermissions";
import { useToast } from "../../components/Toast";
import { SectionCard } from "../../components/SectionCard";
import { Button, Input, Modal } from "../../components/ui";
import { ErrorSummary } from "../../components/forms/ErrorSummary";
import { FormField } from "../../components/forms/FormField";
import { serverErrorsToFormErrors } from "../../components/forms/serverErrors";
import {
  useFormValidation,
  type FieldSpec,
  type FormError,
} from "../../components/forms/useFormValidation";

const SPECS: FieldSpec[] = [
  {
    id: "security-auto-lock",
    label: "القفل التلقائي (دقائق)",
    path: "auto_lock_minutes",
  },
];
type BackupItem = {
  id: string;
  at: string;
  size_bytes: number;
  has_images: boolean;
  is_safety: boolean;
  warnings: string[];
};

function backupDate(at: string): string {
  const date = new Date(at);
  return Number.isNaN(date.getTime())
    ? at
    : new Intl.DateTimeFormat("ar-EG-u-nu-latn", {
        dateStyle: "medium",
        timeStyle: "short",
        timeZone: "Africa/Cairo",
      }).format(date);
}

function backupSize(bytes: number): string {
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} ك.ب`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} م.ب`;
}

export function SecurityTab({
  minutes,
  enforced,
  onSaved,
  onEnforcementChanged,
}: {
  minutes: string;
  enforced: boolean;
  onSaved: (value: string) => void;
  onEnforcementChanged: (value: boolean) => void;
}) {
  const owner = useOwner();
  const toast = useToast();
  const form = useFormValidation();
  const [value, setValue] = useState(minutes || "10");
  const [busy, setBusy] = useState(false);
  const [enforcementBusy, setEnforcementBusy] = useState(false);
  const [enforcementValue, setEnforcementValue] = useState(enforced);
  const [enforcementError, setEnforcementError] = useState("");
  const { can } = usePermissions();
  const canBackup = owner.active && can("action.backup.manage");
  const [backups, setBackups] = useState<BackupItem[]>([]);
  const [backupLoading, setBackupLoading] = useState(true);
  const [backupBusy, setBackupBusy] = useState(false);
  const [backupError, setBackupError] = useState("");
  const [backupNotice, setBackupNotice] = useState("");
  const [restoreTarget, setRestoreTarget] = useState<BackupItem | null>(null);
  const [restoreBusy, setRestoreBusy] = useState(false);

  async function loadBackups() {
    setBackupLoading(true);
    try {
      const data = await api<{ items: BackupItem[] }>("/backups");
      setBackups(Array.isArray(data?.items) ? data.items : []);
      setBackupError("");
    } catch (e) {
      setBackupError(
        e instanceof ApiRequestError ? e.messageAr : "تعذر تحميل قائمة النسخ الاحتياطية",
      );
    } finally {
      setBackupLoading(false);
    }
  }

  useEffect(() => {
    if (canBackup) void loadBackups();
  }, [canBackup]);

  useEffect(() => {
    setValue(minutes || "10");
  }, [minutes]);

  useEffect(() => {
    setEnforcementValue(enforced);
  }, [enforced]);

  async function save() {
    if (busy) return;
    const text = toAsciiDigits(value).trim();
    const parsed = text === "" ? Number.NaN : Number(text);
    const local: FormError[] = [];
    if (!text || !Number.isFinite(parsed))
      local.push({
        fieldId: "security-auto-lock",
        label: "القفل التلقائي (دقائق)",
        message: "اكتب المدة بالأرقام",
      });
    if (!text || !Number.isFinite(parsed)) {
      form.validate(SPECS, null, {}, local);
      form.focusFirst();
      return;
    }
    const payload = { auto_lock_minutes: parsed };
    if (form.validate(SPECS, autoLockUpdateSchema, payload).length) {
      form.focusFirst();
      return;
    }
    setBusy(true);
    try {
      await owner.run(() =>
        api("/settings/auto-lock", {
          method: "PUT",
          body: payload,
        }),
      );
      onSaved(String(parsed));
      form.setErrors([]);
      toast.toast({ kind: "success", title: "تم حفظ إعدادات الأمان", message: "" });
    } catch (e) {
      const fields = e instanceof ApiRequestError
        ? serverErrorsToFormErrors(e, SPECS)
        : [];
      if (fields.length) {
        form.setErrors(fields);
        form.focusFirst();
      } else {
        toast.toast({
          kind: "error",
          title: "تعذر حفظ إعدادات الأمان",
          message: e instanceof ApiRequestError ? e.messageAr : "حدث خطأ",
          persistent: true,
        });
      }
    } finally {
      setBusy(false);
    }
  }

  async function toggleEnforcement() {
    if (enforcementBusy || !owner.active) return;
    const payload = authEnforcedUpdateSchema.parse({ enabled: !enforcementValue });
    setEnforcementError("");
    setEnforcementBusy(true);
    try {
      await owner.run(() =>
        api("/settings/auth-enforced", { method: "PUT", body: payload }),
      );
      setEnforcementValue(payload.enabled);
      onEnforcementChanged(payload.enabled);
      toast.toast({
        kind: "success",
        title: payload.enabled ? "تم تفعيل منع الصلاحيات" : "تم إيقاف منع الصلاحيات",
        message: "",
      });
    } catch (e) {
      const message = e instanceof ApiRequestError ? e.messageAr : "حدث خطأ";
      setEnforcementError(message);
      toast.toast({
        kind: "error",
        title: "تعذر تغيير منع الصلاحيات",
        message,
        persistent: true,
      });
    } finally {
      setEnforcementBusy(false);
    }
  }

  async function createNow() {
    if (backupBusy) return;
    setBackupBusy(true);
    setBackupError("");
    setBackupNotice("");
    try {
      await owner.run(() => api("/backups", { method: "POST" }));
      await loadBackups();
      setBackupNotice("تم إنشاء نسخة احتياطية جديدة");
      toast.toast({
        kind: "success",
        title: "تم إنشاء النسخة الاحتياطية",
        message: "",
      });
    } catch (e) {
      const message = e instanceof ApiRequestError ? e.messageAr : "تعذر إنشاء النسخة الاحتياطية";
      setBackupError(message);
      toast.toast({ kind: "error", title: "فشل النسخ الاحتياطي", message, persistent: true });
    } finally {
      setBackupBusy(false);
    }
  }

  async function confirmRestore() {
    if (!restoreTarget || restoreBusy) return;
    setRestoreBusy(true);
    setBackupError("");
    try {
      const id = restoreTarget.id;
      await owner.run(() => api(`/backups/${encodeURIComponent(id)}/restore`, { method: "POST" }));
      setRestoreTarget(null);
      await loadBackups();
      setBackupNotice("تم استرجاع النسخة بنجاح");
      toast.toast({ kind: "success", title: "تم الاسترجاع", message: "" });
    } catch (e) {
      const message = e instanceof ApiRequestError ? e.messageAr : "تعذر استرجاع النسخة";
      setBackupError(message);
      toast.toast({ kind: "error", title: "فشل الاسترجاع", message, persistent: true });
    } finally {
      setRestoreBusy(false);
    }
  }

  return (
    <div className="grid items-start gap-4 lg:grid-cols-2">
      <SectionCard
        icon={LockKeyhole}
        title="القفل التلقائي"
        helper="0 يعني بدون قفل؛ الجلسة تنتهي بعد 16 ساعة على أي حال."
      >
        <ErrorSummary form={form} />
        <FormField id="security-auto-lock" label="القفل التلقائي (دقائق)" form={form}>
          <Input
            type="number"
            min={0}
            max={960}
            inputMode="numeric"
            value={value}
            onChange={(event) => setValue(event.target.value)}
          />
        </FormField>
        <Button variant="primary" disabled={busy} onClick={() => void save()}>
          {busy ? "جاري الحفظ…" : "حفظ إعداد الأمان"}
        </Button>
      </SectionCard>

      <SectionCard
        icon={Shield}
        title="منع الصلاحيات"
        helper="يفرض الدخول والصلاحيات على كل الأجهزة. يمكن إيقافه هنا أو عبر كود الاسترجاع إذا نُسيت كلمة سر المالك."
      >
        <p className="flex items-center gap-2 text-sm text-slate-700">
          الحالة:
          <span
            className={`rounded-full px-2.5 py-0.5 text-xs font-semibold ${
              enforcementValue ? "bg-emerald-50 text-emerald-700" : "bg-slate-100 text-slate-600"
            }`}
          >
            {enforcementValue ? "مفعّل" : "غير مفعّل"}
          </span>
        </p>
        {!owner.active && (
          <p className="mt-2 text-xs text-slate-500">هذا الإعداد للمالك فقط.</p>
        )}
        {enforcementError && (
          <p role="alert" className="mt-2 text-sm text-red-700">
            {enforcementError}
          </p>
        )}
        {owner.active && (
          <Button
            variant={enforcementValue ? "danger" : "primary"}
            disabled={enforcementBusy}
            onClick={() => void toggleEnforcement()}
            className="mt-4"
          >
            {enforcementBusy
              ? "جاري التغيير…"
              : enforcementValue
                ? "إيقاف منع الصلاحيات"
                : "تفعيل منع الصلاحيات"}
          </Button>
        )}
      </SectionCard>


      {canBackup && (
        <SectionCard
          icon={Archive}
          className="lg:col-span-2"
          title="النسخ الاحتياطي"
          helper="النسخة تشمل قاعدة البيانات وكل الصور. الاسترجاع يأخذ نسخة أمان تلقائيًا قبل استبدال البيانات."
        >
          <div className="space-y-4">
            <Button variant="primary" disabled={backupBusy} onClick={() => void createNow()}>
              {backupBusy ? "جاري إنشاء النسخة…" : "نسخ احتياطي الآن"}
            </Button>

            {backupError && (
              <p role="alert" className="text-sm text-red-700">
                {backupError}
              </p>
            )}
            {backupNotice && (
              <p role="status" className="text-sm text-emerald-700">
                {backupNotice}
              </p>
            )}

            <div>
              <h3 className="mb-2 text-sm font-bold text-slate-700">النسخ المتاحة</h3>
              {backupLoading ? (
                <p className="text-sm text-slate-500">جاري تحميل النسخ…</p>
              ) : backups.length === 0 ? (
                <p className="text-sm text-slate-500">لا توجد نسخ احتياطية بعد.</p>
              ) : (
                <ul className="space-y-2">
                  {backups.map((item) => (
                    <li
                      key={item.id}
                      className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-line bg-white px-3 py-2 text-sm"
                    >
                      <div>
                        <p className="flex items-center gap-2 font-semibold text-slate-800">
                          {backupDate(item.at)}
                          {item.is_safety && (
                            <span className="rounded-full bg-amber-50 px-2 py-0.5 text-[11px] font-semibold text-amber-700">
                              نسخة أمان
                            </span>
                          )}
                        </p>
                        <p className="text-xs text-slate-500">
                          {backupSize(item.size_bytes)} · {item.has_images ? "فيها صور" : "بدون صور"}
                        </p>
                      </div>
                      <Button
                        variant="ghost"
                        className="h-9 px-3 text-xs"
                        disabled={restoreBusy}
                        onClick={() => setRestoreTarget(item)}
                      >
                        استرجاع
                      </Button>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </div>

          <Modal
            open={restoreTarget !== null}
            title="تأكيد الاسترجاع"
            size="sm"
            mode="form"
            onClose={() => setRestoreTarget(null)}
            footer={
              <>
                <Button
                  variant="ghost"
                  disabled={restoreBusy}
                  onClick={() => setRestoreTarget(null)}
                >
                  إلغاء
                </Button>
                <Button variant="warning" disabled={restoreBusy} onClick={() => void confirmRestore()}>
                  {restoreBusy ? "جاري الاسترجاع…" : "تأكيد الاسترجاع"}
                </Button>
              </>
            }
          >
            {restoreTarget && (
              <p className="text-sm leading-7 text-slate-700">
                سيستبدل الاسترجاع البيانات الحالية بالنسخة المؤرخة {backupDate(restoreTarget.at)}.
                ستُؤخذ نسخة أمان كاملة تلقائيًا قبل الاسترجاع. لا يمكن التراجع إلا بتلك النسخة.
              </p>
            )}
          </Modal>
        </SectionCard>
      )}
    </div>
  );
}
