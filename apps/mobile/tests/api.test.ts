import { afterEach, describe, expect, it, vi } from "vitest";
import {
  ApiError,
  REQUEST_TIMEOUT_MS,
  apiRequest,
  buildHeaders,
  pairBody,
  type ApiDeps,
  type Secrets,
} from "../src/lib/api";
import type { FetchLike, FetchResponseLike } from "../src/lib/connection";

const secrets: Secrets = {
  accessKey: "lan-key",
  deviceToken: "device-token",
  sessionToken: "session-token",
  deviceName: "جوال المحل",
};

function response(ok: boolean, body: unknown, status = 200): FetchResponseLike {
  return { ok, status, json: async () => body };
}

afterEach(() => {
  vi.useRealTimers();
});

describe("buildHeaders", () => {
  it("sends device/session credentials and an encoded device name (no LAN key when paired)", () => {
    expect(buildHeaders(secrets)).toEqual({
      "x-device-token": "device-token",
      "x-device-name": encodeURIComponent("جوال المحل"),
      "x-session-token": "session-token",
    });
    expect(buildHeaders(secrets)).not.toHaveProperty("x-access-key");
  });

  it("adds content-type only when a body is present", () => {
    expect(buildHeaders(secrets)).not.toHaveProperty("content-type");
    expect(buildHeaders(secrets, {}, true)).toMatchObject({
      "content-type": "application/json",
    });
  });

  it("omits the session token before login; sends LAN key only before pairing (no device token)", () => {
    const beforeLogin = buildHeaders({
      ...secrets,
      sessionToken: undefined,
    });
    expect(beforeLogin).not.toHaveProperty("x-session-token");
    // paired => no LAN key
    expect(beforeLogin).not.toHaveProperty("x-access-key");

    // pre-pair (no device token) => LAN key is sent for pairing compatibility
    expect(
      buildHeaders(
        { ...secrets, deviceToken: "", accessKey: "", sessionToken: undefined },
        { accessKey: "pairing-key" },
      ),
    ).toMatchObject({ "x-access-key": "pairing-key" });
  });
});

describe("pairBody", () => {
  const base = { code: "123456", name: "جوال" };

  it("omits lan_key when the field is empty or only whitespace", () => {
    expect(pairBody(base)).toEqual(base);
    expect(pairBody(base)).not.toHaveProperty("lan_key");
    expect(pairBody({ ...base, lanKey: "" })).not.toHaveProperty("lan_key");
    expect(pairBody({ ...base, lanKey: "   " })).not.toHaveProperty("lan_key");
  });

  it("sends lan_key only when the user typed one", () => {
    expect(pairBody({ ...base, lanKey: " lan-secret " })).toEqual({
      code: "123456",
      name: "جوال",
      lan_key: "lan-secret",
    });
  });
});

describe("apiRequest", () => {
  it("calls /api/v1 with the built headers and JSON body", async () => {
    const calls: Array<{ url: string; init?: RequestInit }> = [];
    const fetcher: FetchLike = async (url, init) => {
      calls.push({ url, ...(init ? { init } : {}) });
      return response(true, { session_token: "new-session" });
    };
    const deps: ApiDeps = {
      baseUrl: () => "http://192.168.1.5:3000",
      getSecrets: async () => secrets,
      fetcher,
    };

    await expect(
      apiRequest(deps, "/auth/login", {
        method: "POST",
        body: { secret: "1234" },
      }),
    ).resolves.toEqual({ session_token: "new-session" });

    expect(calls[0]?.url).toBe("http://192.168.1.5:3000/api/v1/auth/login");
    expect(calls[0]?.init?.method).toBe("POST");
    expect(calls[0]?.init?.body).toBe(JSON.stringify({ secret: "1234" }));
    expect(calls[0]?.init?.headers).toMatchObject({
      "content-type": "application/json",
      "x-device-token": "device-token",
      "x-session-token": "session-token",
    });
    // Paired requests carry their own credential; the legacy LAN key is not sent.
    expect((calls[0]?.init?.headers as Record<string, string>)["x-access-key"]).toBeUndefined();
  });

  it("does not send content-type for a bodyless POST", async () => {
    const calls: Array<{ url: string; init?: RequestInit }> = [];
    const fetcher: FetchLike = async (url, init) => {
      calls.push({ url, ...(init ? { init } : {}) });
      return response(true, { ok: true });
    };
    const deps: ApiDeps = {
      baseUrl: () => "http://lan",
      getSecrets: async () => secrets,
      fetcher,
    };

    await expect(
      apiRequest(deps, "/auth/logout", { method: "POST" }),
    ).resolves.toEqual({ ok: true });

    expect(calls[0]?.init?.headers).not.toHaveProperty("content-type");
    expect(calls[0]?.init).not.toHaveProperty("body");
  });

  it("maps an API error to ApiError with message_ar and details", async () => {
    const fetcher: FetchLike = async () =>
      response(
        false,
        {
          code: "BAD_SECRET",
          message_ar: "رمز الدخول غير صحيح",
          details: { attempts_remaining: 2 },
        },
        401,
      );
    const deps: ApiDeps = {
      baseUrl: () => "http://lan",
      getSecrets: async () => secrets,
      fetcher,
    };

    await expect(apiRequest(deps, "/auth/login", { method: "POST" })).rejects.toMatchObject({
      code: "BAD_SECRET",
      status: 401,
      messageAr: "رمز الدخول غير صحيح",
      details: { attempts_remaining: 2 },
    } satisfies Partial<ApiError>);
  });

  it("fails clearly when no connection is selected", async () => {
    const deps: ApiDeps = {
      baseUrl: () => undefined,
      getSecrets: async () => secrets,
    };
    await expect(apiRequest(deps, "/auth/me")).rejects.toMatchObject({
      code: "NO_CONNECTION",
    });
  });

  it("aborts after 15 seconds and throws TIMEOUT", async () => {
    vi.useFakeTimers();
    const fetcher: FetchLike = (_url, init) =>
      new Promise((_resolve, reject) => {
        init?.signal?.addEventListener("abort", () => {
          const error = new Error("aborted");
          error.name = "AbortError";
          reject(error);
        });
      });
    const deps: ApiDeps = {
      baseUrl: () => "http://lan",
      getSecrets: async () => secrets,
      fetcher,
    };

    const pending = apiRequest(deps, "/auth/me");
    const assertion = expect(pending).rejects.toMatchObject({
      status: 0,
      code: "TIMEOUT",
      messageAr: "انتهت مهلة الاتصال بالخادم",
    });
    await vi.advanceTimersByTimeAsync(REQUEST_TIMEOUT_MS);
    await assertion;
  });

  it("refreshes once and retries a GET after a fetch rejection", async () => {
    const calls: string[] = [];
    let refreshes = 0;
    const fetcher: FetchLike = async (url) => {
      calls.push(url);
      if (calls.length === 1) throw new TypeError("Network request failed");
      return response(true, { ok: true });
    };
    const deps: ApiDeps = {
      baseUrl: () => "http://old",
      refreshBaseUrl: async () => {
        refreshes += 1;
        return "http://new";
      },
      getSecrets: async () => secrets,
      fetcher,
    };

    await expect(apiRequest(deps, "/auth/me")).resolves.toEqual({ ok: true });
    expect(calls).toEqual([
      "http://old/api/v1/auth/me",
      "http://new/api/v1/auth/me",
    ]);
    expect(refreshes).toBe(1);
  });

  it("never retries a POST after a fetch rejection", async () => {
    const calls: string[] = [];
    let refreshes = 0;
    const fetcher: FetchLike = async (url) => {
      calls.push(url);
      throw new TypeError("Network request failed");
    };
    const deps: ApiDeps = {
      baseUrl: () => "http://lan",
      refreshBaseUrl: async () => {
        refreshes += 1;
        return "http://remote";
      },
      getSecrets: async () => secrets,
      fetcher,
    };

    await expect(
      apiRequest(deps, "/auth/logout", { method: "POST" }),
    ).rejects.toThrow("Network request failed");
    expect(calls).toEqual(["http://lan/api/v1/auth/logout"]);
    expect(refreshes).toBe(0);
  });

  it("does not retry a GET when the server returns an HTTP error", async () => {
    const calls: string[] = [];
    let refreshes = 0;
    const fetcher: FetchLike = async (url) => {
      calls.push(url);
      return response(
        false,
        { code: "HTTP_ERROR", message_ar: "خطأ من الخادم" },
        500,
      );
    };
    const deps: ApiDeps = {
      baseUrl: () => "http://lan",
      refreshBaseUrl: async () => {
        refreshes += 1;
        return "http://remote";
      },
      getSecrets: async () => secrets,
      fetcher,
    };

    await expect(apiRequest(deps, "/auth/me")).rejects.toMatchObject({
      status: 500,
      code: "HTTP_ERROR",
    });
    expect(calls).toEqual(["http://lan/api/v1/auth/me"]);
    expect(refreshes).toBe(0);
  });
});
