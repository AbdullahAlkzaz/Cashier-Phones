import { describe, expect, it } from "vitest";
import { ApiError } from "../src/lib/api";
import { LOCAL_ONLY_MESSAGE, mapApiError } from "../src/lib/errors";

describe("mapApiError", () => {
  it("keeps the server message and shows remaining attempts for a bad secret", () => {
    const view = mapApiError(
      new ApiError(401, "BAD_SECRET", "رمز الدخول غير صحيح", {
        attempts_remaining: 3,
      }),
    );
    expect(view).toEqual({
      message: "رمز الدخول غير صحيح (المتبقي 3)",
      action: "none",
    });
  });

  it("tells the user to log in again after SESSION_INVALID", () => {
    expect(mapApiError(new ApiError(401, "SESSION_INVALID", "الجلسة انتهت"))).toEqual({
      message: "الجلسة انتهت. سجّل الدخول من جديد",
      action: "clearSession",
    });
  });

  it("sends an invalid device back to pairing", () => {
    expect(
      mapApiError(new ApiError(401, "DEVICE_TOKEN_INVALID", "الجهاز غير مرتبط")),
    ).toEqual({
      message: "الجهاز غير مرتبط؛ أعد الربط",
      action: "pairing",
    });
  });

  it("asks for the LAN key again when the access key is rejected", () => {
    expect(
      mapApiError(new ApiError(401, "BAD_ACCESS_KEY", "مفتاح الشبكة غير صحيح")),
    ).toEqual({
      message: "مفتاح الشبكة غير صحيح. أدخل مفتاح الشبكة مرة أخرى",
      action: "reenterKey",
    });
  });

  it("explains that remote access needs auth enabled", () => {
    expect(
      mapApiError(
        new ApiError(403, "REMOTE_NEEDS_AUTH", "الوصول من خارج المحل يتطلب تفعيل نظام الدخول"),
      ),
    ).toEqual({
      message:
        "الوصول من خارج المحل يتطلب تفعيل نظام الدخول. فعّل نظام الدخول من جهاز الكاشير قبل الوصول البعيد",
      action: "remoteAuthOff",
    });
  });

  it("explains pairing failures in plain Arabic", () => {
    expect(
      mapApiError(new ApiError(400, "BAD_PAIRING_CODE", "كود الربط غير صحيح")),
    ).toEqual({
      message: "كود الربط غير صحيح. راجع الأرقام الستة من جهاز الكاشير",
      action: "none",
    });
    expect(
      mapApiError(new ApiError(400, "PAIRING_CODE_EXPIRED", "انتهت صلاحية كود الربط")),
    ).toEqual({
      message: "انتهت صلاحية كود الربط. اطلب كودًا جديدًا من جهاز الكاشير",
      action: "none",
    });
    expect(
      mapApiError(new ApiError(429, "LOCKED", "محاولات كثيرة. حاول بعد 60 ثانية")),
    ).toEqual({
      message: "محاولات كثيرة. حاول بعد 60 ثانية",
      action: "none",
    });
  });

  it("shows the exact local-only message for remote operations", () => {
    expect(
      mapApiError(
        new ApiError(403, "LOCAL_ONLY", "هذه العملية متاحة من جهاز الكاشير فقط"),
      ),
    ).toEqual({
      message: LOCAL_ONLY_MESSAGE,
      action: "none",
    });
    expect(LOCAL_ONLY_MESSAGE).toBe(
      "هذه العملية متاحة على واي فاي المحل فقط",
    );
  });

  it("does not leak an unexpected error", () => {
    expect(mapApiError(new Error("boom"))).toEqual({
      message: "تعذر الاتصال بالخادم. تحقق من الاتصال ثم حاول مرة أخرى.",
      action: "none",
    });
  });

  it("clears session on confirmed SESSION_LOCKED (idle/explicit lock)", () => {
    expect(
      mapApiError(new ApiError(423, "SESSION_LOCKED", "الجلسة مقفلة. افتحها بـ PIN")),
    ).toEqual({
      message: "الجلسة اتقفلت بعد فترة خمول. سجّل الدخول من جديد.",
      action: "clearSession",
    });
  });
});
