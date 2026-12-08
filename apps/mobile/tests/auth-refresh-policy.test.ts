import { describe, expect, it, vi } from "vitest";
import { ApiError } from "../src/lib/api";
import { mapApiError } from "../src/lib/errors";
import {
  DEVICE_TOKEN_REREAD_DELAY_MS,
  NO_CONNECTION_RETRY_MESSAGE,
  classifyRefreshAuthFailure,
  isConfirmedDeviceInvalidation,
  isConfirmedSessionInvalidation,
  readDeviceTokenOnce,
  shouldSuppressPairingAction,
  shouldSuppressTransientRemoteError,
} from "../src/lib/connectionPolicy";

describe("readDeviceTokenOnce (refresh re-read once before pairingNeeded)", () => {
  it("re-reads once after a short delay when first read is empty; returns token (no pairingNeeded)", async () => {
    vi.useFakeTimers();
    try {
      const reads: string[] = ["", "real-token"];
      let calls = 0;
      const pending = readDeviceTokenOnce(async () => {
        calls += 1;
        return reads.shift() ?? "";
      });
      await vi.advanceTimersByTimeAsync(DEVICE_TOKEN_REREAD_DELAY_MS);
      await expect(pending).resolves.toBe("real-token");
      expect(calls).toBe(2); // one initial read + one re-read only
    } finally {
      vi.useRealTimers();
    }
  });

  it("returns empty when both reads are empty (caller sets pairingNeeded=true as today)", async () => {
    vi.useFakeTimers();
    try {
      let calls = 0;
      const pending = readDeviceTokenOnce(async () => {
        calls += 1;
        return "";
      });
      await vi.advanceTimersByTimeAsync(DEVICE_TOKEN_REREAD_DELAY_MS);
      await expect(pending).resolves.toBe("");
      expect(calls).toBe(2);
    } finally {
      vi.useRealTimers();
    }
  });

  it("does not delay or re-read when token is present", async () => {
    let calls = 0;
    const token = await readDeviceTokenOnce(async () => {
      calls += 1;
      return "token-1";
    });
    expect(token).toBe("token-1");
    expect(calls).toBe(1);
  });
});

describe("pairing invalidation policy (refresh + handleError)", () => {
  it("treats DEVICE_TOKEN_INVALID and DEVICE_REVOKED as confirmed invalidation", () => {
    expect(isConfirmedDeviceInvalidation({ code: "DEVICE_TOKEN_INVALID" })).toBe(true);
    expect(isConfirmedDeviceInvalidation({ code: "DEVICE_REVOKED" })).toBe(true);
    expect(isConfirmedDeviceInvalidation({ code: "BAD_ACCESS_KEY" })).toBe(false);
  });

  it("DEVICE_TOKEN_INVALID and DEVICE_REVOKED confirmed => pairing action (LAN and remote)", () => {
    for (const code of ["DEVICE_TOKEN_INVALID", "DEVICE_REVOKED"] as const) {
      const view = mapApiError(new ApiError(401, code, "msg"));
      expect(view.action).toBe("pairing");
      expect(isConfirmedDeviceInvalidation({ code })).toBe(true);
      // confirmed invalidation is never suppressed on any mode
      expect(shouldSuppressPairingAction("lan") && !isConfirmedDeviceInvalidation({ code })).toBe(false);
      expect(shouldSuppressPairingAction("tailscale") && !isConfirmedDeviceInvalidation({ code })).toBe(false);
      expect(shouldSuppressPairingAction("remote") && !isConfirmedDeviceInvalidation({ code })).toBe(false);
    }
  });

  it("BAD_ACCESS_KEY on tailscale/remote: suppressed (no pairing/session clear); on LAN: old behavior", () => {
    const err = new ApiError(401, "BAD_ACCESS_KEY", "مفتاح الشبكة غير صحيح");
    const view = mapApiError(err);
    expect(view.action).toBe("reenterKey"); // old LAN mapping preserved

    const remoteSuppressed = shouldSuppressTransientRemoteError("remote", err);
    const tailscaleSuppressed = shouldSuppressTransientRemoteError("tailscale", err);
    const lanSuppressed = shouldSuppressTransientRemoteError("lan", err);
    expect(remoteSuppressed).toBe(true);
    expect(tailscaleSuppressed).toBe(true);
    expect(lanSuppressed).toBe(false);
    expect(NO_CONNECTION_RETRY_MESSAGE).toBe("لا يوجد اتصال بالخادم. حاول مرة أخرى.");
  });

  it("transient/non-confirmed remote failures (TIMEOUT/NO_CONNECTION/REMOTE_*) do not force pairing", () => {
    const codes = ["TIMEOUT", "NO_CONNECTION", "REMOTE_NEEDS_AUTH", "REMOTE_OWNER_ONLY", "REMOTE_ACTION_BLOCKED"];
    for (const mode of ["tailscale", "remote"] as const) {
      for (const code of codes) {
        expect(isConfirmedDeviceInvalidation({ code })).toBe(false);
        expect(isConfirmedSessionInvalidation({ code })).toBe(false);
        expect(shouldSuppressTransientRemoteError(mode, { code })).toBe(true);
      }
    }
  });
});

function handleErrorOutcome(mode: "lan" | "tailscale" | "remote" | "none", error: unknown) {
  const view = mapApiError(error as ApiError);
  if (
    shouldSuppressTransientRemoteError(mode, error) &&
    (view.action === "clearSession" || view.action === "pairing" || view.action === "reenterKey")
  ) {
    return { action: "none" as const, clearsSession: false, clearsPairing: false, pairingNeeded: "unchanged" as const, message: NO_CONNECTION_RETRY_MESSAGE };
  }
  if (view.action === "clearSession") {
    return { action: view.action, clearsSession: true, clearsPairing: false, pairingNeeded: false as const, message: view.message };
  }
  if (view.action === "pairing" || view.action === "reenterKey") {
    return { action: view.action, clearsSession: false, clearsPairing: false, pairingNeeded: true as const, message: view.message };
  }
  return { action: view.action, clearsSession: false, clearsPairing: false, pairingNeeded: "unchanged" as const, message: view.message };
}

describe("SESSION_INVALID on remote/tailscale (confirmed session, not pairing)", () => {
  it("is identified by code only (not HTTP status)", () => {
    expect(isConfirmedSessionInvalidation({ code: "SESSION_INVALID", status: 401 })).toBe(true);
    expect(isConfirmedSessionInvalidation(new ApiError(401, "SESSION_INVALID", "جلسة منتهية"))).toBe(true);
    // BAD_ACCESS_KEY is also 401 but must NOT be treated as session invalidation
    expect(isConfirmedSessionInvalidation(new ApiError(401, "BAD_ACCESS_KEY", "bad"))).toBe(false);
    expect(isConfirmedSessionInvalidation({ code: "BAD_ACCESS_KEY", status: 401 })).toBe(false);
  });

  it("refresh decision: SESSION_INVALID on remote/tailscale is NOT suppressed (falls through to handleError)", () => {
    const err = new ApiError(401, "SESSION_INVALID", "انتهت الجلسة");
    for (const mode of ["tailscale", "remote"] as const) {
      expect(shouldSuppressTransientRemoteError(mode, err)).toBe(false);
      expect(classifyRefreshAuthFailure(mode, err)).toEqual({ kind: "handle" });
    }
    // LAN unchanged
    expect(classifyRefreshAuthFailure("lan", err)).toEqual({ kind: "handle" });
  });

  it("handleError outcome: SESSION_INVALID clears session only (no deviceToken/pairing) and pairingNeeded=false on remote/tailscale", () => {
    const err = new ApiError(401, "SESSION_INVALID", "انتهت الجلسة");
    for (const mode of ["tailscale", "remote", "lan"] as const) {
      expect(handleErrorOutcome(mode, err)).toEqual({
        action: "clearSession",
        clearsSession: true,
        clearsPairing: false,
        pairingNeeded: false,
        message: "انتهت الجلسة. سجّل الدخول من جديد",
      });
    }
  });

  it("refresh+handleError outcome: transient remote errors stay suppressed; SESSION_INVALID does not", () => {
    const sessionInvalid = new ApiError(401, "SESSION_INVALID", "انتهت الجلسة");
    const badKey = new ApiError(401, "BAD_ACCESS_KEY", "مفتاح الشبكة غير صحيح");
    // refresh path
    expect(classifyRefreshAuthFailure("remote", sessionInvalid)).toEqual({ kind: "handle" });
    expect(classifyRefreshAuthFailure("remote", badKey)).toEqual({ kind: "transient", message: NO_CONNECTION_RETRY_MESSAGE });
    // handleError path
    expect(handleErrorOutcome("remote", badKey)).toMatchObject({ action: "none", clearsSession: false, clearsPairing: false, pairingNeeded: "unchanged" });
    expect(handleErrorOutcome("lan", badKey)).toMatchObject({ action: "reenterKey", clearsSession: false, pairingNeeded: true });
  });
});
