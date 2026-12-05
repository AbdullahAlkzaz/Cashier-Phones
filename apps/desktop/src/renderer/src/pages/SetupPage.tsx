import { useState, type FormEvent } from "react";
import { api, ApiRequestError } from "../lib/api";
import { ar } from "../lib/ar";
import { Button, Card, Field, Input } from "../components/ui";

export function SetupPage({
  onDone,
  onConnect,
}: {
  onDone: () => void;
  onConnect?: () => void;
}) {
  const [shop, setShop] = useState("");
  const [pw, setPw] = useState("");
  const [pw2, setPw2] = useState("");
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);
  const [secrets, setSecrets] = useState<{
    recovery_code: string;
    lan_access_key: string;
  } | null>(null);
  const [saved, setSaved] = useState(false);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setErr("");
    if (pw !== pw2) return setErr(ar.setup.mismatch);
    setBusy(true);
    try {
      setSecrets(
        await api("/setup", {
          method: "POST",
          body: { password: pw, shop_name: shop || undefined },
        }),
      );
    } catch (e) {
      setErr(
        e instanceof ApiRequestError
          ? e.messageAr
          : "تعذر حفظ الإعداد الأولي. تحقق من اتصال الخادم وراجع سجل التشغيل.",
      );
    } finally {
      setBusy(false);
    }
  }

  if (secrets) {
    return (
      <Center>
        <Card className="w-[520px] space-y-5">
          <h1 className="text-2xl font-bold">{ar.setup.savedTitle}</h1>
          <p className="text-amber-700 bg-amber-50 rounded-xl p-3 text-sm">
            {ar.setup.savedWarn}
          </p>
          <Secret label={ar.setup.recovery} value={secrets.recovery_code} />
          <Secret label={ar.setup.lanKey} value={secrets.lan_access_key} />
          <label className="flex items-center gap-2 font-semibold">
            <input
              type="checkbox"
              checked={saved}
              onChange={(e) => setSaved(e.target.checked)}
              className="size-5"
            />
            {ar.setup.iSaved}
          </label>
          <Button disabled={!saved} onClick={onDone} className="w-full">
            {ar.setup.continue}
          </Button>
        </Card>
      </Center>
    );
  }

  return (
    <Center>
      <div className="w-[460px]">
        <form onSubmit={submit}>
          <Card className="space-y-4">
            <div className="text-center">
              <div className="text-4xl font-bold text-brand">{ar.appNameAr}</div>
              <h1 className="text-xl font-bold mt-2">{ar.setup.title}</h1>
              <p className="text-slate-500 text-sm mt-1">{ar.setup.subtitle}</p>
            </div>
            <Field label={ar.setup.shopName}>
              <Input value={shop} onChange={(e) => setShop(e.target.value)} />
            </Field>
            <Field label={ar.setup.password}>
              <Input
                type="password"
                value={pw}
                onChange={(e) => setPw(e.target.value)}
                autoFocus
              />
            </Field>
            <Field label={ar.setup.confirm} error={err}>
              <Input
                type="password"
                value={pw2}
                onChange={(e) => setPw2(e.target.value)}
              />
            </Field>
            <Button type="submit" disabled={busy || !pw} className="w-full">
              {ar.setup.submit}
            </Button>
          </Card>
        </form>
        {onConnect && (
          <div className="mt-3 text-center">
            <button
              type="button"
              onClick={onConnect}
              className="text-sm font-semibold text-brand underline underline-offset-2"
            >
              هذا جهاز صيانة؟ الاتصال بجهاز الكاشير
            </button>
          </div>
        )}
      </div>
    </Center>
  );
}

const Center = ({ children }: { children: React.ReactNode }) => (
  <div className="h-full grid place-items-center p-6">{children}</div>
);
const Secret = ({ label, value }: { label: string; value: string }) => (
  <div>
    <div className="text-sm font-semibold text-slate-600 mb-1">{label}</div>
    <div className="ltr-num select-all font-mono text-lg bg-slate-100 rounded-xl p-3 text-center break-all">
      {value}
    </div>
  </div>
);
