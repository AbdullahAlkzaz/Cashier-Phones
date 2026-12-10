import { describe, expect, it } from "vitest";
import type { FetchLike, FetchResponseLike } from "../src/lib/connection";
import {
  SCAN_COOLDOWN_MS,
  createLanDiscoverer,
  isPrivateLanIpv4,
  parseHttpHostPort,
  scanCandidates,
} from "../src/lib/lanDiscovery";
import { hmacSha256Hex, sha256Hex } from "../src/lib/sha256";

const TOKEN = "device-token-1";

function res(ok: boolean, body: unknown = { ok }): FetchResponseLike {
  return { ok, status: ok ? 200 : 503, json: async () => body };
}

/** A LAN where only `serverHost` answers; `proofToken` is what that machine believes the token is. */
function fakeLan(serverHost: string, proofToken = TOKEN) {
  const calls: string[] = [];
  const fetcher: FetchLike = async (url, init) => {
    calls.push(url);
    if (!url.startsWith(`http://${serverHost}:`)) throw new Error("EHOSTUNREACH");
    if (url.endsWith("/api/v1/health")) return res(true);
    if (url.endsWith("/api/v1/server-proof")) {
      const { nonce } = JSON.parse(String(init?.body)) as { nonce: string };
      return res(true, { proof: hmacSha256Hex(sha256Hex(proofToken), `server:${nonce}`) });
    }
    return res(false);
  };
  return { fetcher, calls };
}

describe("scanCandidates", () => {
  it("covers the phone's /24 without the phone itself and starts near the last address", () => {
    const urls = scanCandidates("192.168.1.50", 4800, "http://192.168.1.20:4800");
    expect(urls).toHaveLength(252); // 254 - phone - last (already tried)
    expect(urls).not.toContain("http://192.168.1.50:4800");
    expect(urls).not.toContain("http://192.168.1.20:4800");
    expect(urls.slice(0, 4)).toEqual([
      "http://192.168.1.19:4800",
      "http://192.168.1.21:4800",
      "http://192.168.1.18:4800",
      "http://192.168.1.22:4800",
    ]);
  });

  it("ignores a last address from another subnet", () => {
    const urls = scanCandidates("10.0.5.7", 4800, "http://192.168.1.20:4800");
    expect(urls).toHaveLength(253);
    expect(urls.every((u) => u.startsWith("http://10.0.5."))).toBe(true);
  });

  it("never scans public or link-local ranges", () => {
    expect(scanCandidates("8.8.8.8", 4800)).toEqual([]);
    expect(scanCandidates("169.254.3.4", 4800)).toEqual([]);
    expect(isPrivateLanIpv4("172.16.0.1")).toBe(true);
    expect(isPrivateLanIpv4("172.32.0.1")).toBe(false);
  });

  it("parses http host and port", () => {
    expect(parseHttpHostPort("http://192.168.1.5:3000")).toEqual({ host: "192.168.1.5", port: 3000 });
    expect(parseHttpHostPort("https://x")).toBeNull();
  });
});

describe("createLanDiscoverer", () => {
  it("finds the server on a new subnet and returns its URL", async () => {
    const { fetcher } = fakeLan("192.168.0.77");
    const discover = createLanDiscoverer({ fetcher, getPhoneIp: async () => "192.168.0.12" });
    await expect(
      discover({ lastUrl: "http://192.168.1.20:4800", deviceToken: TOKEN }),
    ).resolves.toBe("http://192.168.0.77:4800");
  });

  it("rejects a machine that answers /health but does not know the device token", async () => {
    const { fetcher } = fakeLan("192.168.0.77", "someone-elses-token");
    const discover = createLanDiscoverer({ fetcher, getPhoneIp: async () => "192.168.0.12" });
    await expect(
      discover({ lastUrl: "http://192.168.0.20:4800", deviceToken: TOKEN }),
    ).resolves.toBeUndefined();
  });

  it("does nothing without a device token or off Wi-Fi", async () => {
    const { fetcher, calls } = fakeLan("192.168.0.77");
    const noToken = createLanDiscoverer({ fetcher, getPhoneIp: async () => "192.168.0.12" });
    await expect(noToken({ lastUrl: "", deviceToken: "" })).resolves.toBeUndefined();
    const offWifi = createLanDiscoverer({ fetcher, getPhoneIp: async () => undefined });
    await expect(offWifi({ lastUrl: "", deviceToken: TOKEN })).resolves.toBeUndefined();
    expect(calls).toEqual([]);
  });

  it("uses the saved port and skips re-scanning the same subnet during the cooldown", async () => {
    let clock = 1_000;
    const { fetcher, calls } = fakeLan("192.168.0.200"); // not on the phone's subnet list order
    const discover = createLanDiscoverer({
      fetcher,
      getPhoneIp: async () => "10.1.1.9",
      now: () => clock,
    });
    const req = { lastUrl: "http://10.1.1.4:4900", deviceToken: TOKEN };
    await expect(discover(req)).resolves.toBeUndefined();
    expect(calls.every((u) => u.includes(":4900"))).toBe(true);
    const afterFirst = calls.length;
    await expect(discover(req)).resolves.toBeUndefined();
    expect(calls.length).toBe(afterFirst); // cooldown
    await expect(discover({ ...req, force: true })).resolves.toBeUndefined();
    expect(calls.length).toBeGreaterThan(afterFirst);
    clock += SCAN_COOLDOWN_MS + 1;
    const before = calls.length;
    await discover(req);
    expect(calls.length).toBeGreaterThan(before);
  });

  it("shares one scan between concurrent callers", async () => {
    const { fetcher, calls } = fakeLan("192.168.0.77");
    const discover = createLanDiscoverer({ fetcher, getPhoneIp: async () => "192.168.0.12" });
    const req = { lastUrl: "", deviceToken: TOKEN };
    const [a, b] = await Promise.all([discover(req), discover(req)]);
    expect(a).toBe("http://192.168.0.77:4800");
    expect(b).toBe(a);
    expect(calls.filter((u) => u.endsWith("/server-proof"))).toHaveLength(1);
  });
});
