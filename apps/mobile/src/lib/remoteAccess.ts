export const REMOTE_OWNER_ONLY_MESSAGE = "هذا الوصول للمالك فقط";
export const REMOTE_PASSWORD_ONLY_MESSAGE = "من بعيد استخدم كلمة سر المالك (وليس PIN)";
export const REMOTE_ACTION_BLOCKED_MESSAGE = "هذه العملية غير متاحة عبر الوصول البعيد";

export type RemoteAccessCode =
  | "REMOTE_OWNER_ONLY"
  | "REMOTE_PASSWORD_ONLY"
  | "REMOTE_ACTION_BLOCKED";

export function isRemoteAccessCode(code: string): code is RemoteAccessCode {
  return (
    code === "REMOTE_OWNER_ONLY" ||
    code === "REMOTE_PASSWORD_ONLY" ||
    code === "REMOTE_ACTION_BLOCKED"
  );
}
