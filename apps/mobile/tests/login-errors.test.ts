import { describe, expect, it } from "vitest";
import { ApiError } from "../src/lib/api";
import { mapApiError } from "../src/lib/errors";
import { getLoginCopy } from "../src/lib/loginCopy";

describe("login/auth error mapping (remote hardening)", () => {
  it("maps BAD_LOGIN to a plain login error without clearing session or pairing", () => {
    const view = mapApiError(new ApiError(401, "BAD_LOGIN", "بيانات الدخول غير صحيحة"));
    expect(view).toEqual({
      message: "بيانات الدخول غير صحيحة",
      action: "none",
    });
  });

  it("keeps SESSION_INVALID as session-expired (clears session only)", () => {
    const view = mapApiError(new ApiError(401, "SESSION_INVALID", "انتهت الجلسة"));
    expect(view).toEqual({
      message: "انتهت الجلسة. سجّل الدخول من جديد",
      action: "clearSession",
    });
  });

  it("keeps unknown 401 code behavior unchanged (no session/pairing clear)", () => {
    const view = mapApiError(new ApiError(401, "SOME_NEW_401", "رسالة الخادم"));
    expect(view).toEqual({
      message: "رسالة الخادم",
      action: "none",
    });
  });

  it("tailscale login copy is neutral (no Tailscale/owner-only wording)", () => {
    const copy = getLoginCopy("tailscale");
    expect(copy.subtitle).toBe("أدخل كلمة المرور للمتابعة.");
    expect(copy.label).toBe("كلمة المرور");
    expect(copy.placeholder).toBe("كلمة المرور");
    expect(copy.emptyMessage).toBe("أدخل كلمة المرور");

    const all = [copy.subtitle, copy.label, copy.placeholder, copy.emptyMessage].join(" ");
    expect(all).not.toContain("Tailscale");
    expect(all).not.toContain("tailscale");
    expect(all).not.toContain("مخصص للمالك");
    expect(all).not.toContain("المالك فقط");
  });

  it("lan login copy keeps normal cashier/owner wording", () => {
    const copy = getLoginCopy("lan");
    expect(copy.label).toBe("رمز الدخول");
    expect(copy.placeholder).toContain("رمز الدخول");
    expect(copy.emptyMessage).toBe("أدخل رمز الدخول");
  });
});
