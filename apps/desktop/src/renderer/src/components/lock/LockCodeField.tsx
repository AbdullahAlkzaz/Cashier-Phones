import { LOCK_TEXT_MAX, lockPatternPoints, toAsciiDigits, type LockType } from "@cashier/shared";
import { Button, Input } from "../ui";
import {
  LockPatternGrid,
  lockDigitsToPattern,
  lockSequenceText,
} from "./LockPatternGrid";

export type LockValue = { lockType: LockType; code: string };

const LOCK_TYPE_LABEL: Record<LockType, string> = {
  none: "بدون قفل",
  text: "PIN أو كلمة سر",
  pattern: "نقش",
};
const LOCK_TYPE_ORDER: LockType[] = ["none", "text", "pattern"];

/**
 * Lock entry for intake / edit: «بدون / PIN أو كلمة سر / نقش».
 * A gesture is stored as dot numbers "1-5-9-8"; the grid and the small digits box draw the same value.
 */
export function LockCodeField({
  value,
  onChange,
  error,
  id = "lock_code",
  label = "كود القفل",
  hidePattern = false,
}: {
  value: LockValue;
  onChange: (next: LockValue) => void;
  /** Message shown under the field (form validation or server error). */
  error?: string | undefined;
  id?: string;
  label?: string;
  /** Hide the gesture-pattern branch so the caller can lay it out beside the type field. */
  hidePattern?: boolean;
}) {
  const { lockType, code } = value;
  const points = lockPatternPoints(code);
  const digits = points.join("");
  const tooShort =
    lockType === "pattern" && points.length > 0 && points.length < 4
      ? "النقش لازم يكون من 4 نقط على الأقل"
      : undefined;
  const shownError = error || tooShort;

  function pickType(next: LockType) {
    if (next === lockType) return;
    onChange({ lockType: next, code: "" });
  }
  function addPoint(dot: number) {
    if (points.includes(dot) || points.length >= 9) return;
    onChange({ lockType: "pattern", code: [...points, dot].join("-") });
  }
  function typeDigits(text: string) {
    onChange({ lockType: "pattern", code: lockDigitsToPattern(toAsciiDigits(text)) });
  }

  return (
    <div className="space-y-2">
      <span className="block text-[13px] font-semibold text-slate-600">{label}</span>
      <div role="group" aria-label={label} className="flex flex-wrap gap-2">
        {LOCK_TYPE_ORDER.map((type) => (
          <button
            key={type}
            type="button"
            aria-pressed={lockType === type}
            onClick={() => pickType(type)}
            className={`rounded-full border px-4 py-1.5 text-sm font-semibold ${
              lockType === type
                ? "border-brand bg-brand text-white"
                : "border-line bg-white text-slate-600"
            }`}
          >
            {LOCK_TYPE_LABEL[type]}
          </button>
        ))}
      </div>
      <div
        id={id}
        tabIndex={-1}
        aria-invalid={shownError ? true : undefined}
        aria-describedby={shownError ? `${id}-err` : undefined}
        className="space-y-2 outline-none"
      >
        {lockType === "none" && (
          <div className="text-sm text-slate-500">الجهاز بدون قفل.</div>
        )}
        {lockType === "text" && (
          <Input
            id={`${id}-input`}
            aria-label="كود القفل (PIN أو كلمة سر)"
            maxLength={LOCK_TEXT_MAX}
            value={code}
            onChange={(event) => onChange({ lockType, code: toAsciiDigits(event.target.value) })}
          />
        )}
        {lockType === "pattern" && !hidePattern && (
          <>
            <LockPatternGrid
              points={points}
              onPoint={addPoint}
              interactive
              showAllNumbers
              label="ارسم نقش القفل"
            />
            <div className="text-sm text-slate-700">
              التسلسل: <strong className="ltr-num">{points.length ? lockSequenceText(points) : "—"}</strong>
            </div>
            <div className="flex flex-wrap items-end gap-3">
              <label className="block text-xs font-semibold text-slate-600">
                أو اكتب الأرقام
                <Input
                  aria-label="أرقام النقش"
                  inputMode="numeric"
                  maxLength={9}
                  className="mt-1 h-10 w-28"
                  value={digits}
                  onChange={(event) => typeDigits(event.target.value)}
                />
              </label>
              <Button
                variant="ghost"
                className="h-10 px-3"
                onClick={() => onChange({ lockType: "pattern", code: "" })}
              >
                مسح
              </Button>
            </div>
          </>
        )}
      </div>
      {shownError && (
        <div id={`${id}-err`} role="alert" className="text-sm text-red-600">
          {shownError}
        </div>
      )}
    </div>
  );
}
