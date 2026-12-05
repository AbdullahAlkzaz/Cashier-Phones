import { useState } from "react";
import { Link2 } from "lucide-react";
import { pairDeviceRequestSchema, toAsciiDigits } from "@cashier/shared";
import { ApiRequestError } from "../../lib/api";
import {
  normalizeServerAddress,
  getApiBase,
} from "../../lib/connection";
import { parsePairLink } from "../../lib/pairing";
import { ar } from "../../lib/ar";
import { Button, Input } from "../ui";
import { ErrorSummary } from "../forms/ErrorSummary";
import { FormField } from "../forms/FormField";
import { serverErrorsToFormErrors } from "../forms/serverErrors";
import {
  useFormValidation,
  type FieldSpec,
  type FormError,
} from "../forms/useFormValidation";

const SPECS: FieldSpec[] = [
  { id: "pair-address", label: "عنوان جهاز الكاشير", path: "address" },
  { id: "pair-code", label: "كود الربط", path: "code" },
];

export interface PairingScreenInput {
  code: string;
  name: string;
  serverUrl: string;
}

/**
 * First-run connection screen for the repair PC and any desktop client:
 * server address + 6-digit code. The LAN key is never asked for here; a link
 * pasted from the owner fills the address and code automatically.
 */
export function PairingScreen({
  defaultName,
  onPair,
  onCancel,
}: {
  defaultName?: string;
  onPair: (input: PairingScreenInput) => Promise<void>;
  onCancel?: () => void;
}) {
  const name = defaultName?.trim() || "جهاز الصيانة";
  const [address, setAddress] = useState(() => getApiBase());
  const [code, setCode] = useState("");
  const [link, setLink] = useState("");
  const [linkError, setLinkError] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const form = useFormValidation();

  function applyLink(value: string) {
    setLink(value);
    if (!value.trim().toLowerCase().startsWith("cashier://")) {
      setLinkError("");
      return;
    }
    const parsed = parsePairLink(value);
    if (!parsed) {
      setLinkError("رابط الربط غير صحيح");
      return;
    }
    setLinkError("");
    setCode(parsed.code);
    if (parsed.address) setAddress(parsed.address);
    form.clear("pair-address");
    form.clear("pair-code");
  }

  async function submit() {
    if (busy) return;
    setError("");

    const local: FormError[] = [];
    let serverUrl = "";
    try {
      serverUrl = normalizeServerAddress(address);
    } catch (e) {
      local.push({
        fieldId: "pair-address",
        label: "عنوان جهاز الكاشير",
        message: e instanceof Error ? e.message : "عنوان جهاز الكاشير غير صحيح",
      });
    }
    const digits = toAsciiDigits(code).replace(/\D/g, "");
    const body = { code: digits, name };
    if (
      form.validate(SPECS, pairDeviceRequestSchema, body, local).length
    ) {
      form.focusFirst();
      return;
    }

    setBusy(true);
    try {
      await onPair({ code: digits, name, serverUrl });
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
            اكتب عنوان جهاز الكاشير وكود الربط من المالك. يمكنك لصق رابط الربط
            بدل كتابة الاثنين.
          </p>
        </div>
        <ErrorSummary form={form} />
        <div className="space-y-4">
          <label className="block">
            <span className="mb-1.5 block text-[13px] font-semibold text-slate-600">
              رابط الربط (اختياري)
            </span>
            <Input
              dir="ltr"
              value={link}
              onChange={(event) => applyLink(event.target.value)}
              placeholder="cashier://pair?..."
            />
            {linkError && (
              <span role="alert" className="mt-1 block text-sm text-red-600">
                {linkError}
              </span>
            )}
          </label>
          <FormField id="pair-address" label="عنوان جهاز الكاشير" form={form}>
            <Input
              dir="ltr"
              value={address}
              onChange={(event) => setAddress(event.target.value)}
              placeholder="http://192.168.1.2:4800"
            />
          </FormField>
          <FormField id="pair-code" label="كود الربط" form={form}>
            <Input
              inputMode="numeric"
              value={code}
              onChange={(event) =>
                setCode(
                  toAsciiDigits(event.target.value).replace(/\D/g, "").slice(0, 6),
                )
              }
              placeholder="000000"
            />
          </FormField>
          <p className="text-xs text-slate-500">
            سيتم ربط هذا الجهاز باسم: <strong>{name}</strong>
          </p>
        </div>
        {error && (
          <div role="alert" className="mt-4 rounded-xl border border-red-200 bg-red-50 p-3 text-sm text-red-700">
            {error}
          </div>
        )}
        <Button variant="success" disabled={busy} onClick={() => void submit()} className="mt-6 w-full">
          {busy ? "جارٍ الربط…" : "ربط الجهاز"}
        </Button>
        {onCancel && (
          <Button variant="ghost" disabled={busy} onClick={onCancel} className="mt-2 w-full">
            رجوع
          </Button>
        )}
        <p className="mt-3 text-center text-xs text-slate-500">
          التطبيق: {ar.appNameAr}
        </p>
      </div>
    </div>
  );
}
