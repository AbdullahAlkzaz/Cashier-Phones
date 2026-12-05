import { z } from "zod";

/** How a repair ticket is locked: no lock, a PIN/password, or a gesture pattern. */
export const LOCK_TYPES = ["none", "text", "pattern"] as const;
export type LockType = (typeof LOCK_TYPES)[number];

/** A gesture uses 4–9 distinct dots of the 3×3 grid. */
export const LOCK_PATTERN_MIN = 4;
export const LOCK_PATTERN_MAX = 9;
/** Longest PIN/password kept for a ticket. */
export const LOCK_TEXT_MAX = 32;

/**
 * Dot numbering on the 3×3 grid, from top-right to bottom-left (the shop draws RTL):
 *
 *   1  2  3     1 = top-right, 3 = top-left
 *   4  5  6     7 = bottom-right, 9 = bottom-left
 *   7  8  9
 *
 * The pattern is stored in `lock_code` as "1-5-9-8" — the dots in drawing order.
 */
export function lockPatternPoints(code: string | null | undefined): number[] {
  if (!code) return [];
  return code
    .split("-")
    .map((part) => Number(part))
    .filter((n) => Number.isInteger(n) && n >= 1 && n <= 9);
}

/** True for a well-formed gesture: 4–9 dots, each once, joined by "-". */
export function isValidLockPattern(code: string): boolean {
  return lockPatternError(code) === undefined;
}

/** Arabic reason the gesture is invalid; undefined when it is fine. */
export function lockPatternError(code: string): string | undefined {
  const text = code.trim();
  if (!text) return "ارسم النقش أو اكتب أرقامه";
  if (!/^[1-9](-[1-9])*$/.test(text)) return "أرقام النقش من 1 إلى 9 مفصولة بـ -";
  const points = lockPatternPoints(text);
  if (points.length > LOCK_PATTERN_MAX) return "النقش لا يزيد عن 9 نقط";
  if (points.length < LOCK_PATTERN_MIN) return "النقش لازم يكون من 4 نقط على الأقل";
  if (new Set(points).size !== points.length) return "لا يمكن تكرار نفس النقطة في النقش";
  return undefined;
}

/** Values of the two lock fields as they arrive from the UI or an old client. */
export type LockInput = {
  lock_type?: LockType | null | undefined;
  lock_code?: string | null | undefined;
};

/** Old clients send only `lock_code`: a code means PIN/password, no code means no lock. */
export function resolveLockType(
  lockType: LockType | null | undefined,
  lockCode: string | null | undefined,
): LockType {
  if (lockType === "none" || lockType === "text" || lockType === "pattern") return lockType;
  return lockCode?.trim() ? "text" : "none";
}

export const lockTypeSchema = z.enum(LOCK_TYPES, { message: "نوع القفل غير صحيح" });

/** PIN / password text (the gesture is validated by checkLockPair). */
export const lockCodeSchema = z
  .string()
  .trim()
  .max(LOCK_TEXT_MAX, `كود القفل أطول من ${LOCK_TEXT_MAX} حرف`);

/** Cross-field rule shared by create and update: `none` has no code, `pattern` is 4–9 distinct dots. */
export function checkLockPair(value: LockInput, ctx: z.RefinementCtx): void {
  const code = (value.lock_code ?? "").trim();
  const type = resolveLockType(value.lock_type, code);
  if (type === "none") {
    if (code)
      ctx.addIssue({ code: "custom", path: ["lock_code"], message: "امسح الكود أو اختر نوع القفل" });
    return;
  }
  if (!code) {
    if (type === "pattern")
      ctx.addIssue({ code: "custom", path: ["lock_code"], message: "ارسم النقش أو اكتب أرقامه" });
    return;
  }
  if (type === "pattern") {
    const message = lockPatternError(code);
    if (message) ctx.addIssue({ code: "custom", path: ["lock_code"], message });
  }
}
