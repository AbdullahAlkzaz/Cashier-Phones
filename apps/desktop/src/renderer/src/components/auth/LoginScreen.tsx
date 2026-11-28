import { useState } from "react";
import { LogIn } from "lucide-react";
import { toAsciiDigits } from "@cashier/shared";
import { ApiRequestError } from "../../lib/api";
import { ar } from "../../lib/ar";
import { Button, Input } from "../ui";
import { ErrorSummary } from "../forms/ErrorSummary";
import { FormField } from "../forms/FormField";
import { useFormValidation, type FieldSpec, type FormError } from "../forms/useFormValidation";

const SPECS: FieldSpec[] = [{ id: "login-secret", label: "رمز الدخول" }];

/** One field for everyone: the server decides whether it is a staff PIN, owner PIN or password. */
export function LoginScreen({
  onLogin,
}: {
  onLogin: (secret: string) => Promise<void>;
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
        fieldId: "login-secret",
        label: "رمز الدخول",
        message: "اكتب رمز الدخول",
      });
    if (form.validate(SPECS, null, {}, local).length) {
      form.focusFirst();
      return;
    }
    setBusy(true);
    setError("");
    setAttempts(null);
    try {
      await onLogin(value);
    } catch (e) {
      if (e instanceof ApiRequestError) {
        setError(e.messageAr);
        const remaining = e.details?.attempts_remaining;
        setAttempts(typeof remaining === "number" ? remaining : null);
      } else setError("تعذر الدخول. حاول مرة أخرى");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="grid h-full place-items-center overflow-y-auto bg-surface p-6" dir="rtl">
      <div className="w-full max-w-md space-y-5">
        <div className="text-center">
          <div className="text-4xl font-black text-navy">{ar.appNameAr}</div>
          <p className="mt-2 text-sm text-slate-600">أدخل رمز الدخول للمتابعة</p>
        </div>

        <div className="rounded-2xl border border-slate-200 bg-white p-6 shadow-sm">
          <ErrorSummary form={form} />
          <FormField id="login-secret" label="رمز الدخول" form={form}>
            <Input
              type="password"
              autoFocus
              value={value}
              placeholder="••••••"
              onChange={(event) => {
                setValue(toAsciiDigits(event.target.value));
                form.clear("login-secret");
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

          <Button
            variant="success"
            disabled={busy}
            onClick={() => void submit()}
            className="mt-5 w-full"
          >
            <LogIn className="h-4 w-4" aria-hidden="true" />
            {busy ? "جارٍ الدخول…" : "دخول"}
          </Button>
        </div>
      </div>
    </div>
  );
}
