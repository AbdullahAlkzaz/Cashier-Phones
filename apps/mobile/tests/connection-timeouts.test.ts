import { describe, expect, it, vi } from "vitest";
import {
  CANDIDATE_TIMEOUTS,
  LAN_HEALTH_TIMEOUT_MS,
  LAN_VERIFY_TIMEOUT_MS,
  REMOTE_HEALTH_TIMEOUT_MS,
  REMOTE_VERIFY_TIMEOUT_MS,
} from "../src/lib/connectionPolicy";
import { selectConnection, type FetchLike } from "../src/lib/connection";
import { hmacSha256Hex, sha256Hex } from "../src/lib/sha256";

describe("connectionPolicy timeouts", () => {
  it("keeps LAN as today and uses larger timeouts for tailscale/remote only", () => {
    expect(LAN_HEALTH_TIMEOUT_MS).toBe(1000);
    expect(LAN_VERIFY_TIMEOUT_MS).toBe(3000);
    expect(REMOTE_HEALTH_TIMEOUT_MS).toBe(4000);
    expect(REMOTE_VERIFY_TIMEOUT_MS).toBe(6000);
    expect(CANDIDATE_TIMEOUTS.lan).toEqual({ healthMs: 1000, verifyMs: 3000 });
    expect(CANDIDATE_TIMEOUTS.tailscale).toEqual({ healthMs: 4000, verifyMs: 6000 });
    expect(CANDIDATE_TIMEOUTS.remote).toEqual({ healthMs: 4000, verifyMs: 6000 });
    expect(REMOTE_HEALTH_TIMEOUT_MS).toBeGreaterThan(LAN_HEALTH_TIMEOUT_MS);
    expect(REMOTE_VERIFY_TIMEOUT_MS).toBeGreaterThan(LAN_VERIFY_TIMEOUT_MS);
  });

  it("passes larger health timeout to tailscale/remote candidates (LAN stays 1000ms)", async () => {
    vi.useFakeTimers();
    try {
      const calls: Array<{ url: string; timeoutMs: number | null }> = [];
      const fetcher: FetchLike = (url, init) =>
        new Promise((_resolve, reject) => {
          const signal = init?.signal as AbortSignal | undefined;
          const started = Date.now();
          signal?.addEventListener("abort", () => {
            calls.push({ url, timeoutMs: Date.now() - started });
            reject(new Error("aborted"));
          });
        });

      const pending = selectConnection(fetcher, {
        lan: "http://lan",
        tailscale: "https://ts.example.ts.net",
        remote: "https://remote.example.com",
      });

      await vi.advanceTimersByTimeAsync(LAN_HEALTH_TIMEOUT_MS);
      await Promise.resolve();
      await vi.advanceTimersByTimeAsync(REMOTE_HEALTH_TIMEOUT_MS);
      await Promise.resolve();
      await vi.advanceTimersByTimeAsync(REMOTE_HEALTH_TIMEOUT_MS);
      await expect(pending).resolves.toBe("none");

      expect(calls).toEqual([
        { url: "http://lan/api/v1/health", timeoutMs: 1000 },
        { url: "https://ts.example.ts.net/api/v1/health", timeoutMs: 4000 },
        { url: "https://remote.example.com/api/v1/health", timeoutMs: 4000 },
      ]);
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("tailscale server-proof requirement (no regression)", () => {
  const server =
    (knownToken: string): FetchLike =>
    async (url, init) => {
      let body: unknown = { ok: true };
      if (url.endsWith("/server-proof")) {
        const { nonce } = JSON.parse(String(init?.body)) as { nonce: string };
        body = { proof: hmacSha256Hex(sha256Hex(knownToken), `server:${nonce}`) };
      }
      return { ok: true, status: 200, json: async () => body };
    };

  it("does not adopt tailscale/remote without successful server-proof", async () => {
    const urls = { lan: "http://lan-down", tailscale: "https://ts.example.ts.net" };
    const fetcher: FetchLike = async (url, init) => {
      if (url.startsWith("http://lan-down")) throw new Error("down");
      return server("stranger")(url, init);
    };
    await expect(selectConnection(fetcher, urls, 1000, "mine")).resolves.toBe("none");
  });
});
