import { useEffect, useState } from "react";
import {
  api,
  ApiRequestError,
  hasOwnerToken,
  onOwnerTokenChange,
  setOwnerToken,
} from "../lib/api";
import { Button, Field, Input } from "./ui";
import { KeyRound } from "lucide-react";

export function OwnerUnlock({ compact = false }: { compact?: boolean }) {
  // Kept as a compatibility export for older callers; verification is now modal/global.
  if (compact) return null;
  const [active, setActive] = useState(hasOwnerToken());
  const [password, setPassword] = useState("");
  const [message, setMessage] = useState("");
  useEffect(() => {
    const unsubscribe = onOwnerTokenChange(setActive);
    return () => {
      unsubscribe();
    };
  }, []);
  if (active)
    return (
      <div className="flex items-center gap-2 text-sm text-emerald-700">
        <KeyRound className="h-4 w-4" aria-hidden="true" />
        <span>صلاحية المالك نشطة</span>
      </div>
    );
  async function unlock() {
    setMessage("");
    try {
      const result = await api<{ token: string }>("/owner/unlock", {
        method: "POST",
        body: { password },
      });
      setOwnerToken(result.token);
      setPassword("");
      setMessage("تم فتح الصلاحية لمدة 10 دقائق من آخر نشاط");
    } catch (error) {
      setMessage(
        error instanceof ApiRequestError
          ? error.messageAr
          : "تعذر فتح صلاحية المالك",
      );
    }
  }
  return (
    <div
      className={`rounded-xl border border-amber-200 bg-amber-50 p-3 ${compact ? "" : "md:col-span-4"}`}
    >
      <div className="flex flex-wrap items-end gap-3">
        <Field label="كلمة سر المالك">
          <Input
            type="password"
            value={password}
            onChange={(event) => setPassword(event.target.value)}
          />
        </Field>
        <Button
          type="button"
          disabled={!password}
          onClick={() => void unlock()}
        >
          <KeyRound className="ml-2 inline-block h-4 w-4" aria-hidden="true" />
          فتح الصلاحية
        </Button>
        {message && (
          <span className="pb-2 text-sm text-amber-800">{message}</span>
        )}
      </div>
    </div>
  );
}
