import { describe, expect, it } from "vitest";
import {
  mergeTailscaleUrlFromConnectionInfo,
  normalizeBaseUrl,
  saveConnectionUrls,
  selectConnection,
  type FetchLike,
  type FetchResponseLike,
  type KeyValueStore,
} from "../src/lib/connection";
import { mapApiError } from "../src/lib/errors";
import { ApiError } from "../src/lib/api";
import { normalizeTailscaleBaseUrl, isTailscaleCgnatIpv4 } from "../src/lib/tailscale";

function response(ok: boolean, body: unknown = { ok }): FetchResponseLike {
  return { ok, status: ok ? 200 : 503, json: async () => body };
}

function memoryStore(initial: Record<string, string> = {}): KeyValueStore & { values: Map<string, string> } {
  const values = new Map(Object.entries(initial));
  return {
    values,
    getItem: async (key) => values.get(key) ?? null,
    setItem: async (key, value) => { values.set(key, value); },
    removeItem: async (key) => { values.delete(key); },
  };
}

describe("tailscale URL validation", () => {
  it("accepts http://100.64.0.0 through 100.127.255.255 (CGNAT /10)", () => {
    expect(isTailscaleCgnatIpv4("100.64.0.0")).toBe(true);
    expect(isTailscaleCgnatIpv4("100.64.0.1")).toBe(true);
    expect(isTailscaleCgnatIpv4("100.100.50.25")).toBe(true);
    expect(isTailscaleCgnatIpv4("100.127.255.255")).toBe(true);
    expect(normalizeTailscaleBaseUrl("http://100.100.50.25:3001/")).toBe("http://100.100.50.25:3001");
  });

  it("rejects 100.63.x and 100.128.x and non-CGNAT hosts", () => {
    expect(isTailscaleCgnatIpv4("100.63.255.255")).toBe(false);
    expect(isTailscaleCgnatIpv4("100.128.0.0")).toBe(false);
    expect(isTailscaleCgnatIpv4("192.168.1.10")).toBe(false);
    expect(isTailscaleCgnatIpv4("10.0.0.1")).toBe(false);
    expect(() => normalizeTailscaleBaseUrl("http://100.63.0.1:3001")).toThrow();
    expect(() => normalizeTailscaleBaseUrl("http://100.128.0.1:3001")).toThrow();
  });

  it("rejects http on non-LAN/non-tailscale remote and keeps https-only for remote", () => {
    expect(() => normalizeBaseUrl("http://example.com", "remote")).toThrow();
    expect(() => normalizeBaseUrl("http://8.8.8.8:3001", "remote")).toThrow();
    expect(normalizeBaseUrl("https://example.com", "remote")).toBe("https://example.com");
    // tailscale kind also rejects non-cgnat http
    expect(() => normalizeBaseUrl("http://192.168.1.10:3001", "tailscale")).toThrow();
    expect(() => normalizeBaseUrl("https://100.64.0.1:3001", "tailscale")).toThrow();
  });
});

describe("selectConnection with tailscale", () => {
  it("tries LAN then tailscale then remote HTTPS in order", async () => {
    const calls: string[] = [];
    const fetcher: FetchLike = async (url) => {
      calls.push(url);
      if (url.startsWith("https://remote")) return response(true, { ok: true });
      return response(false);
    };

    await expect(
      selectConnection(fetcher, {
        lan: "http://192.168.1.10:3001",
        tailscale: "http://100.80.0.2:3001",
        remote: "https://remote.example.com",
      }),
    ).resolves.toBe("remote");

    expect(calls).toEqual([
      "http://192.168.1.10:3001/api/v1/health",
      "http://100.80.0.2:3001/api/v1/health",
      "https://remote.example.com/api/v1/health",
    ]);
  });

  it("selects tailscale when LAN fails and tailscale is healthy+verified", async () => {
    const calls: string[] = [];
    const fetcher: FetchLike = async (url) => {
      calls.push(url);
      return response(url.startsWith("http://100.80.0.2:3001"), { ok: true });
    };

    await expect(
      selectConnection(fetcher, {
        lan: "http://192.168.1.10:3001",
        tailscale: "http://100.80.0.2:3001",
        remote: "https://remote.example.com",
      }),
    ).resolves.toBe("tailscale");
    // must not probe remote once tailscale is usable
    expect(calls).toEqual([
      "http://192.168.1.10:3001/api/v1/health",
      "http://100.80.0.2:3001/api/v1/health",
    ]);
  });

  it("does NOT accept tailscale without successful server-proof (health ok but proof fails)", async () => {
    const fetcher: FetchLike = async (url) => {
      if (url.endsWith("/api/v1/health")) return response(true, { ok: true });
      if (url.endsWith("/api/v1/server-proof")) return response(false, { code: "DEVICE_NOT_FOUND" });
      return response(false);
    };

    await expect(
      selectConnection(
        fetcher,
        { lan: "http://100.80.0.2:3001", tailscale: "http://100.80.0.2:3001", remote: "https://remote.example.com" },
        1000,
        "device-token-value",
      ),
    ).resolves.toBe("none");
  });
});

describe("tailscale_url merge/storage", () => {
  it("saves tailscale_url from verified response and does not clear on transient absence (caller skips)", async () => {
    const store = memoryStore();
    await saveConnectionUrls(store, { lan: "http://192.168.1.10:3001", tailscale: "http://100.80.0.2:3001" });

    // transient failure: caller must not call merge; value stays
    const before = store.values.get("cashier.connection.tailscale");
    expect(before).toBe("http://100.80.0.2:3001");

    // confirmed present (updated)
    const next = await mergeTailscaleUrlFromConnectionInfo(store, "http://100.90.0.5:3001");
    expect(next.tailscale).toBe("http://100.90.0.5:3001");
  });

  it("clears tailscale_url only when confirmed absent by verified server response", async () => {
    const store = memoryStore();
    await saveConnectionUrls(store, { lan: "http://192.168.1.10:3001", tailscale: "http://100.80.0.2:3001" });

    const next = await mergeTailscaleUrlFromConnectionInfo(store, undefined);
    expect(next.tailscale).toBeUndefined();
    expect(store.values.has("cashier.connection.tailscale")).toBe(false);
    // lan preserved
    expect(next.lan).toBe("http://192.168.1.10:3001");
  });
});

describe("remote error codes", () => {
  it("maps REMOTE_OWNER_ONLY / REMOTE_PASSWORD_ONLY / REMOTE_ACTION_BLOCKED with clear Arabic messages and no clearing actions", () => {
    const ownerOnly = mapApiError(new ApiError(403, "REMOTE_OWNER_ONLY", "x"));
    expect(ownerOnly.message).toBe("هذا الوصول للمالك فقط");
    expect(ownerOnly.action).toBe("remoteOwnerOnly");

    const passwordOnly = mapApiError(new ApiError(400, "REMOTE_PASSWORD_ONLY", "x"));
    expect(passwordOnly.message).toContain("كلمة سر المالك");
    expect(passwordOnly.action).toBe("none");

    const blocked = mapApiError(new ApiError(403, "REMOTE_ACTION_BLOCKED", "x"));
    expect(blocked.message).toContain("غير متاحة عبر الوصول البعيد");
    expect(blocked.action).toBe("none");
  });
});
