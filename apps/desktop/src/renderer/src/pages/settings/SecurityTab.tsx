import { useEffect, useState } from "react";
import { KeyRound, LockKeyhole, Shield } from "lucide-react";
import {
  autoLockUpdateSchema,
  ownerPinSetSchema,
  toAsciiDigits,
} from "@cashier/shared";
import { api, ApiRequestError } from "../../lib/api";
import { useOwner } from "../../lib/useOwner";
import { useToast } from "../../components/Toast";
import { SectionCard } from "../../components/SectionCard";
import { Button, Input } from "../../components/ui";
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
const PIN_SPECS: FieldSpec[] = [
  { id: "owner-pin", label: "PIN المالك", path: "pin" },
  { id: "owner-pin-current", label: "كلمة السر الحالية", path: "current_password" },
];

export function SecurityTab({
  minutes,
  onSaved,
}: {
  minutes: string;
  onSaved: (value: string) => void;
}) {
  const owner = useOwner();
  const toast = useToast();
  const form = useFormValidation();
  const pinForm = useFormValidation();
  const [value, setValue] = useState(minutes || "10");
  const [pin, setPin] = useState("");
  const [currentPassword, setCurrentPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [pinBusy, setPinBusy] = useState(false);

  useEffect(() => {
    setValue(minutes || "10");
  }, [minutes]);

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

  async function savePin() {
    if (pinBusy) return;
    const payload = { pin: toAsciiDigits(pin), current_password: currentPassword };
    if (pinForm.validate(PIN_SPECS, ownerPinSetSchema, payload).length) {
      pinForm.focusFirst();
      return;
    }
    setPinBusy(true);
    try {
      await owner.run(() =>
        api("/auth/owner-pin", { method: "POST", body: payload }),
      );
      pinForm.setErrors([]);
      setPin("");
      setCurrentPassword("");
      toast.toast({ kind: "success", title: "تم حفظ PIN المالك", message: "" });
    } catch (e) {
      const fields = e instanceof ApiRequestError
        ? serverErrorsToFormErrors(e, PIN_SPECS)
        : [];
      if (fields.length) {
        pinForm.setErrors(fields);
        pinForm.focusFirst();
      } else {
        toast.toast({
          kind: "error",
          title: "تعذر حفظ PIN المالك",
          message: e instanceof ApiRequestError ? e.messageAr : "حدث خطأ",
          persistent: true,
        });
      }
    } finally {
      setPinBusy(false);
    }
  }

  return (
    <div className="grid gap-4 lg:grid-cols-2">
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
        <Button variant="success" disabled={busy} onClick={() => void save()}>
          {busy ? "جاري الحفظ…" : "حفظ إعداد الأمان"}
        </Button>
      </SectionCard>

      <SectionCard
        icon={KeyRound}
        title="PIN المالك"
        helper="6 أرقام. يُحفظ مشفّرًا ولا يظهر مرة أخرى؛ تحتاج كلمة السر الحالية لتغييره."
      >
        <ErrorSummary form={pinForm} />
        <div className="space-y-3">
          <FormField id="owner-pin" label="PIN المالك" form={pinForm}>
            <Input
              type="password"
              inputMode="numeric"
              value={pin}
              onChange={(event) => setPin(event.target.value)}
            />
          </FormField>
          <FormField id="owner-pin-current" label="كلمة السر الحالية" form={pinForm}>
            <Input
              type="password"
              value={currentPassword}
              onChange={(event) => setCurrentPassword(event.target.value)}
            />
          </FormField>
        </div>
        <Button variant="success" disabled={pinBusy} onClick={() => void savePin()} className="mt-4">
          {pinBusy ? "جاري الحفظ…" : "حفظ PIN المالك"}
        </Button>
      </SectionCard>

      <SectionCard icon={Shield} title="منع الصلاحيات">
        <p className="text-sm text-slate-600">
          منع الصلاحيات: غير مفعّل — يتفعّل بعد إضافة شاشة الدخول
        </p>
        <p className="text-xs text-slate-500">
          هذه المعلومة للقراءة فقط؛ لا يوجد زر لتغييرها في هذه المرحلة.
        </p>
      </SectionCard>
    </div>
  );
}
