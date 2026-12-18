import http from "node:http";
import { createHash, createHmac } from "node:crypto";
import { afterEach, describe, expect, test, vi } from "vitest";

vi.setConfig({ testTimeout: 30000 });
import { buildApp } from "../app.js";
import { requestSource } from "./requestContext.js";
import { freshDb } from "../testUtils.js";
import { REMOTE_ALLOWED_PUBLIC_PATHS } from "./tunnel.js";

const LOCAL_TOKEN = "c".repeat(64);
const OWNER_PASSWORD = "owner-pass-123";
const STAFF_PIN = "1234";

function sha256Hex(value: string): string {
  return createHash("sha256").update(value).digest("hex");
}
function hmacSha256Hex(key: string, message: string): string {
  return createHmac("sha256", key).update(message).digest("hex");
}

async function listen(server: http.Server, host: string, port = 0): Promise<number> {
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen({ host, port }, () => {
      server.off("error", reject);
      resolve();
    });
  });
  const addr = server.address();
  if (!addr || typeof addr !== "object") throw new Error("no address");
  return addr.port;
}

async function closeServer(server?: http.Server): Promise<void> {
  if (!server) return;
  await new Promise<void>((resolve) => server.close(() => resolve()));
}

async function postJson(url: string, body: unknown, headers?: Record<string, string>) {
  const res = await fetch(url, {
    method: "POST",
    headers: { "content-type": "application/json", ...(headers ?? {}) },
    body: JSON.stringify(body),
  });
  const text = await res.text();
  return { status: res.status, body: text ? (JSON.parse(text) as unknown) : undefined, text };
}

async function getJson(url: string, headers?: Record<string, string>) {
  const res = await fetch(url, { headers });
  const text = await res.text();
  return { status: res.status, body: text ? (JSON.parse(text) as unknown) : undefined, text };
}

function seedStaffUser(db: ReturnType<typeof freshDb>, userId: number) {
  // Make the seeded user active cashier with a known PIN hash by using auth service path is complex;
  // easier to insert directly and then use app endpoint to reset pin as owner in tests.
  // But we need a real user account. We'll create via API in tests.
  void db;
  void userId;
}

describe("phase 2: remote owner-only policy on tailscale listener (flagged)", () => {
  const cleanups: Array<() => Promise<void>> = [];
  const originalFlag = process.env.CASHIER_REMOTE_OWNER_ONLY;

  afterEach(async () => {
    if (originalFlag === undefined) delete process.env.CASHIER_REMOTE_OWNER_ONLY;
    else process.env.CASHIER_REMOTE_OWNER_ONLY = originalFlag;
    vi.restoreAllMocks();
    while (cleanups.length) await cleanups.pop()!();
  });

  function nonLoopbackIpv4(): string | undefined {
    const os = require("node:os") as typeof import("node:os");
    for (const entries of Object.values(os.networkInterfaces())) {
      for (const entry of entries ?? []) {
        if (entry.family === "IPv4" && !entry.internal) return entry.address;
      }
    }
    return undefined;
  }

  async function buildDualListenerApp(options: { remoteOwnerOnly: boolean }) {
    process.env.CASHIER_REMOTE_OWNER_ONLY = options.remoteOwnerOnly ? "1" : "0";
    const remoteHost = nonLoopbackIpv4() ?? "127.0.0.1";

    const db = freshDb();
    const lanListeners: Array<{ host: string; port: number }> = [];
    const tailscaleListeners: Array<{ host: string; port: number }> = [];
    const app = await buildApp({
      db,
      localSetupToken: LOCAL_TOKEN,
      dataDir: ":memory:",
      lanListeners,
      tailscaleListeners,
    });
    app.get("/__test/source", async (req) => ({
      source: requestSource(req),
      localAddress: req.socket.localAddress,
      localPort: req.socket.localPort,
      ip: req.ip,
    }));
    await app.listen({ host: "127.0.0.1", port: 0 });
    const lanAddr = app.server.address();
    if (!lanAddr || typeof lanAddr !== "object") throw new Error("missing lan addr");
    lanListeners.splice(0, lanListeners.length, { host: "127.0.0.1", port: lanAddr.port });

    // Remote listener: non-loopback IP so fail-closed classifies it as remote.
    const tsServer = http.createServer((req, res) => {
      (app.server as http.Server).emit("request", req, res);
    });
    const tsPort = await listen(tsServer, remoteHost, 0);
    // runtime would update mutable tailscaleListeners; keep ref updated too
    tailscaleListeners.splice(0, tailscaleListeners.length, { host: remoteHost, port: tsPort });

    cleanups.push(async () => {
      await closeServer(tsServer);
      await app.close();
      db.close();
    });

    const lanBase = `http://127.0.0.1:${lanAddr.port}`;
    const tsBase = `http://${remoteHost}:${tsPort}`;
    return { app, db, lanBase, tsBase, lanPort: lanAddr.port, tsPort, remoteHost };
  }

  async function setupOwner(base: string) {
    const res = await postJson(`${base}/api/v1/setup`, { password: OWNER_PASSWORD, shop_name: "متجر" });
    expect(res.status).toBe(201);
    return res.body as { recovery_code: string; lan_access_key: string };
  }

  async function loginOwnerLan(lanBase: string) {
    const res = await postJson(`${lanBase}/api/v1/auth/login`, { secret: OWNER_PASSWORD }, { "x-cashier-local-token": LOCAL_TOKEN });
    expect(res.status).toBe(200);
    return res.body as { session_token: string; owner_token: string; user: { id: number } };
  }

  async function createStaff(lanBase: string, ownerToken: string) {
    const create = await postJson(
      `${lanBase}/api/v1/users`,
      { name: "كاشير اختبار", role: "cashier", pin: STAFF_PIN },
      { "x-cashier-local-token": LOCAL_TOKEN, "x-owner-token": ownerToken },
    );
    expect(create.status).toBe(201);
    return create.body as { id: number; name: string; role: string };
  }

  async function pairMobile(tsOrLanBase: string, ownerToken: string, lanBaseForCode: string) {
    const codeRes = await postJson(
      `${lanBaseForCode}/api/v1/pairing-codes`,
      { kind: "mobile" },
      { "x-cashier-local-token": LOCAL_TOKEN, "x-owner-token": ownerToken },
    );
    expect(codeRes.status).toBe(201);
    const code = (codeRes.body as { code: string }).code;
    const pair = await postJson(`${tsOrLanBase}/api/v1/devices/pair`, { code, name: "جوال اختبار" });
    return pair;
  }

  test("PUBLIC_PATHS decision on remote (documented): /health,/setup/status,/server-proof allowed; /server-info and /setup blocked", async () => {
    const { tsBase, lanBase } = await buildDualListenerApp({ remoteOwnerOnly: true });
    await setupOwner(lanBase);

    // Allowed public paths on remote (decision: liveness + setup-state probe + proof only)
    const health = await getJson(`${tsBase}/api/v1/health`);
    expect(health.status).toBe(200);
    const setupStatus = await getJson(`${tsBase}/api/v1/setup/status`);
    expect(setupStatus.status).toBe(200);

    // /server-proof is allowed on remote (challenge/response HMAC only; no token/hash leaked).
    // Unknown hint still reaches handler and returns the normal 404 shape.
    const proofUnknown = await postJson(`${tsBase}/api/v1/server-proof`, { nonce: "0".repeat(32), hint: "0".repeat(64) });
    expect(proofUnknown.status).toBe(404);
    expect(proofUnknown.body).toMatchObject({ code: "DEVICE_NOT_FOUND" });

    // Blocked on remote (decision: server-info not needed over remote; setup is sensitive/bootstrap)
    const serverInfo = await getJson(`${tsBase}/api/v1/server-info`);
    expect(serverInfo.status).toBe(403);
    expect(serverInfo.body).toMatchObject({ code: "REMOTE_ACTION_BLOCKED" });
    const setup = await postJson(`${tsBase}/api/v1/setup`, { password: OWNER_PASSWORD, shop_name: "x" });
    expect(setup.status).toBe(403);
    expect(setup.body).toMatchObject({ code: "REMOTE_ACTION_BLOCKED" });

    // Sanity: same endpoints still work on LAN.
    const lanHealth = await getJson(`${lanBase}/api/v1/health`);
    expect(lanHealth.status).toBe(200);
    const lanServerInfo = await getJson(`${lanBase}/api/v1/server-info`);
    expect(lanServerInfo.status).toBe(200);
    const lanProof = await postJson(`${lanBase}/api/v1/server-proof`, { nonce: "0".repeat(32), hint: "0".repeat(64) });
    expect(lanProof.status).toBe(404);
    expect(lanProof.body).toMatchObject({ code: "DEVICE_NOT_FOUND" });

    // Keep the constant in sync with the documented decision.
    expect([...REMOTE_ALLOWED_PUBLIC_PATHS].sort()).toEqual([
      "/api/v1/health",
      "/api/v1/server-proof",
      "/api/v1/setup/status",
    ]);
  });

  test("remote allows /server-proof (valid proof) when auth_enforced is off and on; /setup and /connection-info stay blocked; invalid proof keeps same shape", async () => {
    const { tsBase, lanBase } = await buildDualListenerApp({ remoteOwnerOnly: true });
    await setupOwner(lanBase);
    const owner = await loginOwnerLan(lanBase);

    // Pair a real device on LAN to get a token (needed for a valid proof).
    const codeRes = await postJson(`${lanBase}/api/v1/pairing-codes`, { kind: "mobile" }, { "x-cashier-local-token": LOCAL_TOKEN, "x-owner-token": owner.owner_token });
    expect(codeRes.status).toBe(201);
    const pair = await postJson(`${lanBase}/api/v1/devices/pair`, { code: (codeRes.body as any).code, name: "جوال" });
    expect(pair.status).toBe(201);
    const token = (pair.body as any).token as string;
    const tokenHash = sha256Hex(token);

    const makeProofReq = () => {
      const nonce = "a".repeat(32);
      const hint = hmacSha256Hex(tokenHash, `client:${nonce}`);
      const expectedProof = hmacSha256Hex(tokenHash, `server:${nonce}`);
      return { nonce, hint, expectedProof };
    };

    // auth_enforced OFF: server-proof works on remote and returns valid proof.
    const p1 = makeProofReq();
    const okOff = await postJson(`${tsBase}/api/v1/server-proof`, { nonce: p1.nonce, hint: p1.hint });
    expect(okOff.status).toBe(200);
    expect(okOff.body).toEqual({ proof: p1.expectedProof });

    // invalid/unknown hint on remote returns same shape as LAN (404 DEVICE_NOT_FOUND), not a leak.
    const bad = await postJson(`${tsBase}/api/v1/server-proof`, { nonce: "b".repeat(32), hint: "0".repeat(64) });
    expect(bad.status).toBe(404);
    expect(bad.body).toMatchObject({ code: "DEVICE_NOT_FOUND" });

    // invalid shape returns validation error (same as normal handler behavior).
    const malformed = await postJson(`${tsBase}/api/v1/server-proof`, { nonce: "short", hint: "bad" });
    expect(malformed.status).toBe(400);
    expect(malformed.body).toMatchObject({ code: "VALIDATION" });

    // /setup and /connection-info remain blocked on remote while auth_enforced off.
    const setupOff = await postJson(`${tsBase}/api/v1/setup`, { password: OWNER_PASSWORD, shop_name: "x" });
    expect(setupOff.status).toBe(403);
    expect(setupOff.body).toMatchObject({ code: "REMOTE_ACTION_BLOCKED" });
    const connOff = await getJson(`${tsBase}/api/v1/connection-info`, { "x-device-token": token });
    expect(connOff.status).toBe(403);
    expect(connOff.body).toMatchObject({ code: "REMOTE_ACTION_BLOCKED" });

    // Enable auth_enforced.
    const staff = await createStaff(lanBase, owner.owner_token);
    await fetch(`${lanBase}/api/v1/users/${staff.id}/permissions`, { method:"PUT", headers:{ "content-type":"application/json", "x-cashier-local-token": LOCAL_TOKEN, "x-owner-token": owner.owner_token }, body: JSON.stringify({ permissions:["page.home"] }) });
    const enforce = await fetch(`${lanBase}/api/v1/settings/auth-enforced`, { method:"PUT", headers:{ "content-type":"application/json", "x-cashier-local-token": LOCAL_TOKEN, "x-owner-token": owner.owner_token }, body: JSON.stringify({ enabled:true }) });
    expect(enforce.status).toBe(200);

    // auth_enforced ON: server-proof still works on remote and returns valid proof.
    const p2 = makeProofReq();
    const okOn = await postJson(`${tsBase}/api/v1/server-proof`, { nonce: p2.nonce, hint: p2.hint });
    expect(okOn.status).toBe(200);
    expect(okOn.body).toEqual({ proof: p2.expectedProof });

    // still blocked on remote with auth_enforced ON.
    const setupOn = await postJson(`${tsBase}/api/v1/setup`, { password: OWNER_PASSWORD, shop_name: "x" });
    expect(setupOn.status).toBe(403);
    expect(setupOn.body).toMatchObject({ code: "REMOTE_ACTION_BLOCKED" });
    const connOn = await getJson(`${tsBase}/api/v1/connection-info`, { "x-device-token": token });
    expect(connOn.status).toBe(403);
    expect(connOn.body).toMatchObject({ code: "REMOTE_ACTION_BLOCKED" });
  });

  test("listener metadata is real: socket.localAddress/localPort differ by listener and are exposed correctly", async () => {
    const { lanBase, tsBase, lanPort, tsPort, remoteHost } = await buildDualListenerApp({ remoteOwnerOnly: true });

    const lan = await getJson(`${lanBase}/__test/source`);
    expect(lan.status).toBe(200);
    expect(lan.body).toMatchObject({ source: "lan", localAddress: "127.0.0.1", localPort: lanPort });

    const ts = await getJson(`${tsBase}/__test/source`);
    expect(ts.status).toBe(200);
    expect(ts.body).toMatchObject({ source: "remote", localAddress: remoteHost, localPort: tsPort });
    expect((ts.body as { ip: string }).ip).toEqual(expect.any(String));
  });

  test("staff login is rejected on tailscale but works on LAN; same account, same server", async () => {
    const { lanBase, tsBase } = await buildDualListenerApp({ remoteOwnerOnly: true });
    await setupOwner(lanBase);
    const owner = await loginOwnerLan(lanBase);
    const staff = await createStaff(lanBase, owner.owner_token);
    await fetch(`${lanBase}/api/v1/users/${staff.id}/permissions`, { method:"PUT", headers:{ "content-type":"application/json", "x-cashier-local-token": LOCAL_TOKEN, "x-owner-token": owner.owner_token }, body: JSON.stringify({ permissions:["page.home"] }) });
    const enforce = await fetch(`${lanBase}/api/v1/settings/auth-enforced`, { method:"PUT", headers:{ "content-type":"application/json", "x-cashier-local-token": LOCAL_TOKEN, "x-owner-token": owner.owner_token }, body: JSON.stringify({ enabled:true }) });
    expect(enforce.status).toBe(200);

    // Remote requests use a real paired device credential now (the local token is LAN-only).
    const device = await pairMobile(lanBase, owner.owner_token, lanBase);
    expect(device.status).toBe(201);
    const remoteDeviceHeaders = { "x-device-token": (device.body as { token: string }).token };

    // Staff PIN on tailscale => rejected (unified remote login failure, no role/mode hint)
    const tsStaff = await postJson(`${tsBase}/api/v1/auth/login`, { secret: STAFF_PIN }, remoteDeviceHeaders);
    expect(tsStaff.status).toBe(401);
    expect(tsStaff.body).toMatchObject({ code: "BAD_LOGIN", message_ar: "بيانات الدخول غير صحيحة" });

    // Same staff PIN on LAN => success (unchanged)
    const lanStaff = await postJson(`${lanBase}/api/v1/auth/login`, { secret: STAFF_PIN }, { "x-cashier-local-token": LOCAL_TOKEN });
    expect(lanStaff.status).toBe(200);
    expect(lanStaff.body).toMatchObject({ user: { role: "cashier" } });
  });

  test("owner PIN is rejected on tailscale but owner password is accepted on tailscale; PIN still works on LAN", async () => {
    const { lanBase, tsBase, db } = await buildDualListenerApp({ remoteOwnerOnly: true });
    await setupOwner(lanBase);
    const owner = await loginOwnerLan(lanBase);

    // Set an owner PIN through LAN (owner session + current password).
    const setPin = await postJson(
      `${lanBase}/api/v1/auth/owner-pin`,
      { pin: "654321", current_password: OWNER_PASSWORD },
      { "x-cashier-local-token": LOCAL_TOKEN, "x-owner-token": owner.owner_token, "x-session-token": owner.session_token },
    );
    expect(setPin.status).toBe(200);
    // Prereqs for auth_enforced: active cashier with PIN+permission and local cashier device.
    const staff = await createStaff(lanBase, owner.owner_token);
    await fetch(`${lanBase}/api/v1/users/${staff.id}/permissions`, { method:"PUT", headers:{ "content-type":"application/json", "x-cashier-local-token": LOCAL_TOKEN, "x-owner-token": owner.owner_token }, body: JSON.stringify({ permissions:["page.home"] }) });
    // Ensure local cashier device is registered (embedded PC is registered on local use; login already did it).
    const enforce = await fetch(`${lanBase}/api/v1/settings/auth-enforced`, { method:"PUT", headers:{ "content-type":"application/json", "x-cashier-local-token": LOCAL_TOKEN, "x-owner-token": owner.owner_token }, body: JSON.stringify({ enabled:true }) });
    expect(enforce.status).toBe(200);
    void db;

    // Remote requests use a real paired device credential now (the local token is LAN-only).
    const device = await pairMobile(lanBase, owner.owner_token, lanBase);
    expect(device.status).toBe(201);
    const remoteDeviceHeaders = { "x-device-token": (device.body as { token: string }).token };

    // Owner PIN on tailscale => rejected (same unified message/code as any remote login failure).
    const tsPin = await postJson(`${tsBase}/api/v1/auth/login`, { secret: "654321" }, remoteDeviceHeaders);
    expect(tsPin.status).toBe(401);
    expect(tsPin.body).toMatchObject({ code: "BAD_LOGIN", message_ar: "بيانات الدخول غير صحيحة" });

    // Owner password on tailscale => accepted.
    const tsPass = await postJson(`${tsBase}/api/v1/auth/login`, { secret: OWNER_PASSWORD }, remoteDeviceHeaders);
    expect(tsPass.status).toBe(200);
    expect(tsPass.body).toMatchObject({ user: { role: "owner" } });

    // Owner PIN on LAN still works.
    const lanPin = await postJson(`${lanBase}/api/v1/auth/login`, { secret: "654321" }, { "x-cashier-local-token": LOCAL_TOKEN });
    expect(lanPin.status).toBe(200);
    expect(lanPin.body).toMatchObject({ user: { role: "owner" } });
  });

  test("spoofed tailscale/forwarded headers on LAN do not trigger phase-2 remote-owner-only policy", async () => {
    const { lanBase } = await buildDualListenerApp({ remoteOwnerOnly: true });
    await setupOwner(lanBase);
    const owner = await loginOwnerLan(lanBase);
    await createStaff(lanBase, owner.owner_token);

    const spoofHeaders = {
      "x-cashier-local-token": LOCAL_TOKEN,
      "x-forwarded-for": "100.64.0.5",
      "cf-connecting-ip": "100.64.0.5",
      forwarded: "for=100.64.0.5",
    };

    // Source is classified by listener (LAN), not by headers. Phase-2 policy must not apply.
    const lanStaff = await postJson(`${lanBase}/api/v1/auth/login`, { secret: STAFF_PIN }, spoofHeaders);
    expect(lanStaff.body).not.toMatchObject({ code: "REMOTE_OWNER_ONLY" });
    expect(lanStaff.body).not.toMatchObject({ code: "REMOTE_ACTION_BLOCKED" });
    expect(lanStaff.body).not.toMatchObject({ code: "REMOTE_PASSWORD_ONLY" });

    // Existing pre-phase2 header-based tunnel guard may still react (REMOTE_NEEDS_AUTH when
    // auth is not enforced) — that is existing behavior, not phase 2. On this setup it blocks
    // before auth; the key assertion is: no phase-2 remote-owner-only code was returned.
    expect([200, 403]).toContain(lanStaff.status);
    if (lanStaff.status === 403) {
      expect(lanStaff.body).toMatchObject({ code: "REMOTE_NEEDS_AUTH" });
    } else {
      expect(lanStaff.body).toMatchObject({ user: { role: "cashier" } });
    }
  });

  test("flag off: tailscale listener behaves like before (no remote-owner-only enforcement)", async () => {
    const { lanBase, tsBase } = await buildDualListenerApp({ remoteOwnerOnly: false });
    await setupOwner(lanBase);
    const owner = await loginOwnerLan(lanBase);
    await createStaff(lanBase, owner.owner_token);

    // Staff PIN over tailscale listener is allowed when policy flag is off.
    const tsStaff = await postJson(`${tsBase}/api/v1/auth/login`, { secret: STAFF_PIN }, { "x-cashier-local-token": LOCAL_TOKEN });
    expect(tsStaff.status).toBe(200);
    expect(tsStaff.body).toMatchObject({ user: { role: "cashier" } });
  });

  test("non-owner session is denied on tailscale but same session works on LAN; blocked paths are denied on tailscale", async () => {
    const { lanBase, tsBase } = await buildDualListenerApp({ remoteOwnerOnly: true });
    await setupOwner(lanBase);
    const owner = await loginOwnerLan(lanBase);
    const staff = await createStaff(lanBase, owner.owner_token);
    await fetch(`${lanBase}/api/v1/users/${staff.id}/permissions`, { method:"PUT", headers:{ "content-type":"application/json", "x-cashier-local-token": LOCAL_TOKEN, "x-owner-token": owner.owner_token }, body: JSON.stringify({ permissions:["page.home"] }) });
    const enforce = await fetch(`${lanBase}/api/v1/settings/auth-enforced`, { method:"PUT", headers:{ "content-type":"application/json", "x-cashier-local-token": LOCAL_TOKEN, "x-owner-token": owner.owner_token }, body: JSON.stringify({ enabled:true }) });
    expect(enforce.status).toBe(200);

    // Remote requests use a real paired device credential now (the local token is LAN-only).
    const device = await pairMobile(lanBase, owner.owner_token, lanBase);
    expect(device.status).toBe(201);
    const remoteDeviceHeaders = { "x-device-token": (device.body as { token: string }).token };

    const lanStaffLogin = await postJson(`${lanBase}/api/v1/auth/login`, { secret: STAFF_PIN }, remoteDeviceHeaders);
    expect(lanStaffLogin.status).toBe(200);
    const staffSession = (lanStaffLogin.body as { session_token: string }).session_token;

    // Same staff session on LAN works.
    const lanMe = await getJson(`${lanBase}/api/v1/auth/me`, { "x-session-token": staffSession, ...remoteDeviceHeaders });
    expect(lanMe.status).toBe(200);
    expect(lanMe.body).toMatchObject({ user: { role: "cashier" }, is_owner: false });

    // Same staff session on tailscale is rejected.
    const tsMe = await getJson(`${tsBase}/api/v1/auth/me`, { "x-session-token": staffSession, ...remoteDeviceHeaders });
    expect(tsMe.status).toBe(403);
    expect(tsMe.body).toMatchObject({ code: "REMOTE_OWNER_ONLY" });

    // Explicit blocked paths on tailscale.
    const blocked = await pairMobile(tsBase, owner.owner_token, lanBase);
    expect(blocked.status).toBe(403);
    expect(blocked.body).toMatchObject({ code: "REMOTE_ACTION_BLOCKED" });

    const devices = await getJson(`${tsBase}/api/v1/devices`, { "x-cashier-local-token": LOCAL_TOKEN, "x-owner-token": owner.owner_token });
    expect(devices.status).toBe(403);
    expect(devices.body).toMatchObject({ code: "REMOTE_ACTION_BLOCKED" });
  });

  test("no secrets leak in logs/audit for success, failure, and blocked scenarios", async () => {
    const logSpy = vi.spyOn(console, "log").mockImplementation(() => {});
    const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});
    const errSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    const infoSpy = vi.spyOn(console, "info").mockImplementation(() => {});

    const { lanBase, tsBase, db } = await buildDualListenerApp({ remoteOwnerOnly: true });
    await setupOwner(lanBase);
    const owner = await loginOwnerLan(lanBase);
    const staff = await createStaff(lanBase, owner.owner_token);
    await fetch(`${lanBase}/api/v1/users/${staff.id}/permissions`, { method:"PUT", headers:{ "content-type":"application/json", "x-cashier-local-token": LOCAL_TOKEN, "x-owner-token": owner.owner_token }, body: JSON.stringify({ permissions:["page.home"] }) });
    const enforce = await fetch(`${lanBase}/api/v1/settings/auth-enforced`, { method:"PUT", headers:{ "content-type":"application/json", "x-cashier-local-token": LOCAL_TOKEN, "x-owner-token": owner.owner_token }, body: JSON.stringify({ enabled:true }) });
    expect(enforce.status).toBe(200);

    // Remote requests use a real paired device credential now (the local token is LAN-only).
    const device = await pairMobile(lanBase, owner.owner_token, lanBase);
    expect(device.status).toBe(201);
    const remoteDeviceHeaders = { "x-device-token": (device.body as { token: string }).token };

    const secretValues = [OWNER_PASSWORD, STAFF_PIN, "654321", LOCAL_TOKEN];

    // Failed remote login (wrong password)
    await postJson(`${tsBase}/api/v1/auth/login`, { secret: "wrong-pass-999" }, remoteDeviceHeaders);
    // Blocked remote PIN login
    await postJson(`${tsBase}/api/v1/auth/login`, { secret: STAFF_PIN }, remoteDeviceHeaders);
    // Successful remote owner password login
    await postJson(`${tsBase}/api/v1/auth/login`, { secret: OWNER_PASSWORD }, remoteDeviceHeaders);
    // Blocked path
    await postJson(`${tsBase}/api/v1/devices/pair`, { code: "123456", name: "x" });

    const rows = db.prepare("SELECT action, entity, before_json, after_json, device_name FROM audit_log ORDER BY id").all() as Array<Record<string, unknown>>;
    const actions = rows.map((r) => String(r.action));
    expect(actions).toContain("remote.login_failed");
    expect(actions).toContain("remote.login_success");
    expect(actions).toContain("remote.access_denied_non_owner");

    const auditText = JSON.stringify(rows);
    for (const secret of secretValues) {
      expect(auditText).not.toContain(secret);
    }
    // No token-shaped values in audit details
    expect(auditText).not.toMatch(/"token"\s*:/i);
    expect(auditText).not.toMatch(/"password"\s*:/i);
    expect(auditText).not.toMatch(/"pin"\s*:/i);
    expect(auditText).not.toMatch(/"secret"\s*:/i);

    const loggerText = [...logSpy.mock.calls, ...warnSpy.mock.calls, ...errSpy.mock.calls, ...infoSpy.mock.calls]
      .flat()
      .map((v) => (typeof v === "string" ? v : JSON.stringify(v)))
      .join("\n");
    for (const secret of secretValues) {
      expect(loggerText).not.toContain(secret);
    }
  });

  test("flag on + auth_enforced on: spoofed tunnel headers on LAN do not trigger phase-2 remote codes", async () => {
    process.env.CASHIER_REMOTE_OWNER_ONLY = "1";
    const probe = http.createServer();
    const tsPort = await listen(probe, "127.0.0.1", 0);
    await closeServer(probe);

    const db = freshDb();
    const app = await buildApp({
      db,
      localSetupToken: LOCAL_TOKEN,
      dataDir: ":memory:",
      tailscaleListeners: [{ host: "127.0.0.1", port: tsPort }],
    });
    await app.listen({ host: "127.0.0.1", port: 0 });
    const lanAddr = app.server.address();
    if (!lanAddr || typeof lanAddr !== "object") throw new Error("missing lan addr");
    const tsServer = http.createServer((req, res) => {
      (app.server as http.Server).emit("request", req, res);
    });
    await new Promise<void>((resolve, reject) => {
      tsServer.once("error", reject);
      tsServer.listen({ host: "127.0.0.1", port: tsPort }, () => {
        tsServer.off("error", reject);
        resolve();
      });
    });
    cleanups.push(async () => {
      await closeServer(tsServer);
      await app.close();
      db.close();
    });

    const lanBase = `http://127.0.0.1:${lanAddr.port}`;

    // Setup owner + local device
    const setup = await postJson(`${lanBase}/api/v1/setup`, { password: OWNER_PASSWORD, shop_name: "متجر" });
    expect(setup.status).toBe(201);
    const ownerLogin = await postJson(`${lanBase}/api/v1/auth/login`, { secret: OWNER_PASSWORD }, { "x-cashier-local-token": LOCAL_TOKEN });
    expect(ownerLogin.status).toBe(200);
    const owner = ownerLogin.body as { session_token: string; owner_token: string };

    // Create staff (real account) and ensure it has at least one permission (template copy at creation should do this)
    const create = await postJson(
      `${lanBase}/api/v1/users`,
      { name: "كاشير إنفورس", role: "cashier", pin: STAFF_PIN },
      { "x-cashier-local-token": LOCAL_TOKEN, "x-owner-token": owner.owner_token },
    );
    expect(create.status).toBe(201);
    const staff = create.body as { id: number };

    // Make sure staff has at least one permission for auth_enforced prerequisite
    const grant = await fetch(`${lanBase}/api/v1/users/${staff.id}/permissions`, {
      method: "PUT",
      headers: { "content-type": "application/json", "x-cashier-local-token": LOCAL_TOKEN, "x-owner-token": owner.owner_token },
      body: JSON.stringify({ permissions: ["page.home"] }),
    });
    expect(grant.status).toBe(200);

    // Enable auth_enforced
    const enforceRes = await fetch(`${lanBase}/api/v1/settings/auth-enforced`, {
      method: "PUT",
      headers: { "content-type": "application/json", "x-cashier-local-token": LOCAL_TOKEN, "x-owner-token": owner.owner_token },
      body: JSON.stringify({ enabled: true }),
    });
    expect(enforceRes.status).toBe(200);

    const spoofHeaders = {
      "x-cashier-local-token": LOCAL_TOKEN,
      "x-forwarded-for": "100.64.0.5",
      "cf-connecting-ip": "100.64.0.5",
      forwarded: "for=100.64.0.5",
    };

    // LAN request with spoofed headers should behave as normal LAN request (not phase-2 remote codes).
    const lanStaff = await postJson(`${lanBase}/api/v1/auth/login`, { secret: STAFF_PIN }, spoofHeaders);
    expect(lanStaff.body).not.toMatchObject({ code: "REMOTE_OWNER_ONLY" });
    expect(lanStaff.body).not.toMatchObject({ code: "REMOTE_ACTION_BLOCKED" });
    expect(lanStaff.body).not.toMatchObject({ code: "REMOTE_PASSWORD_ONLY" });
    expect(lanStaff.status).toBe(200);
    expect(lanStaff.body).toMatchObject({ user: { role: "cashier" } });
  });

  test("flag on: owner PIN login is accepted on LAN (source is LAN, not remote)", async () => {
    const { lanBase } = await buildDualListenerApp({ remoteOwnerOnly: true });
    await setupOwner(lanBase);
    const owner = await loginOwnerLan(lanBase);

    const setPin = await postJson(
      `${lanBase}/api/v1/auth/owner-pin`,
      { pin: "654321", current_password: OWNER_PASSWORD },
      { "x-cashier-local-token": LOCAL_TOKEN, "x-owner-token": owner.owner_token, "x-session-token": owner.session_token },
    );
    expect(setPin.status).toBe(200);

    const lanPin = await postJson(`${lanBase}/api/v1/auth/login`, { secret: "654321" }, { "x-cashier-local-token": LOCAL_TOKEN });
    expect(lanPin.status).toBe(200);
    expect(lanPin.body).toMatchObject({ user: { role: "owner" } });
  });

  test("flag on: staff behaves as today on LAN", async () => {
    const { lanBase } = await buildDualListenerApp({ remoteOwnerOnly: true });
    await setupOwner(lanBase);
    const owner = await loginOwnerLan(lanBase);
    await createStaff(lanBase, owner.owner_token);

    const lanStaff = await postJson(`${lanBase}/api/v1/auth/login`, { secret: STAFF_PIN }, { "x-cashier-local-token": LOCAL_TOKEN });
    expect(lanStaff.status).toBe(200);
    expect(lanStaff.body).toMatchObject({ user: { role: "cashier" } });

    const staffSession = (lanStaff.body as { session_token: string }).session_token;
    const me = await getJson(`${lanBase}/api/v1/auth/me`, { "x-session-token": staffSession, "x-cashier-local-token": LOCAL_TOKEN });
    expect(me.status).toBe(200);
    expect(me.body).toMatchObject({ user: { role: "cashier" }, is_owner: false });
  });

  test("phase2 tailscale: encoded/abnormal paths are still blocked before handler (no bypass)", async () => {
    const { tsBase, lanBase } = await buildDualListenerApp({ remoteOwnerOnly: true });
    await setupOwner(lanBase);

    const rawRequest = (path: string) => new Promise<{ status: number; body: string }>((resolve, reject) => {
      const url = new URL(tsBase);
      const req = http.request({
        host: url.hostname,
        port: url.port,
        method: "POST",
        path,
        headers: { "content-type": "application/json" },
      }, (res) => {
        let data = "";
        res.setEncoding("utf8");
        res.on("data", (c) => (data += c));
        res.on("end", () => resolve({ status: res.statusCode ?? 0, body: data }));
      });
      req.on("error", reject);
      req.write(JSON.stringify({ code: "123456", name: "x" }));
      req.end();
    });

    const cases = [
      "/api/v1/%64evices/pair",      // encoded 'd'
      "/api/v1/%70airing-codes",     // encoded 'p'
      "/api/v1/devices%2Fpair",      // encoded slash
      "/api/v1//devices/pair",       // double slash
      "/api/v1/devices/pair/",       // trailing slash
    ];

    for (const path of cases) {
      const res = await rawRequest(path);
      // Secure expectation: blocked by tailscale policy before handler.
      // If this fails, the path reached a handler (e.g. BAD_PAIRING_CODE/VALIDATION/404) and bypass exists.
      expect(res.status, `path=${path} body=${res.body}`).toBe(403);
      expect(res.body, `path=${path}`).toContain("REMOTE_ACTION_BLOCKED");
    }
  });

  test("auth_enforced=0 + flag on + remote: unauthenticated request to non-public path is denied (no loopback exception for remote-classified request)", async () => {
    const { tsBase, lanBase } = await buildDualListenerApp({ remoteOwnerOnly: true });
    await setupOwner(lanBase);

    const res = await getJson(`${tsBase}/api/v1/products`);
    // auth_enforced is off, but source is remote + flag on => deny outside public allowlist.
    expect(res.status).toBe(403);
    expect(res.body).toMatchObject({ code: "REMOTE_ACTION_BLOCKED" });
  });

  test("tailscale address change during runtime simulation: newly attached non-loopback listener is classified as remote (fail-closed)", async () => {
    // Simulates runtime retry attaching a listener AFTER app was built without that listener metadata.
    // With fail-closed classification, any non-loopback non-LAN listener is remote even if metadata was absent.
    const os = await import("node:os");
    let lanIp: string | undefined;
    for (const entries of Object.values(os.networkInterfaces())) {
      for (const entry of entries ?? []) {
        if ((entry as any).family === "IPv4" && !(entry as any).internal) { lanIp = (entry as any).address; break; }
      }
      if (lanIp) break;
    }
    if (!lanIp) return;

    process.env.CASHIER_REMOTE_OWNER_ONLY = "1";
    const db = freshDb();
    const lanListeners: Array<{ host: string; port: number }> = [];
    const tailscaleListeners: Array<{ host: string; port: number }> = []; // absent at startup
    const app = await buildApp({
      db,
      localSetupToken: LOCAL_TOKEN,
      dataDir: ":memory:",
      lanListeners,
      tailscaleListeners,
    });
    app.get("/__test/source", async (req) => ({ source: requestSource(req) }));
    await app.listen({ host: "127.0.0.1", port: 0 });
    const lanAddr = app.server.address();
    if (!lanAddr || typeof lanAddr !== "object") throw new Error("missing lan addr");
    lanListeners.splice(0, lanListeners.length, { host: "127.0.0.1", port: lanAddr.port });

    // "Runtime retry" attaches a new listener later on a non-loopback IP.
    const tsServer = http.createServer((req, res) => {
      (app.server as http.Server).emit("request", req, res);
    });
    const tsPort = await listen(tsServer, lanIp, 0);
    // Simulate runtime updating mutable tailscaleListeners ref (runtime now does this).
    tailscaleListeners.splice(0, tailscaleListeners.length, { host: lanIp, port: tsPort });
    cleanups.push(async () => {
      await closeServer(tsServer);
      await app.close();
      db.close();
    });

    // Request on newly attached non-loopback listener => remote (fail-closed).
    const res = await getJson(`http://${lanIp}:${tsPort}/__test/source`);
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ source: "remote" });
  });

  test("flag off: no behavioral change even with fail-closed classification (remote listener behaves as before)", async () => {
    const { lanBase, tsBase } = await buildDualListenerApp({ remoteOwnerOnly: false });
    await setupOwner(lanBase);
    const owner = await loginOwnerLan(lanBase);
    const staff = await createStaff(lanBase, owner.owner_token);
    await fetch(`${lanBase}/api/v1/users/${staff.id}/permissions`, { method:"PUT", headers:{ "content-type":"application/json", "x-cashier-local-token": LOCAL_TOKEN, "x-owner-token": owner.owner_token }, body: JSON.stringify({ permissions:["page.home"] }) });

    // Staff login on remote listener succeeds when flag off (no phase-2 enforcement).
    const tsStaff = await postJson(`${tsBase}/api/v1/auth/login`, { secret: STAFF_PIN }, { "x-cashier-local-token": LOCAL_TOKEN });
    expect(tsStaff.status).toBe(200);
    expect(tsStaff.body).toMatchObject({ user: { role: "cashier" } });

    // Sensitive path on remote listener is also not blocked by phase-2 when flag off.
    // (It may still be blocked by other existing guards like LOCAL_ONLY/owner checks; we assert no REMOTE_* phase-2 code.)
    const pair = await postJson(`${tsBase}/api/v1/devices/pair`, { code: "123456", name: "x" });
    expect(pair.body).not.toMatchObject({ code: "REMOTE_ACTION_BLOCKED" });
    expect(pair.body).not.toMatchObject({ code: "REMOTE_OWNER_ONLY" });
  });

  test("127.0.0.1 and machine LAN IP are always classified as lan (localhost resolves to loopback)", async () => {
    const os = await import("node:os");
    let lanIp: string | undefined;
    for (const entries of Object.values(os.networkInterfaces())) {
      for (const entry of entries ?? []) {
        if ((entry as any).family === "IPv4" && !(entry as any).internal) { lanIp = (entry as any).address; break; }
      }
      if (lanIp) break;
    }

    process.env.CASHIER_REMOTE_OWNER_ONLY = "1";
    const db = freshDb();
    const lanListeners: Array<{ host: string; port: number }> = [];
    const tailscaleListeners: Array<{ host: string; port: number }> = [];
    const app = await buildApp({ db, localSetupToken: LOCAL_TOKEN, dataDir: ":memory:", lanListeners, tailscaleListeners });
    app.get("/__test/source", async (req) => ({ source: requestSource(req), localAddress: req.socket.localAddress }));
    await app.listen({ host: "127.0.0.1", port: 0 });
    const loopAddr = app.server.address();
    if (!loopAddr || typeof loopAddr !== "object") throw new Error("missing addr");
    lanListeners.splice(0, lanListeners.length, { host: "127.0.0.1", port: loopAddr.port });

    const loopRes = await getJson(`http://127.0.0.1:${loopAddr.port}/__test/source`);
    expect(loopRes.body).toMatchObject({ source: "lan" });

    if (lanIp) {
      const lanServer = http.createServer((req, res) => { (app.server as http.Server).emit("request", req, res); });
      const lanPort = await listen(lanServer, lanIp, 0);
      lanListeners.splice(0, lanListeners.length, { host: lanIp, port: lanPort });
      cleanups.push(async () => { await closeServer(lanServer); });
      const lanRes = await getJson(`http://${lanIp}:${lanPort}/__test/source`);
      expect(lanRes.body).toMatchObject({ source: "lan" });
    }

    cleanups.push(async () => { await app.close(); db.close(); });
  });

  test("remote deny-by-default blocks encoded separators, double-encoding, and backslash paths", async () => {
    const { tsBase, lanBase } = await buildDualListenerApp({ remoteOwnerOnly: true });
    await setupOwner(lanBase);

    const rawRequest = (path: string) => new Promise<{ status: number; body: string }>((resolve, reject) => {
      const url = new URL(tsBase);
      const req = http.request({
        host: url.hostname,
        port: Number(url.port),
        method: "POST",
        path,
        headers: { "content-type": "application/json" },
      }, (res) => {
        let data = "";
        res.setEncoding("utf8");
        res.on("data", (c) => (data += c));
        res.on("end", () => resolve({ status: res.statusCode ?? 0, body: data }));
      });
      req.on("error", reject);
      req.write(JSON.stringify({ code: "123456", name: "x" }));
      req.end();
    });

    const cases = [
      "/api/v1/devices%2Fpair",       // encoded slash (%2F)
      "/api/v1/%2564evices/pair",     // double-encoding
      "/api/v1/devices/pair%00",      // encoded null
      "/api/v1/devices\\pair",        // backslash
      "/api/v1/%64evices/pair",       // encoded letter (decode would change path) - rejected as invalid/suspicious encoding? normalizeRequestPath rejects %2f/%5c/%25 only; %64 decodes fine to 'd' so path becomes /api/v1/devices/pair which is blocked as blocked_path
      "/api/v1/%70airing-codes",      // encoded letter -> /api/v1/pairing-codes blocked
    ];

    for (const path of cases) {
      const res = await rawRequest(path);
      expect(res.status, `path=${path} body=${res.body}`).toBe(403);
      expect(res.body, `path=${path}`).toContain("REMOTE_ACTION_BLOCKED");
    }
  });

  test("auth_enforced=0 + flag on + remote non-loopback: non-public path denied (no loopback exception)", async () => {
    const { tsBase, lanBase, remoteHost } = await buildDualListenerApp({ remoteOwnerOnly: true });
    if (remoteHost === "127.0.0.1") return; // no non-loopback IP available; cannot assert non-loopback remote bind
    await setupOwner(lanBase);
    const res = await getJson(`${tsBase}/api/v1/products`);
    expect(res.status).toBe(403);
    expect(res.body).toMatchObject({ code: "REMOTE_ACTION_BLOCKED" });
  });
});
