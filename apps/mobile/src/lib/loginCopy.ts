import type { ConnectionMode } from "./connection";

export type LoginCopy = {
  subtitle: string;
  label: string;
  placeholder: string;
  emptyMessage: string;
};

export function getLoginCopy(mode: ConnectionMode): LoginCopy {
  if (mode === "tailscale") {
    return {
      subtitle: "أدخل كلمة المرور للمتابعة.",
      label: "كلمة المرور",
      placeholder: "كلمة المرور",
      emptyMessage: "أدخل كلمة المرور",
    };
  }
  return {
    subtitle: "استخدم رمز دخول الكاشير أو كلمة سر المالك. يتم تسجيل الخروج تلقائيًا بعد مدة عدم الاستخدام.",
    label: "رمز الدخول",
    placeholder: "رمز الدخول أو كلمة السر",
    emptyMessage: "أدخل رمز الدخول",
  };
}
