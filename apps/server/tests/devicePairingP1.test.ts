import { describe, expect, it } from "vitest";
import { buildApp } from "../src/app.js";
import { OwnerSessions } from "../src/auth/ownerSession.js";
import * as authService from "../src/services/authService.js";
import { DevicesService } from "../src/services/devicesService.js";
import { freshDb } from "../src/testUtils.js";

const LAN = "192.168.1.20";
const PASSWORD = "supersecret1";

async function make(opts: { lanUrl?: string } = {}) {
  let now = 1_700_000_000_000;
  const clock = () => now;
  const db = freshDb();
  const sessions = new OwnerSessions(clock);
  const app = await buildApp({ db, sessions, authClock: clock, lanUrl: opts.lanUrl ?? "http://192.168.1.2:3000" });
  const setup = await app.inject({
    method: "POST",
    url: "/api/v1/setup",
    payload: { password: PASSWORD },
  });
  const { lan_access_key: lanKey } = setup.json() as { lan_access_key: string };
  const unlock = await app.inject({
    method: "POST",
    url: "/api/v1/owner/unlock",
    payload: { password: PASSWORD },
  });
  const { token: ownerToken } = unlock.json() as { token: string };
  return { app, db, lanKey, ownerToken, clock, advance: (ms: number) => { now += ms; } };
}

function noLanLeak(body: unknown, lanKey: string) {
  const text = JSON.stringify(body);
  expect(text).not.toContain(lanKey);
  expect(text).not.toContain("lan_key_hash");
  expect(text).not.toContain("lanKeyHash");
}

describe("P1 device pairing redesign", () => {
  it("server-info is public and only exposes server_id + name", async () => {
    const { app, db, lanKey } = await make();
    const res = await app.inject({ url: "/api/v1/server-info", remoteAddress: LAN });
    expect(res.statusCode).toBe(200);
    const body = res.json() as Record<string, unknown>;
    expect(Object.keys(body).sort()).toEqual(["name", "server_id"]);
    expect(body.server_id).toMatch(/^[0-9a-f-]{36}$/);
    noLanLeak(body, lanKey);
    await app.close(); db.close();
  });

  it("connection-info needs a valid device token and returns URLs", async () => {
    const { app, db, lanKey, ownerToken } = await make();
    const denied = await app.inject({ url: "/api/v1/connection-info", remoteAddress: LAN });
    expect(denied.statusCode).toBe(401);

    const codeRes = await app.inject({
      method: "POST", url: "/api/v1/pairing-codes", remoteAddress: LAN,
      headers: { "x-owner-token": ownerToken },
      payload: { kind: "repair_pc" },
    });
    const { code } = codeRes.json() as { code: string };
    const paired = await app.inject({
      method: "POST", url: "/api/v1/devices/pair", remoteAddress: LAN,
      payload: { code, name: "الصيانة" },
    });
    expect(paired.statusCode).toBe(201);
    const { token } = paired.json() as { token: string };

    const ok = await app.inject({
      url: "/api/v1/connection-info", remoteAddress: LAN,
      headers: { "x-device-token": token },
    });
    expect(ok.statusCode).toBe(200);
    expect(ok.json()).toMatchObject({
      server_id: expect.any(String),
      name: expect.any(String),
      lan_url: "http://192.168.1.2:3000",
      remote_url: "",
    });
    noLanLeak(ok.json(), lanKey);
    await app.close(); db.close();
  });

  it("pairing code is single-use, expires after 5 minutes, and includes pair_url", async () => {
    const { app, db, lanKey, ownerToken, advance } = await make();
    const created = await app.inject({
      method: "POST", url: "/api/v1/pairing-codes", remoteAddress: LAN,
      headers: { "x-owner-token": ownerToken },
      payload: { kind: "repair_pc" },
    });
    expect(created.statusCode).toBe(201);
    const body = created.json() as Record<string, unknown>;
    expect(body).toMatchObject({
      code: expect.stringMatching(/^\d{6}$/),
      expires_in: 300,
      kind: "repair_pc",
      server_id: expect.any(String),
      lan_url: "http://192.168.1.2:3000",
      remote_url: "",
      server_time: new Date(1_700_000_000_000).toISOString(),
    });
    expect(String(body.pair_url)).toContain("cashier://pair?v=1&");
    expect(String(body.pair_url)).toContain(`code=${body.code}`);
    expect(String(body.pair_url)).toContain("id=");
    expect(String(body.pair_url)).not.toContain("remote="); // empty omitted
    noLanLeak(body, lanKey);

    const used = await app.inject({
      method: "POST", url: "/api/v1/devices/pair", remoteAddress: LAN,
      payload: { code: body.code, name: "جهاز 1" },
    });
    expect(used.statusCode).toBe(201);
    noLanLeak(used.json(), lanKey);
    const again = await app.inject({
      method: "POST", url: "/api/v1/devices/pair", remoteAddress: LAN,
      payload: { code: body.code, name: "جهاز 2" },
    });
    expect(again.statusCode).toBe(400);
    expect(again.json()).toMatchObject({ code: "BAD_PAIRING_CODE" });

    const fresh = await app.inject({
      method: "POST", url: "/api/v1/pairing-codes", remoteAddress: LAN,
      headers: { "x-owner-token": ownerToken },
      payload: { kind: "repair_pc" },
    });
    const { code: expiring } = fresh.json() as { code: string };
    advance(5 * 60 * 1000 + 1);
    const expired = await app.inject({
      method: "POST", url: "/api/v1/devices/pair", remoteAddress: LAN,
      payload: { code: expiring, name: "متأخر" },
    });
    expect(expired.statusCode).toBe(400);
    expect(expired.json()).toMatchObject({ code: "PAIRING_CODE_EXPIRED" });
    await app.close(); db.close();
  });

  it("wrong code counts toward client lockout and global budget invalidates active codes", async () => {
    const { app, db, ownerToken } = await make();
    const lockIp = "192.168.1.55";
    for (let i = 0; i < 4; i++) {
      const res = await app.inject({
        method: "POST", url: "/api/v1/devices/pair", remoteAddress: lockIp,
        payload: { code: "000000", name: "x" },
      });
      expect(res.statusCode).toBe(400);
    }
    const locked = await app.inject({
      method: "POST", url: "/api/v1/devices/pair", remoteAddress: lockIp,
      payload: { code: "000000", name: "x" },
    });
    expect(locked.statusCode).toBe(429);
    expect(locked.json()).toMatchObject({ code: "LOCKED" });

    // global budget: create a code, then burn 20 failures from other IPs
    const codeRes = await app.inject({
      method: "POST", url: "/api/v1/pairing-codes", remoteAddress: LAN,
      headers: { "x-owner-token": ownerToken },
      payload: { kind: "repair_pc" },
    });
    const { code } = codeRes.json() as { code: string };
    for (let i = 0; i < 20; i++) {
      await app.inject({
        method: "POST", url: "/api/v1/devices/pair", remoteAddress: `10.0.0.${i + 1}`,
        payload: { code: "999999", name: "x" },
      });
    }
    const burned = await app.inject({
      method: "POST", url: "/api/v1/devices/pair", remoteAddress: "10.0.0.200",
      payload: { code, name: "بعد الحرق" },
    });
    expect(burned.statusCode).toBe(400);
    expect(burned.json()).toMatchObject({ code: "BAD_PAIRING_CODE" });
    const audit = db.prepare("SELECT action, after_json FROM audit_log WHERE action='pairing_codes.global_invalidated' ORDER BY id DESC LIMIT 1").get() as { action: string; after_json: string } | undefined;
    expect(audit?.action).toBe("pairing_codes.global_invalidated");
    expect(JSON.parse(audit!.after_json).invalidated).toBeGreaterThanOrEqual(1);
    await app.close(); db.close();
  });

  it("tunnel pairing refused; LAN pair needs no x-access-key", async () => {
    const { app, db, lanKey, ownerToken } = await make();
    db.prepare("UPDATE settings SET value='1' WHERE key='auth_enforced'").run();
    const codeRes = await app.inject({
      method: "POST", url: "/api/v1/pairing-codes", remoteAddress: LAN,
      headers: { "x-owner-token": ownerToken },
      payload: { kind: "repair_pc" },
    });
    const { code } = codeRes.json() as { code: string };
    const tunnel = await app.inject({
      method: "POST", url: "/api/v1/devices/pair", remoteAddress: LAN,
      headers: { "x-forwarded-for": "203.0.113.8" },
      payload: { code, name: "بعيد" },
    });
    expect(tunnel.statusCode).toBe(403);
    expect(tunnel.json()).toMatchObject({ code: "LOCAL_ONLY" });

    const lan = await app.inject({
      method: "POST", url: "/api/v1/devices/pair", remoteAddress: LAN,
      payload: { code, name: "محلي" },
    });
    expect(lan.statusCode).toBe(201);
    noLanLeak(lan.json(), lanKey);
    await app.close(); db.close();
  });

  it("device token works without x-access-key on LAN; no credential+no key -> BAD_ACCESS_KEY", async () => {
    const { app, db, lanKey, ownerToken } = await make();
    const codeRes = await app.inject({
      method: "POST", url: "/api/v1/pairing-codes", remoteAddress: LAN,
      headers: { "x-owner-token": ownerToken },
      payload: { kind: "repair_pc" },
    });
    const { code } = codeRes.json() as { code: string };
    const paired = await app.inject({
      method: "POST", url: "/api/v1/devices/pair", remoteAddress: LAN,
      payload: { code, name: "صيانة" },
    });
    const { token, device_id: deviceId } = paired.json() as { token: string; device_id: number };

    const ok = await app.inject({
      url: "/api/v1/settings", remoteAddress: LAN,
      headers: { "x-device-token": token },
    });
    expect(ok.statusCode).toBe(200);

    const noCred = await app.inject({ url: "/api/v1/settings", remoteAddress: LAN });
    expect(noCred.statusCode).toBe(401);
    expect(noCred.json()).toMatchObject({ code: "BAD_ACCESS_KEY" });

    const keyOnly = await app.inject({
      url: "/api/v1/settings", remoteAddress: LAN,
      headers: { "x-access-key": lanKey },
    });
    expect(keyOnly.statusCode).toBe(403);
    expect(keyOnly.json()).toMatchObject({ code: "LAN_KEY_SCOPE" });

    const revoke = await app.inject({
      method: "POST", url: `/api/v1/devices/${deviceId}/revoke`, remoteAddress: LAN,
      headers: { "x-owner-token": ownerToken },
    });
    expect(revoke.statusCode).toBe(200);
    const revoked = await app.inject({
      url: "/api/v1/settings", remoteAddress: LAN,
      headers: { "x-device-token": token },
    });
    expect(revoked.statusCode).toBe(401);
    expect(revoked.json()).toMatchObject({ code: "BAD_ACCESS_KEY" });
    await app.close(); db.close();
  });

  it("rejects a valid device token used with a session from a different device", async () => {
    const { app, db, ownerToken } = await make();
    db.prepare("UPDATE settings SET value='1' WHERE key='auth_enforced'").run();

    const pairDevice = async (name: string) => {
      const created = await app.inject({
        method: "POST", url: "/api/v1/pairing-codes", remoteAddress: LAN,
        headers: { "x-owner-token": ownerToken },
        payload: { kind: "repair_pc" },
      });
      const { code } = created.json() as { code: string };
      const paired = await app.inject({
        method: "POST", url: "/api/v1/devices/pair", remoteAddress: LAN,
        payload: { code, name },
      });
      return paired.json() as { token: string; device_id: number };
    };
    const first = await pairDevice("جهاز أول");
    const second = await pairDevice("جهاز ثانٍ");

    const login = await app.inject({
      method: "POST", url: "/api/v1/auth/owner-login", remoteAddress: LAN,
      headers: { "x-device-token": second.token },
      payload: { password: PASSWORD },
    });
    expect(login.statusCode).toBe(200);
    const { session_token: otherDeviceSession } = login.json() as { session_token: string };

    const mismatch = await app.inject({
      url: "/api/v1/settings", remoteAddress: LAN,
      headers: {
        "x-device-token": first.token,
        "x-session-token": otherDeviceSession,
      },
    });
    expect(mismatch.statusCode).toBe(401);
    expect(mismatch.json()).toMatchObject({ code: "SESSION_INVALID" });

    const sameDevice = await app.inject({
      url: "/api/v1/settings", remoteAddress: LAN,
      headers: {
        "x-device-token": second.token,
        "x-session-token": otherDeviceSession,
      },
    });
    expect(sameDevice.statusCode).toBe(200);
    await app.close(); db.close();
  });

  it("refuses pairing before setup without incrementing counters or writing audit", async () => {
    const db = freshDb();
    const app = await buildApp({ db, authClock: () => 1_700_000_000_000 });
    const pre = await app.inject({
      method: "POST", url: "/api/v1/devices/pair", remoteAddress: LAN,
      payload: { code: "123456", name: "قبل الإعداد" },
    });
    expect(pre.statusCode).toBe(409);
    expect(pre.json()).toMatchObject({ code: "NOT_SETUP" });

    const pairAudits = () => (
      db.prepare("SELECT COUNT(*) AS n FROM audit_log WHERE action LIKE 'device.pair%'").get() as { n: number }
    ).n;
    expect(pairAudits()).toBe(0);

    const info = await app.inject({ url: "/api/v1/server-info", remoteAddress: LAN });
    expect(info.statusCode).toBe(200);

    const setup = await app.inject({
      method: "POST", url: "/api/v1/setup", payload: { password: PASSWORD },
    });
    expect(setup.statusCode).toBe(201);

    const wrong = () => app.inject({
      method: "POST", url: "/api/v1/devices/pair", remoteAddress: LAN,
      payload: { code: "000000", name: "خطأ" },
    });
    for (let i = 0; i < 3; i++) expect((await wrong()).statusCode).toBe(400);
    // The fourth post-setup failure locks; if the pre-setup attempt had counted,
    // this would already be 429 instead of the triggering 400.
    expect((await wrong()).statusCode).toBe(400);
    expect((await wrong()).statusCode).toBe(429);
    expect(pairAudits()).toBeGreaterThan(0);
    await app.close(); db.close();
  });

  it("prunes expired client failures and audits a lock once", async () => {
    const db = freshDb();
    let now = 1_700_000_000_000;
    const devices = new DevicesService(db, () => now);
    const { lanKey } = await authService.setupOwner(db, PASSWORD);
    const client = "192.168.1.60";
    const fail = () => {
      try {
        devices.pair({ code: "000000", name: "خطأ", lanKey }, true, {}, client);
        return "OK";
      } catch (error) {
        return (error as { code: string }).code;
      }
    };
    const audits = (action: string) => (
      db.prepare("SELECT COUNT(*) AS n FROM audit_log WHERE action = ?").get(action) as { n: number }
    ).n;

    for (let i = 0; i < 4; i++) expect(fail()).toBe("BAD_PAIRING_CODE");
    expect(audits("device.pair_locked")).toBe(1);
    const failuresBeforeLock = audits("device.pair_failed");
    for (let i = 0; i < 5; i++) expect(fail()).toBe("LOCKED");
    expect(audits("device.pair_failed")).toBe(failuresBeforeLock);
    expect(audits("device.pair_locked")).toBe(1);

    const state = devices as unknown as { pairFails: Map<string, unknown> };
    expect(state.pairFails.size).toBe(1);
    now += 10 * 60 * 1000 + 1;
    expect(devices.lockedForClient("192.168.1.61")).toBe(0);
    expect(state.pairFails.size).toBe(0);
    db.close();
  });

  it("legacy LAN-key pairing still works and does not leak secrets", async () => {
    const { app, db, lanKey, ownerToken } = await make();
    const codeRes = await app.inject({
      method: "POST", url: "/api/v1/pairing-codes", remoteAddress: LAN,
      headers: { "x-owner-token": ownerToken },
      payload: { kind: "repair_pc" },
    });
    const { code } = codeRes.json() as { code: string };
    const paired = await app.inject({
      method: "POST", url: "/api/v1/devices/pair", remoteAddress: LAN,
      headers: { "x-access-key": lanKey },
      payload: { code, name: "قديم", lan_key: lanKey },
    });
    expect(paired.statusCode).toBe(201);
    expect(paired.json()).toMatchObject({
      device_id: expect.any(Number),
      token: expect.any(String),
      server: { server_id: expect.any(String), name: expect.any(String) },
    });
    noLanLeak(paired.json(), lanKey);
    await app.close(); db.close();
  });

  it("remote-url settings are owner-only, validate https, and appear in pair payloads", async () => {
    const { app, db, ownerToken } = await make();
    const bad = await app.inject({
      method: "PUT", url: "/api/v1/settings/remote-url", remoteAddress: LAN,
      headers: { "x-owner-token": ownerToken },
      payload: { remote_url: "http://insecure.example.com" },
    });
    expect(bad.statusCode).toBe(400);

    const ok = await app.inject({
      method: "PUT", url: "/api/v1/settings/remote-url", remoteAddress: LAN,
      headers: { "x-owner-token": ownerToken },
      payload: { remote_url: "https://example.com/tunnel/" },
    });
    expect(ok.statusCode).toBe(200);
    expect(ok.json()).toEqual({ remote_url: "https://example.com/tunnel" });

    const codeRes = await app.inject({
      method: "POST", url: "/api/v1/pairing-codes", remoteAddress: LAN,
      headers: { "x-owner-token": ownerToken },
      payload: { kind: "repair_pc" },
    });
    const body = codeRes.json() as { remote_url: string; pair_url: string };
    expect(body.remote_url).toBe("https://example.com/tunnel");
    expect(body.pair_url).toContain("remote=https%3A%2F%2Fexample.com%2Ftunnel");
    await app.close(); db.close();
  });
});
