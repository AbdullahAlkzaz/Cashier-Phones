import http from "node:http";
import { afterEach, describe, expect, test, vi } from "vitest";

vi.setConfig({ testTimeout: 30000 });
import { buildApp } from "../app.js";
import { freshDb } from "../testUtils.js";
import { REMOTE_ALLOWED_PUBLIC_PATHS } from "./tunnel.js";

const LOCAL_TOKEN = "e".repeat(64);
const OWNER_PASSWORD = "owner-pass-123";
const STAFF_PIN = "1234";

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
  return { status: res.status, body: text ? (JSON.parse(text) as unknown) : undefined, text };
}
async function getJson(url: string, headers?: Record<string, string>) {
  const res = await fetch(url, { headers });
  const text = await res.text();
  return { status: res.status, body: text ? (JSON.parse(text) as unknown) : undefined, text };
}

describe("remote login lockout/message hardening (phase 2.5)", () => {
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

  async function buildDual(remoteOwnerOnly: boolean) {
    process.env.CASHIER_REMOTE_OWNER_ONLY = remoteOwnerOnly ? "1" : "0";
    const remoteHost = nonLoopbackIpv4() ?? "127.0.0.1";

    const db = freshDb();
    const lanListeners: Array<{ host: string; port: number }> = [];
    const tailscaleListeners: Array<{ host: string; port: number }> = [];
    const app = await buildApp({ db, localSetupToken: LOCAL_TOKEN, dataDir: ":memory:", lanListeners, tailscaleListeners });
    await app.listen({ host: "127.0.0.1", port: 0 });
    const lanAddr = app.server.address();
    if (!lanAddr || typeof lanAddr !== "object") throw new Error("no lan addr");
    lanListeners.splice(0, lanListeners.length, { host: "127.0.0.1", port: lanAddr.port });

    const remoteServer = http.createServer((req, res) => { (app.server as http.Server).emit("request", req, res); });
    const remotePort = await listen(remoteServer, remoteHost, 0);
    tailscaleListeners.splice(0, tailscaleListeners.length, { host: remoteHost, port: remotePort });
    cleanups.push(async () => { await closeServer(remoteServer); await app.close(); db.close(); });

    return {
      db,
      lanBase: `http://127.0.0.1:${lanAddr.port}`,
      remoteBase: `http://${remoteHost}:${remotePort}`,
      remoteHost,
    };
  }

  async function setupOwner(base: string) {
    const res = await postJson(`${base}/api/v1/setup`, { password: OWNER_PASSWORD, shop_name: "متجر" });
    expect(res.status).toBe(201);
  }
  async function loginOwnerLan(lanBase: string) {
    const res = await postJson(`${lanBase}/api/v1/auth/login`, { secret: OWNER_PASSWORD }, { "x-cashier-local-token": LOCAL_TOKEN });
    expect(res.status).toBe(200);
    return res.body as { session_token: string; owner_token: string };
  }
  async function createStaff(lanBase: string, ownerToken: string) {
    const create = await postJson(`${lanBase}/api/v1/users`, { name: "كاشير اختبار", role: "cashier", pin: STAFF_PIN }, { "x-cashier-local-token": LOCAL_TOKEN, "x-owner-token": ownerToken });
    expect(create.status).toBe(201);
    return create.body as { id: number; name: string };
  }
  async function pairDevice(lanBase: string, ownerToken: string, name: string) {
    const codeRes = await postJson(`${lanBase}/api/v1/pairing-codes`, { kind: "mobile" }, { "x-cashier-local-token": LOCAL_TOKEN, "x-owner-token": ownerToken });
    expect(codeRes.status).toBe(201);
    const pair = await postJson(`${lanBase}/api/v1/devices/pair`, { code: (codeRes.body as any).code, name });
    expect(pair.status).toBe(201);
    return pair.body as { token: string };
  }

  test("staff fails 10 times on remote from device A; owner on different device B still logs in (device-key isolation)", async () => {
    const { lanBase, remoteBase } = await buildDual(true);
    await setupOwner(lanBase);
    const owner = await loginOwnerLan(lanBase);
    const staff = await createStaff(lanBase, owner.owner_token);
    await fetch(`${lanBase}/api/v1/users/${staff.id}/permissions`, { method:"PUT", headers:{ "content-type":"application/json", "x-cashier-local-token": LOCAL_TOKEN, "x-owner-token": owner.owner_token }, body: JSON.stringify({ permissions:["page.home"] }) });
    const enforce = await fetch(`${lanBase}/api/v1/settings/auth-enforced`, { method:"PUT", headers:{ "content-type":"application/json", "x-cashier-local-token": LOCAL_TOKEN, "x-owner-token": owner.owner_token }, body: JSON.stringify({ enabled:true }) });
    expect(enforce.status).toBe(200);

    const deviceA = await pairDevice(lanBase, owner.owner_token, "جوال أ");
    const deviceB = await pairDevice(lanBase, owner.owner_token, "جوال ب");

    // 10 failed staff-login attempts on remote from device A.
    // Decision (documented): credential failure types return unified BAD_LOGIN "بيانات الدخول غير صحيحة".
    // After device-key limit (5/5min) is reached, LOCKED (429) is returned for that device key.
    // LOCKED is kept (not unified into BAD_LOGIN) because it is a lock state, not a credential failure type,
    // and it does not reveal credential correctness while still telling client to wait.
    for (let i = 0; i < 10; i++) {
      const res = await postJson(`${remoteBase}/api/v1/auth/login`, { secret: STAFF_PIN }, { "x-device-token": deviceA.token });
      expect([401, 429]).toContain(res.status);
      if (res.status === 401) {
        expect(res.body).toMatchObject({ code: "BAD_LOGIN", message_ar: "بيانات الدخول غير صحيحة" });
      } else {
        expect(res.body).toMatchObject({ code: "LOCKED" });
      }
    }

    // Owner on a different paired device B can still login successfully.
    const ownerOnB = await postJson(`${remoteBase}/api/v1/auth/login`, { secret: OWNER_PASSWORD }, { "x-device-token": deviceB.token });
    expect(ownerOnB.status).toBe(200);
    expect(ownerOnB.body).toMatchObject({ user: { role: "owner" } });
  });

  test("remote login failure message is identical for staff PIN, owner PIN, and wrong password", async () => {
    const { lanBase, remoteBase } = await buildDual(true);
    await setupOwner(lanBase);
    const owner = await loginOwnerLan(lanBase);
    const staff = await createStaff(lanBase, owner.owner_token);
    await fetch(`${lanBase}/api/v1/users/${staff.id}/permissions`, { method:"PUT", headers:{ "content-type":"application/json", "x-cashier-local-token": LOCAL_TOKEN, "x-owner-token": owner.owner_token }, body: JSON.stringify({ permissions:["page.home"] }) });
    // set owner PIN
    await postJson(`${lanBase}/api/v1/auth/owner-pin`, { pin: "654321", current_password: OWNER_PASSWORD }, { "x-cashier-local-token": LOCAL_TOKEN, "x-owner-token": owner.owner_token, "x-session-token": owner.session_token });
    const enforce = await fetch(`${lanBase}/api/v1/settings/auth-enforced`, { method:"PUT", headers:{ "content-type":"application/json", "x-cashier-local-token": LOCAL_TOKEN, "x-owner-token": owner.owner_token }, body: JSON.stringify({ enabled:true }) });
    expect(enforce.status).toBe(200);

    const deviceA = await pairDevice(lanBase, owner.owner_token, "جوال أ");
    const deviceB = await pairDevice(lanBase, owner.owner_token, "جوال ب");
    const deviceC = await pairDevice(lanBase, owner.owner_token, "جوال ج");

    const staffFail = await postJson(`${remoteBase}/api/v1/auth/login`, { secret: STAFF_PIN }, { "x-device-token": deviceA.token });
    const ownerPinFail = await postJson(`${remoteBase}/api/v1/auth/login`, { secret: "654321" }, { "x-device-token": deviceB.token });
    const wrongPassFail = await postJson(`${remoteBase}/api/v1/auth/login`, { secret: "wrong-pass-999" }, { "x-device-token": deviceC.token });

    for (const res of [staffFail, ownerPinFail, wrongPassFail]) {
      expect(res.status).toBe(401);
      expect(res.body).toEqual({ code: "BAD_LOGIN", message_ar: "بيانات الدخول غير صحيحة" });
    }

    // Exact same body (no role/mode hint)
    expect(staffFail.body).toEqual(ownerPinFail.body);
    expect(ownerPinFail.body).toEqual(wrongPassFail.body);
  });

  test("/server-info is blocked on remote but /health and /setup/status and /server-proof remain per decision; LAN unchanged", async () => {
    const { lanBase, remoteBase } = await buildDual(true);
    await setupOwner(lanBase);

    const serverInfo = await getJson(`${remoteBase}/api/v1/server-info`);
    expect(serverInfo.status).toBe(403);
    expect(serverInfo.body).toMatchObject({ code: "REMOTE_ACTION_BLOCKED" });

    expect((await getJson(`${remoteBase}/api/v1/health`)).status).toBe(200);
    expect((await getJson(`${remoteBase}/api/v1/setup/status`)).status).toBe(200);
    const proof = await postJson(`${remoteBase}/api/v1/server-proof`, { nonce: "0".repeat(32), hint: "0".repeat(64) });
    expect(proof.status).toBe(404); // reaches handler (allowed path) => normal not-found shape

    // LAN unchanged
    expect((await getJson(`${lanBase}/api/v1/server-info`)).status).toBe(200);
    expect((await getJson(`${lanBase}/api/v1/health`)).status).toBe(200);

    expect([...REMOTE_ALLOWED_PUBLIC_PATHS].sort()).toEqual(["/api/v1/health", "/api/v1/server-proof", "/api/v1/setup/status"]);
  });

  test("flag off: remote listener behaves as before (staff login allowed, server-info allowed)", async () => {
    const { lanBase, remoteBase } = await buildDual(false);
    await setupOwner(lanBase);
    const owner = await loginOwnerLan(lanBase);
    const staff = await createStaff(lanBase, owner.owner_token);
    await fetch(`${lanBase}/api/v1/users/${staff.id}/permissions`, { method:"PUT", headers:{ "content-type":"application/json", "x-cashier-local-token": LOCAL_TOKEN, "x-owner-token": owner.owner_token }, body: JSON.stringify({ permissions:["page.home"] }) });

    const tsStaff = await postJson(`${remoteBase}/api/v1/auth/login`, { secret: STAFF_PIN }, { "x-cashier-local-token": LOCAL_TOKEN });
    expect(tsStaff.status).toBe(200);
    expect(tsStaff.body).toMatchObject({ user: { role: "cashier" } });

    // server-info still reachable when flag is off (no remote-owner-only blocking)
    expect((await getJson(`${remoteBase}/api/v1/server-info`)).status).toBe(200);
  });

  test("no secrets in logs/audit for unified remote failures", async () => {
    const logSpy = vi.spyOn(console, "log").mockImplementation(() => {});
    const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});
    const errSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    const infoSpy = vi.spyOn(console, "info").mockImplementation(() => {});

    const { lanBase, remoteBase, db } = await buildDual(true);
    await setupOwner(lanBase);
    const owner = await loginOwnerLan(lanBase);
    const staff = await createStaff(lanBase, owner.owner_token);
    await fetch(`${lanBase}/api/v1/users/${staff.id}/permissions`, { method:"PUT", headers:{ "content-type":"application/json", "x-cashier-local-token": LOCAL_TOKEN, "x-owner-token": owner.owner_token }, body: JSON.stringify({ permissions:["page.home"] }) });
    const enforce = await fetch(`${lanBase}/api/v1/settings/auth-enforced`, { method:"PUT", headers:{ "content-type":"application/json", "x-cashier-local-token": LOCAL_TOKEN, "x-owner-token": owner.owner_token }, body: JSON.stringify({ enabled:true }) });
    expect(enforce.status).toBe(200);

    const deviceA = await pairDevice(lanBase, owner.owner_token, "جوال أ");
    await postJson(`${remoteBase}/api/v1/auth/login`, { secret: STAFF_PIN }, { "x-device-token": deviceA.token });
    await postJson(`${remoteBase}/api/v1/auth/login`, { secret: "654321" }, { "x-device-token": deviceA.token });
    await postJson(`${remoteBase}/api/v1/auth/login`, { secret: "wrong-pass-999" }, { "x-device-token": deviceA.token });

    const rows = db.prepare("SELECT action, before_json, after_json, device_name FROM audit_log ORDER BY id").all() as Array<Record<string, unknown>>;
    const auditText = JSON.stringify(rows);
    for (const secret of [OWNER_PASSWORD, STAFF_PIN, "654321", "wrong-pass-999", LOCAL_TOKEN]) {
      expect(auditText).not.toContain(secret);
    }
    expect(auditText).not.toMatch(/"password"\s*:/i);
    expect(auditText).not.toMatch(/"pin"\s*:/i);
    expect(auditText).not.toMatch(/"secret"\s*:/i);
    expect(auditText).not.toMatch(/"token"\s*:/i);

    const loggerText = [...logSpy.mock.calls, ...warnSpy.mock.calls, ...errSpy.mock.calls, ...infoSpy.mock.calls]
      .flat().map((v) => (typeof v === "string" ? v : JSON.stringify(v))).join("\n");
    for (const secret of [OWNER_PASSWORD, STAFF_PIN, "654321", "wrong-pass-999", LOCAL_TOKEN]) {
      expect(loggerText).not.toContain(secret);
    }
  });
});
