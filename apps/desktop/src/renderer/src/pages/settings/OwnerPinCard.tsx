import { useState } from "react";
import { KeyRound } from "lucide-react";
import { ownerPinSetSchema, toAsciiDigits } from "@cashier/shared";
import { api, ApiRequestError } from "../../lib/api";
import { useOwner } from "../../lib/useOwner";
import { useToast } from "../../components/Toast";
import { SectionCard } from "../../components/SectionCard";
import { Button, Input } from "../../components/ui";
import { ErrorSummary } from "../../components/forms/ErrorSummary";
import { FormField } from "../../components/forms/FormField";
import { serverErrorsToFormErrors } from "../../components/forms/serverErrors";
import { useFormValidation, type FieldSpec } from "../../components/forms/useFormValidation";

const PIN_SPECS: FieldSpec[] = [
  { id: "owner-pin", label: "PIN الجديد", path: "pin" },
  { id: "owner-pin-current", label: "كلمة السر الحالية", path: "current_password" },
];

export function OwnerPinCard() {
  const owner = useOwner();
  const toast = useToast();
  const pinForm = useFormValidation();
  const [pin, setPin] = useState("");
  const [currentPassword, setCurrentPassword] = useState("");
  const [pinBusy, setPinBusy] = useState(false);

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
    <SectionCard
      icon={KeyRound}
      title="PIN المالك"
      helper="6 أرقام. يُحفظ مشفّرًا ولا يظهر مرة أخرى؛ تحتاج كلمة السر الحالية لتغييره."
    >
      <ErrorSummary form={pinForm} />
      <div className="max-w-sm space-y-3">
        <FormField id="owner-pin" label="PIN الجديد" form={pinForm}>
          <Input
            type="password"
            inputMode="numeric"
            maxLength={6}
            autoComplete="new-password"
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
      <Button variant="primary" disabled={pinBusy} onClick={() => void savePin()} className="mt-4">
        {pinBusy ? "جاري الحفظ…" : "حفظ PIN المالك"}
      </Button>
    </SectionCard>
  );
}
