import { ApiError } from "./api";
import {
  REMOTE_ACTION_BLOCKED_MESSAGE,
  REMOTE_OWNER_ONLY_MESSAGE,
  REMOTE_PASSWORD_ONLY_MESSAGE,
} from "./remoteAccess";

export type ApiErrorAction =
  | "none"
  | "clearSession"
  | "pairing"
  | "reenterKey"
  | "remoteAuthOff"
  | "remoteOwnerOnly";

export interface ApiErrorView {
  message: string;
  action: ApiErrorAction;
}

export const LOCAL_ONLY_MESSAGE =
  "هذه العملية متاحة على واي فاي المحل فقط";

export const FORBIDDEN_SCREEN_MESSAGE = "ليس لديك صلاحية لهذه الشاشة";

function remainingText(details: Record<string, unknown> | undefined): string {
  const remaining = details?.attempts_remaining;
  return typeof remaining === "number" ? ` (المتبقي ${remaining})` : "";
}

/** Always shows the server's message_ar; adds the next step for known codes. */
export function mapApiError(error: unknown): ApiErrorView {
  if (!(error instanceof ApiError)) {
    return {
      message: "تعذر الاتصال بالخادم. تحقق من الاتصال ثم حاول مرة أخرى.",
      action: "none",
    };
  }
  const message = error.messageAr;
  switch (error.code) {
    case "LOCAL_ONLY":
      return { message: LOCAL_ONLY_MESSAGE, action: "none" };
    case "FORBIDDEN":
      return { message: FORBIDDEN_SCREEN_MESSAGE, action: "none" };
    case "BAD_PAIRING_CODE":
      return {
        message: "كود الربط غير صحيح. راجع الأرقام الستة من جهاز الكاشير",
        action: "none",
      };
    case "PAIRING_CODE_EXPIRED":
      return {
        message: "انتهت صلاحية كود الربط. اطلب كودًا جديدًا من جهاز الكاشير",
        action: "none",
      };
    case "LOCKED":
      return {
        message: message || "محاولات كثيرة. حاول بعد قليل",
        action: "none",
      };
    case "BAD_SECRET":
      return {
        message: `${message}${remainingText(error.details)}`,
        action: "none",
      };
    case "BAD_LOGIN":
      // Login credential failure (unified remote response). Distinct by code, not HTTP status:
      // SESSION_INVALID = expired/invalid existing session => clearSession.
      // BAD_LOGIN/BAD_SECRET = failed login attempt => no session/pairing clear.
      return { message: message || "بيانات الدخول غير صحيحة", action: "none" };
    case "SESSION_INVALID":
      return {
        message: `${message}. سجّل الدخول من جديد`,
        action: "clearSession",
      };
    case "SESSION_LOCKED":
      return {
        message: "الجلسة اتقفلت بعد فترة خمول. سجّل الدخول من جديد.",
        action: "clearSession",
      };
    case "DEVICE_REVOKED":
    case "DEVICE_TOKEN_INVALID":
      return {
        message: `${message}؛ أعد الربط`,
        action: "pairing",
      };
    case "BAD_ACCESS_KEY":
      return {
        message: `${message}. أدخل مفتاح الشبكة مرة أخرى`,
        action: "reenterKey",
      };
    case "REMOTE_NEEDS_AUTH":
      return {
        message: `${message}. فعّل نظام الدخول من جهاز الكاشير قبل الوصول البعيد`,
        action: "remoteAuthOff",
      };
    case "REMOTE_OWNER_ONLY":
      return { message: REMOTE_OWNER_ONLY_MESSAGE, action: "remoteOwnerOnly" };
    case "REMOTE_PASSWORD_ONLY":
      return { message: REMOTE_PASSWORD_ONLY_MESSAGE, action: "none" };
    case "REMOTE_ACTION_BLOCKED":
      return { message: REMOTE_ACTION_BLOCKED_MESSAGE, action: "none" };
    case "REPAIR_ASSIGNED_TO_OTHER":
      return { message: message || "التذكرة دي على فني تاني", action: "none" };
    default:
      if (error.status === 403) {
        return { message: FORBIDDEN_SCREEN_MESSAGE, action: "none" };
      }
      return { message, action: "none" };
  }
}
