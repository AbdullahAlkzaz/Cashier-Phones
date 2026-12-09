import { describe, expect, it } from "vitest";
import { ApiError } from "../src/lib/api";
import { mapApiError } from "../src/lib/errors";
import {
  REMOTE_GENERIC_ERROR_MESSAGE,
  REMOTE_UNREACHABLE_MESSAGE,
  diagnosticForMode,
  formatDiagnosticLine,
  isDevBuild,
  isReachFailure,
  remoteFailureMessage,
  toRemoteDiagnostic,
  unifyRemoteView,
} from "../src/lib/remoteDiagnostic";

const TOKEN = "c1a4f0e2b3d4a596f87e6d5c4b3a2918";
const URL_ONLY = "http://100.77.31.106:4800";

function leakyError() {
  return new ApiError(401, "SESSION_INVALID", `token=${TOKEN} ${URL_ONLY}`, {
    authorization: `Bearer ${TOKEN}`,
    url: URL_ONLY,
  });
}

describe("remote diagnostic state is non-sensitive", () => {
  it("keeps only {stage, code, status} and drops message/details/token/url", () => {
    const diagnostic = toRemoteDiagnostic("me", leakyError());
    expect(diagnostic).toEqual({ stage: "me", code: "SESSION_INVALID", status: 401 });
    expect(Object.keys(diagnostic).sort()).toEqual(["code", "stage", "status"]);
    expect(JSON.stringify(diagnostic)).not.toContain(TOKEN);
    expect(JSON.stringify(diagnostic)).not.toContain(URL_ONLY);
  });

  it("rendered line has no token and no url", () => {
    const line = formatDiagnosticLine(toRemoteDiagnostic("login", leakyError()), true)!;
    expect(line).toBe("login · SESSION_INVALID · 401");
    for (const secret of [TOKEN, "token=", URL_ONLY, "100.77.31.106", "Bearer", "http://"])
      expect(line).not.toContain(secret);
  });

  it("sanitizes unexpected code/status instead of printing them", () => {
    const badCode = toRemoteDiagnostic("select", new ApiError(401, `Bearer ${TOKEN}`, "x"));
    expect(badCode.code).toBe("UNKNOWN");
    expect(toRemoteDiagnostic("me", new ApiError(401, "session-invalid", "x")).code).toBe("UNKNOWN");
    expect(toRemoteDiagnostic("me", new ApiError(999, "SOME_CODE", "y")).status).toBe(0);
    // Defense in depth: a hand-built diagnostic with a token in `code` is never printed.
    expect(formatDiagnosticLine({ stage: "me", code: `Bearer ${TOKEN}`, status: 200 }, true)).toBe(
      "me · UNKNOWN · 200",
    );
  });

  it("treats a non-ApiError (offline/select failure) as NO_CONNECTION/0", () => {
    expect(toRemoteDiagnostic("me", new Error("Network request failed"))).toEqual({
      stage: "me",
      code: "NO_CONNECTION",
      status: 0,
    });
    expect(toRemoteDiagnostic("select", undefined)).toEqual({
      stage: "select",
      code: "NO_CONNECTION",
      status: 0,
    });
  });

  it("is diagnostic state for tailscale/remote only (LAN stays null)", () => {
    expect(diagnosticForMode("lan", "me", leakyError())).toBeNull();
    expect(diagnosticForMode("tailscale", "me", leakyError())).toMatchObject({
      stage: "me",
      code: "SESSION_INVALID",
      status: 401,
    });
    expect(diagnosticForMode("remote", "login", leakyError())).toMatchObject({ stage: "login" });
  });
});

describe("line is dev-only (__DEV__)", () => {
  it("is hidden when the build is not dev", () => {
    const diagnostic = toRemoteDiagnostic("me", leakyError());
    expect(formatDiagnosticLine(diagnostic, false)).toBeNull();
  });

  it("is null without a diagnostic even in dev", () => {
    expect(formatDiagnosticLine(null, true)).toBeNull();
    expect(formatDiagnosticLine(undefined, true)).toBeNull();
  });

  it("is hidden by default here: vitest defines no global __DEV__", () => {
    // Mirrors a release build, where Metro inlines __DEV__ = false.
    expect(isDevBuild).toBe(false);
    expect(formatDiagnosticLine(toRemoteDiagnostic("me", leakyError()))).toBeNull();
  });
});

describe("reach failure vs server code message", () => {
  const reach = [
    new ApiError(0, "NO_CONNECTION", "لا يوجد اتصال بالخادم"),
    new ApiError(0, "TIMEOUT", "انتهت مهلة الاتصال بالخادم"),
    new Error("Network request failed"),
    null,
  ];
  const server = [
    new ApiError(401, "SESSION_INVALID", "انتهت الجلسة"),
    new ApiError(403, "REMOTE_OWNER_ONLY", "الوصول البعيد متاح للمالك فقط"),
    new ApiError(403, "REMOTE_ACTION_BLOCKED", "هذه العملية غير متاحة عبر الوصول البعيد"),
    new ApiError(401, "BAD_ACCESS_KEY", "مفتاح الشبكة غير صحيح"),
    new ApiError(500, "INTERNAL", "حدث خطأ غير متوقع"),
  ];

  it("reach failures => تعذّر الوصول للخادم", () => {
    for (const error of reach) {
      expect(isReachFailure(error)).toBe(true);
      expect(remoteFailureMessage(error)).toBe(REMOTE_UNREACHABLE_MESSAGE);
    }
  });

  it("every server code => one generic message", () => {
    for (const error of server) {
      expect(isReachFailure(error)).toBe(false);
      expect(remoteFailureMessage(error)).toBe(REMOTE_GENERIC_ERROR_MESSAGE);
    }
  });
});

describe("unifying the message never changes the action", () => {
  const cases: Array<[ApiError, string]> = [
    [new ApiError(401, "SESSION_INVALID", "انتهت الجلسة"), "clearSession"],
    [new ApiError(401, "DEVICE_REVOKED", "تم إلغاء الجهاز"), "pairing"],
    [new ApiError(401, "DEVICE_TOKEN_INVALID", "الجهاز غير معروف"), "pairing"],
    [new ApiError(401, "BAD_ACCESS_KEY", "مفتاح الشبكة غير صحيح"), "reenterKey"],
    [new ApiError(403, "REMOTE_OWNER_ONLY", "الوصول البعيد متاح للمالك فقط"), "remoteOwnerOnly"],
    [new ApiError(403, "REMOTE_ACTION_BLOCKED", "غير متاحة بعيدًا"), "none"],
    [new ApiError(0, "NO_CONNECTION", "لا يوجد اتصال بالخادم"), "none"],
  ];

  it("keeps the mapped action on tailscale and only replaces the message", () => {
    for (const [error, action] of cases) {
      const view = mapApiError(error);
      expect(view.action).toBe(action);
      const unified = unifyRemoteView("tailscale", view, error);
      expect(unified.action).toBe(action);
      expect(unified.message).toBe(remoteFailureMessage(error));
    }
  });

  it("keeps the same action on remote with the unified message", () => {
    const error = new ApiError(403, "REMOTE_OWNER_ONLY", "الوصول البعيد متاح للمالك فقط");
    const unified = unifyRemoteView("remote", mapApiError(error), error);
    expect(unified).toEqual({ message: REMOTE_GENERIC_ERROR_MESSAGE, action: "remoteOwnerOnly" });
  });

  it("leaves LAN behaviour untouched", () => {
    const error = new ApiError(401, "SESSION_INVALID", "انتهت الجلسة");
    const view = mapApiError(error);
    expect(unifyRemoteView("lan", view, error)).toEqual(view);
  });
});
