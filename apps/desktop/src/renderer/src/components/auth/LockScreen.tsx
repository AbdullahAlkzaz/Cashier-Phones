import { useState } from "react";
import { LogIn, LockKeyhole } from "lucide-react";
import { toAsciiDigits } from "@cashier/shared";
import { ApiRequestError } from "../../lib/api";
import { Button, Input } from "../ui";
import { ErrorSummary } from "../forms/ErrorSummary";
import { FormField } from "../forms/FormField";
import { useFormValidation, type FieldSpec, type FormError } from "../forms/useFormValidation";

const SPECS: FieldSpec[] = [{ id: "unlock-secret", label: "رمز الفتح" }];

/** Same single field as login; the server verifies the session owner's secret. */
export function LockScreen({
  onUnlock,
}: {
  onUnlock: (secret: string) => Promise<void>;
}) {
  const [value, setValue] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [attempts, setAttempts] = useState<number | null>(null);
  const form = useFormValidation();

  async function submit() {
    if (busy) return;
    const local: FormError[] = [];
    if (!value)
      local.push({
        fieldId: "unlock-secret",
        label: "رمز الفتح",
        message: "اكتب رمز الفتح",
      });
    if (form.validate(SPECS, null, {}, local).length) {
      form.focusFirst();
      return;
    }
    setBusy(true);
    setError("");
    setAttempts(null);
    try {
      await onUnlock(value);
    } catch (e) {
      if (e instanceof ApiRequestError) {
        setError(e.messageAr);
        const remaining = e.details?.attempts_remaining;
        setAttempts(typeof remaining === "number" ? remaining : null);
      } else setError("تعذر فتح الجلسة. حاول مرة أخرى");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div
      className="fixed inset-0 z-[200] grid place-items-center bg-slate-950/50 p-4 backdrop-blur-sm"
      role="dialog"
      aria-modal="true"
      aria-labelledby="lock-title"
      dir="rtl"
    >
      <div className="w-full max-w-md rounded-2xl bg-white p-6 shadow-2xl">
        <div className="text-center">
          <LockKeyhole className="mx-auto h-9 w-9 text-brand" aria-hidden="true" />
          <h2 id="lock-title" className="mt-2 text-xl font-bold text-slate-900">
            الجلسة مقفلة
          </h2>
          <p className="mt-1 text-sm text-slate-600">أدخل الرمز للعودة إلى العمل.</p>
        </div>
        <div className="mt-5">
          <ErrorSummary form={form} />
          <FormField id="unlock-secret" label="رمز الفتح" form={form}>
            <Input
              type="password"
              autoFocus
              value={value}
              placeholder="••••••"
              onChange={(event) => {
                setValue(toAsciiDigits(event.target.value));
                form.clear("unlock-secret");
              }}
              onKeyDown={(event) => {
                if (event.key === "Enter") void submit();
              }}
            />
          </FormField>

          {error && (
            <div role="alert" className="mt-4 rounded-xl border border-red-200 bg-red-50 p-3 text-sm text-red-700">
              {error}
              {attempts !== null && (
                <span className="mt-1 block font-semibold">المحاولات المتبقية: {attempts}</span>
              )}
            </div>
          )}

          <Button variant="success" disabled={busy} onClick={() => void submit()} className="mt-5 w-full">
            <LogIn className="h-4 w-4" aria-hidden="true" />
            {busy ? "جارٍ الدخول…" : "دخول"}
          </Button>
        </div>
      </div>
    </div>
  );
}
