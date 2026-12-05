import { useEffect, useState } from "react";
import { isValidLockPattern, lockPatternPoints, type LockType } from "@cashier/shared";
import {
  LockPatternGrid,
  lockSequenceText,
} from "./LockPatternGrid";

const linkButton = "text-brand underline hover:text-brand-dark";

/**
 * How a ticket's lock is shown in the details: masked until «إظهار».
 * A PIN/password appears as text with «نسخ»; a gesture is drawn with arrows and numbered dots.
 * Old tickets carry `lock_type = 'text'`, so they look exactly as they did.
 */
export function LockCodeView({
  lockType,
  lockCode,
}: {
  lockType?: LockType | null | undefined;
  lockCode: string | null | undefined;
}) {
  const [shown, setShown] = useState(false);
  const [copyState, setCopyState] = useState<"idle" | "copied" | "failed">("idle");
  const code = lockCode?.trim() ? lockCode.trim() : null;
  // Missing type (old API payloads) falls back to what the value looks like.
  const type: LockType = lockType ?? (code ? "text" : "none");
  const pattern = type === "pattern" && code && isValidLockPattern(code) ? lockPatternPoints(code) : null;

  useEffect(() => {
    setShown(false);
    setCopyState("idle");
  }, [lockType, lockCode]);

  if (type === "none" || !code)
    return <span className="text-slate-500">بدون قفل</span>;

  if (!shown)
    return (
      <>
        <strong className="ltr-num">••••</strong>{" "}
        <button type="button" className={linkButton} onClick={() => setShown(true)}>
          إظهار
        </button>
      </>
    );

  if (pattern) {
    const sequence = lockSequenceText(pattern);
    return (
      <div className="mt-2 space-y-2">
        <LockPatternGrid points={pattern} withArrows label={`نقش القفل: ${sequence}`} />
        <div className="text-sm text-slate-700">
          النقش: <strong className="ltr-num">{sequence}</strong>
        </div>
        <button type="button" className={linkButton} onClick={() => setShown(false)}>
          إخفاء
        </button>
      </div>
    );
  }

  async function copy() {
    try {
      await navigator.clipboard.writeText(code!);
      setCopyState("copied");
    } catch {
      setCopyState("failed");
    }
  }

  return (
    <span className="inline-flex flex-wrap items-center gap-2">
      <strong className="ltr-num">{code}</strong>
      <button type="button" className={linkButton} onClick={() => void copy()}>
        نسخ
      </button>
      <button type="button" className={linkButton} onClick={() => setShown(false)}>
        إخفاء
      </button>
      {copyState === "copied" && <span className="text-xs text-emerald-700">تم النسخ</span>}
      {copyState === "failed" && <span className="text-xs text-red-700">تعذر النسخ</span>}
    </span>
  );
}
