import http from "node:http";
import { afterEach, describe, expect, test, vi } from "vitest";
import { buildApp } from "../app.js";
import { requestSource } from "./requestContext.js";
import { freshDb } from "../testUtils.js";
import { TAILSCALE_ALLOWED_PUBLIC_PATHS } from "./tunnel.js";

const LOCAL_TOKEN = "c".repeat(64);
const OWNER_PASSWORD = "owner-pass-123";
const STAFF_PIN = "1234";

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

  async function buildDualListenerApp(options: { remoteOwnerOnly: boolean }) {
    process.env.CASHIER_REMOTE_OWNER_ONLY = options.remoteOwnerOnly ? "1" : "0";

    // pre-allocate tailscale port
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
    app.get("/__test/source", async (req) => ({
      source: requestSource(req),
      localAddress: req.socket.localAddress,
      localPort: req.socket.localPort,
      ip: req.ip,
    }));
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
    const tsBase = `http://127.0.0.1:${tsPort}`;
    return { app, db, lanBase, tsBase, lanPort: lanAddr.port, tsPort };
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

  test("PUBLIC_PATHS decision on tailscale (documented): /health, /setup/status, /server-info allowed; /setup and /server-proof blocked", async () => {
    const { tsBase, lanBase } = await buildDualListenerApp({ remoteOwnerOnly: true });
    await setupOwner(lanBase);

    // Allowed
    const health = await getJson(`${tsBase}/api/v1/health`);
    expect(health.status).toBe(200);
    const setupStatus = await getJson(`${tsBase}/api/v1/setup/status`);
    expect(setupStatus.status).toBe(200);
    const serverInfo = await getJson(`${tsBase}/api/v1/server-info`);
    expect(serverInfo.status).toBe(200);

    // Blocked on tailscale (sensitive/bootstrap, LAN-only)
    const setup = await postJson(`${tsBase}/api/v1/setup`, { password: OWNER_PASSWORD, shop_name: "x" });
    expect(setup.status).toBe(403);
    expect(setup.body).toMatchObject({ code: "REMOTE_ACTION_BLOCKED" });

    const proof = await postJson(`${tsBase}/api/v1/server-proof`, { nonce: "0".repeat(32), hint: "0".repeat(64) });
    expect(proof.status).toBe(403);
    expect(proof.body).toMatchObject({ code: "REMOTE_ACTION_BLOCKED" });

    // Sanity: the same endpoints still work on LAN.
    const lanHealth = await getJson(`${lanBase}/api/v1/health`);
    expect(lanHealth.status).toBe(200);
    const lanProof = await postJson(`${lanBase}/api/v1/server-proof`, { nonce: "0".repeat(32), hint: "0".repeat(64) });
    // reaches handler on LAN (not blocked by tailscale policy); unknown proof => DEVICE_NOT_FOUND
    expect(lanProof.status).toBe(404);
    expect(lanProof.body).toMatchObject({ code: "DEVICE_NOT_FOUND" });

    // Keep the constant in sync with the documented decision.
    expect([...TAILSCALE_ALLOWED_PUBLIC_PATHS].sort()).toEqual([
      "/api/v1/health",
      "/api/v1/server-info",
      "/api/v1/setup/status",
    ]);
  });

  test("listener metadata is real: socket.localAddress/localPort differ by listener and are exposed correctly", async () => {
    const { lanBase, tsBase, lanPort, tsPort } = await buildDualListenerApp({ remoteOwnerOnly: true });

    const lan = await getJson(`${lanBase}/__test/source`);
    expect(lan.status).toBe(200);
    expect(lan.body).toMatchObject({ source: "lan", localAddress: "127.0.0.1", localPort: lanPort });

    const ts = await getJson(`${tsBase}/__test/source`);
    expect(ts.status).toBe(200);
    expect(ts.body).toMatchObject({ source: "tailscale", localAddress: "127.0.0.1", localPort: tsPort });
    expect((ts.body as { ip: string }).ip).toEqual(expect.any(String));
  });

  test("staff login is rejected on tailscale but works on LAN; same account, same server", async () => {
    const { lanBase, tsBase } = await buildDualListenerApp({ remoteOwnerOnly: true });
    await setupOwner(lanBase);
    const owner = await loginOwnerLan(lanBase);
    await createStaff(lanBase, owner.owner_token);

    // Staff PIN on tailscale => rejected (password-only policy on remote)
    const tsStaff = await postJson(`${tsBase}/api/v1/auth/login`, { secret: STAFF_PIN }, { "x-cashier-local-token": LOCAL_TOKEN });
    expect(tsStaff.status).toBe(400);
    expect(tsStaff.body).toMatchObject({ code: "REMOTE_PASSWORD_ONLY" });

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
    void db;

    // Owner PIN on tailscale => rejected.
    const tsPin = await postJson(`${tsBase}/api/v1/auth/login`, { secret: "654321" }, { "x-cashier-local-token": LOCAL_TOKEN });
    expect(tsPin.status).toBe(400);
    expect(tsPin.body).toMatchObject({ code: "REMOTE_PASSWORD_ONLY" });

    // Owner password on tailscale => accepted.
    const tsPass = await postJson(`${tsBase}/api/v1/auth/login`, { secret: OWNER_PASSWORD }, { "x-cashier-local-token": LOCAL_TOKEN });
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
    await createStaff(lanBase, owner.owner_token);

    const lanStaffLogin = await postJson(`${lanBase}/api/v1/auth/login`, { secret: STAFF_PIN }, { "x-cashier-local-token": LOCAL_TOKEN });
    expect(lanStaffLogin.status).toBe(200);
    const staffSession = (lanStaffLogin.body as { session_token: string }).session_token;

    // Same staff session on LAN works.
    const lanMe = await getJson(`${lanBase}/api/v1/auth/me`, { "x-session-token": staffSession, "x-cashier-local-token": LOCAL_TOKEN });
    expect(lanMe.status).toBe(200);
    expect(lanMe.body).toMatchObject({ user: { role: "cashier" }, is_owner: false });

    // Same staff session on tailscale is rejected.
    const tsMe = await getJson(`${tsBase}/api/v1/auth/me`, { "x-session-token": staffSession, "x-cashier-local-token": LOCAL_TOKEN });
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
    await createStaff(lanBase, owner.owner_token);

    const secretValues = [OWNER_PASSWORD, STAFF_PIN, "654321", LOCAL_TOKEN];

    // Failed remote login (wrong password)
    await postJson(`${tsBase}/api/v1/auth/login`, { secret: "wrong-pass-999" }, { "x-cashier-local-token": LOCAL_TOKEN });
    // Blocked remote PIN login
    await postJson(`${tsBase}/api/v1/auth/login`, { secret: STAFF_PIN }, { "x-cashier-local-token": LOCAL_TOKEN });
    // Successful remote owner password login
    await postJson(`${tsBase}/api/v1/auth/login`, { secret: OWNER_PASSWORD }, { "x-cashier-local-token": LOCAL_TOKEN });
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
});
