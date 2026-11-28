import { useState } from "react";
import { Link2 } from "lucide-react";
import { pairDeviceSchema, toAsciiDigits } from "@cashier/shared";
import { ApiRequestError } from "../../lib/api";
import { ar } from "../../lib/ar";
import { Button, Input } from "../ui";
import { ErrorSummary } from "../forms/ErrorSummary";
import { FormField } from "../forms/FormField";
import { serverErrorsToFormErrors } from "../forms/serverErrors";
import { useFormValidation, type FieldSpec } from "../forms/useFormValidation";

const SPECS: FieldSpec[] = [
  { id: "pair-code", label: "كود الربط", path: "code" },
  { id: "pair-name", label: "اسم الجهاز", path: "name" },
  { id: "pair-lan-key", label: "مفتاح الشبكة", path: "lan_key" },
];

export function PairingScreen({
  defaultName,
  defaultLanKey,
  onPair,
}: {
  defaultName?: string;
  defaultLanKey?: string;
  onPair: (input: { code: string; name: string; lan_key: string }) => Promise<void>;
}) {
  const [code, setCode] = useState("");
  const [name, setName] = useState(defaultName ?? "");
  const [lanKey, setLanKey] = useState(defaultLanKey ?? "");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const form = useFormValidation();

  async function submit() {
    if (busy) return;
    const body = {
      code: toAsciiDigits(code),
      name: name.trim(),
      lan_key: lanKey.trim(),
    };
    if (form.validate(SPECS, pairDeviceSchema, body).length) {
      form.focusFirst();
      return;
    }
    setBusy(true);
    setError("");
    try {
      await onPair(body);
    } catch (e) {
      if (e instanceof ApiRequestError) {
        const fields = serverErrorsToFormErrors(e, SPECS);
        if (fields.length) form.setErrors(fields);
        else setError(e.messageAr);
      } else setError("تعذر ربط الجهاز. حاول مرة أخرى");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="grid h-full place-items-center overflow-y-auto bg-surface p-6" dir="rtl">
      <div className="w-full max-w-lg rounded-2xl border border-slate-200 bg-white p-6 shadow-sm">
        <div className="mb-5 text-center">
          <Link2 className="mx-auto h-9 w-9 text-brand" aria-hidden="true" />
          <h1 className="mt-2 text-2xl font-bold text-slate-900">ربط الجهاز</h1>
          <p className="mt-1 text-sm text-slate-600">
            اطلب كود الربط من المالك من شاشة الموظفين والأجهزة، ثم اكتبه مع اسم الجهاز ومفتاح الشبكة.
          </p>
        </div>
        <ErrorSummary form={form} />
        <div className="space-y-4">
          <FormField id="pair-code" label="كود الربط" form={form}>
            <Input
              inputMode="numeric"
              value={code}
              onChange={(event) => setCode(toAsciiDigits(event.target.value).replace(/\D/g, "").slice(0, 6))}
              placeholder="000000"
            />
          </FormField>
          <FormField id="pair-name" label="اسم الجهاز" form={form}>
            <Input value={name} onChange={(event) => setName(event.target.value)} placeholder="جهاز الصيانة" />
          </FormField>
          <FormField id="pair-lan-key" label="مفتاح الشبكة" form={form}>
            <Input value={lanKey} onChange={(event) => setLanKey(event.target.value)} />
          </FormField>
        </div>
        {error && (
          <div role="alert" className="mt-4 rounded-xl border border-red-200 bg-red-50 p-3 text-sm text-red-700">
            {error}
          </div>
        )}
        <Button variant="success" disabled={busy} onClick={() => void submit()} className="mt-6 w-full">
          {busy ? "جارٍ الربط…" : "ربط الجهاز"}
        </Button>
        <p className="mt-3 text-center text-xs text-slate-500">
          التطبيق: {ar.appNameAr}
        </p>
      </div>
    </div>
  );
}
