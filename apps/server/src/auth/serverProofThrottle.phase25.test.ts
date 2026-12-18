import http from "node:http";
import { createHash, createHmac } from "node:crypto";
import { afterEach, describe, expect, test, vi } from "vitest";

vi.setConfig({ testTimeout: 30000 });
import { buildApp } from "../app.js";
import { freshDb } from "../testUtils.js";
import { DevicesService } from "../services/devicesService.js";
import { ServerProofThrottle } from "../services/serverProofThrottle.js";

const LOCAL_TOKEN = "d".repeat(64);
const OWNER_PASSWORD = "owner-pass-123";

function sha256Hex(value: string): string {
  return createHash("sha256").update(value).digest("hex");
}
function hmacSha256Hex(key: string, message: string): string {
  return createHmac("sha256", key).update(message).digest("hex");
}

async function listen(server: http.Server, host: string, port = 0): Promise<number> {
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen({ host, port }, () => { server.off("error", reject); resolve(); });
  });
  const addr = server.address();
  if (!addr || typeof addr !== "object") throw new Error("no address");
  return addr.port;
}
async function closeServer(server?: http.Server): Promise<void> {
  if (!server || !server.listening) return;
  await new Promise<void>((resolve) => server.close(() => resolve()));
}
async function postJson(url: string, body: unknown, headers?: Record<string, string>) {
  const res = await fetch(url, { method: "POST", headers: { "content-type": "application/json", ...(headers ?? {}) }, body: JSON.stringify(body) });
  const text = await res.text();
  return { status: res.status, body: text ? (JSON.parse(text) as unknown) : undefined };
}

async function setupAndPair(lanBase: string) {
  const setup = await postJson(`${lanBase}/api/v1/setup`, { password: OWNER_PASSWORD, shop_name: "متجر" });
  expect(setup.status).toBe(201);
  const ownerLogin = await postJson(`${lanBase}/api/v1/auth/login`, { secret: OWNER_PASSWORD }, { "x-cashier-local-token": LOCAL_TOKEN });
  expect(ownerLogin.status).toBe(200);
  const owner = ownerLogin.body as { owner_token: string };
  const codeRes = await postJson(`${lanBase}/api/v1/pairing-codes`, { kind: "mobile" }, { "x-cashier-local-token": LOCAL_TOKEN, "x-owner-token": owner.owner_token });
  const pair = await postJson(`${lanBase}/api/v1/devices/pair`, { code: (codeRes.body as any).code, name: "جوال" });
  expect(pair.status).toBe(201);
  const token = (pair.body as any).token as string;
  return { owner, token, tokenHash: sha256Hex(token) };
}

function makeProof(tokenHash: string, nonce = "a".repeat(32)) {
  return {
    nonce,
    hint: hmacSha256Hex(tokenHash, `client:${nonce}`),
    expectedProof: hmacSha256Hex(tokenHash, `server:${nonce}`),
  };
}

describe("server-proof remote throttle (phase 2.5)", () => {
  const cleanups: Array<() => Promise<void>> = [];
  afterEach(async () => { while (cleanups.length) await cleanups.pop()!(); });

  async function buildDual(remoteOwnerOnly: boolean) {
    const prev = process.env.CASHIER_REMOTE_OWNER_ONLY;
    process.env.CASHIER_REMOTE_OWNER_ONLY = remoteOwnerOnly ? "1" : "0";
    cleanups.push(async () => {
      if (prev === undefined) delete process.env.CASHIER_REMOTE_OWNER_ONLY;
      else process.env.CASHIER_REMOTE_OWNER_ONLY = prev;
    });

    const db = freshDb();
    const lanListeners: Array<{ host: string; port: number }> = [];
    const tailscaleListeners: Array<{ host: string; port: number }> = [];
    const app = await buildApp({ db, localSetupToken: LOCAL_TOKEN, dataDir: ":memory:", lanListeners, tailscaleListeners });
    await app.listen({ host: "127.0.0.1", port: 0 });
    const lanAddr = app.server.address();
    if (!lanAddr || typeof lanAddr !== "object") throw new Error("no lan addr");
    lanListeners.splice(0, lanListeners.length, { host: "127.0.0.1", port: lanAddr.port });

    // Remote listener: a second loopback listener marked as tailscale/remote in classification.
    // (classification is by actual listener address match in lanListeners; this listener is not in lanListeners
    // but is loopback - loopback is classified as lan by exception. So use a non-loopback host when available.)
    const os = await import("node:os");
    let remoteHost: string | undefined;
    for (const entries of Object.values(os.networkInterfaces())) {
      for (const entry of entries ?? []) {
        if ((entry as any).family === "IPv4" && !(entry as any).internal) { remoteHost = (entry as any).address; break; }
      }
      if (remoteHost) break;
    }
    if (!remoteHost) throw new Error("no non-loopback IPv4 for remote-classified listener");

    const remoteServer = http.createServer((req, res) => { (app.server as http.Server).emit("request", req, res); });
    const remotePort = await listen(remoteServer, remoteHost, 0);
    tailscaleListeners.splice(0, tailscaleListeners.length, { host: remoteHost, port: remotePort });
    cleanups.push(async () => { await closeServer(remoteServer); await app.close(); db.close(); });

    return {
      lanBase: `http://127.0.0.1:${lanAddr.port}`,
      remoteBase: `http://${remoteHost}:${remotePort}`,
      remoteHost,
    };
  }

  test("exceed limit on remote => 429 RATE_LIMITED; same count on LAN stays 200", async () => {
    const { lanBase, remoteBase } = await buildDual(true);
    const { tokenHash } = await setupAndPair(lanBase);

    // 20 requests/min allowed per key. Make 20 valid requests on LAN => all 200.
    for (let i = 0; i < 20; i++) {
      const p = makeProof(tokenHash, String(i).padStart(32, "a"));
      const res = await postJson(`${lanBase}/api/v1/server-proof`, { nonce: p.nonce, hint: p.hint });
      expect(res.status, `lan request ${i}`).toBe(200);
      expect(res.body).toEqual({ proof: p.expectedProof });
    }

    // Same count on remote: first 20 pass, 21st is rate limited.
    for (let i = 0; i < 20; i++) {
      const p = makeProof(tokenHash, String(i).padStart(32, "b"));
      const res = await postJson(`${remoteBase}/api/v1/server-proof`, { nonce: p.nonce, hint: p.hint });
      expect(res.status, `remote request ${i}`).toBe(200);
      expect(res.body).toEqual({ proof: p.expectedProof });
    }
    const limited = await postJson(`${remoteBase}/api/v1/server-proof`, { nonce: "c".repeat(32), hint: hmacSha256Hex(tokenHash, `client:${"c".repeat(32)}`) });
    expect(limited.status).toBe(429);
    expect(limited.body).toMatchObject({ code: "RATE_LIMITED" });

    // LAN still unaffected after remote limit hit.
    const lanAfter = await postJson(`${lanBase}/api/v1/server-proof`, { nonce: "d".repeat(32), hint: hmacSha256Hex(tokenHash, `client:${"d".repeat(32)}`) });
    expect(lanAfter.status).toBe(200);
  });

  test("flag off => no throttle behavior change on remote listener", async () => {
    const { lanBase, remoteBase } = await buildDual(false);
    const { tokenHash } = await setupAndPair(lanBase);

    for (let i = 0; i < 25; i++) {
      const p = makeProof(tokenHash, String(i).padStart(32, "e"));
      const res = await postJson(`${remoteBase}/api/v1/server-proof`, { nonce: p.nonce, hint: p.hint });
      expect(res.status, `remote request ${i} flag off`).toBe(200);
      expect(res.body).toEqual({ proof: p.expectedProof });
    }
  });

  test("429 happens before Zod parse and before proveIdentity (real counter, no behavior replacement)", async () => {
    const { lanBase, remoteBase } = await buildDual(true);
    const { tokenHash } = await setupAndPair(lanBase);

    // Instrument real method to count calls; preserve original behavior.
    const orig = DevicesService.prototype.proveIdentity;
    let calls = 0;
    DevicesService.prototype.proveIdentity = function (this: DevicesService, ...args: [string, string]) {
      calls++;
      return orig.apply(this, args);
    };
    cleanups.push(async () => { DevicesService.prototype.proveIdentity = orig; });

    // Exhaust limit with 20 valid requests.
    for (let i = 0; i < 20; i++) {
      const p = makeProof(tokenHash, String(i).padStart(32, "f"));
      const res = await postJson(`${remoteBase}/api/v1/server-proof`, { nonce: p.nonce, hint: p.hint });
      expect(res.status).toBe(200);
    }
    expect(calls).toBe(20);

    // Next request has INVALID body (would be VALIDATION if parse ran). Must get 429, not 400.
    const limitedInvalid = await postJson(`${remoteBase}/api/v1/server-proof`, { nonce: "short", hint: "bad" });
    expect(limitedInvalid.status).toBe(429);
    expect(limitedInvalid.body).toMatchObject({ code: "RATE_LIMITED" });

    // proveIdentity must NOT have been called for the throttled request.
    expect(calls).toBe(20);

    // A valid-shaped but unknown-hint request would also be throttled before proveIdentity.
    const limitedUnknown = await postJson(`${remoteBase}/api/v1/server-proof`, { nonce: "0".repeat(32), hint: "0".repeat(64) });
    expect(limitedUnknown.status).toBe(429);
    expect(calls).toBe(20);
  });

  test("different key (socket remoteAddress) is isolated (real class, no mocks)", () => {
    const t = new ServerProofThrottle({ max: 2, windowMs: 60_000, cleanupIntervalMs: 60_000 });
    try {
      // same key (remote + same address) hits limit
      expect(t.check("remote", "100.64.0.2")).toEqual({ limited: false });
      expect(t.check("remote", "100.64.0.2")).toEqual({ limited: false });
      expect(t.check("remote", "100.64.0.2")).toEqual({ limited: true });

      // different socket remoteAddress => independent bucket
      expect(t.check("remote", "100.64.0.3")).toEqual({ limited: false });
      expect(t.check("remote", "100.64.0.3")).toEqual({ limited: false });
      expect(t.check("remote", "100.64.0.3")).toEqual({ limited: true });

      // undefined remoteAddress => fixed fail-closed key ("unknown"), isolated from real IPs
      expect(t.check("remote", undefined)).toEqual({ limited: false });
      expect(t.check("remote", undefined)).toEqual({ limited: false });
      expect(t.check("remote", undefined)).toEqual({ limited: true });
      // still limited (same fail-closed bucket)
      expect(t.check("remote", undefined)).toEqual({ limited: true });
    } finally {
      t.stop();
    }
  });
});
