import { describe, expect, it } from "vitest";
import { buildApp } from "../src/app.js";
import { OwnerSessions } from "../src/auth/ownerSession.js";
import { freshDb } from "../src/testUtils.js";

const PASSWORD = "supersecret1";
const LOCAL = { "x-cashier-local-token": "local-token" };
const TUNNEL = {
  "cf-connecting-ip": "198.51.100.10",
  "cf-ray": "test-ray",
  "x-forwarded-for": "198.51.100.10",
  forwarded: "for=198.51.100.10",
};
const LOOPBACK = "127.0.0.1";
const LAN = "192.168.1.55";

let now = 1_000_000_000_000;
const clock = () => now;

async function setupApp() {
  const db = freshDb();
  const sessions = new OwnerSessions(clock);
  const app = await buildApp({
    db,
    sessions,
    authClock: clock,
    localSetupToken: "local-token",
  });
  const setup = await app.inject({
    method: "POST",
    url: "/api/v1/setup",
    headers: LOCAL,
    payload: { password: PASSWORD },
  });
  expect(setup.statusCode).toBe(201);
  const { lan_access_key: lanKey } = setup.json() as { lan_access_key: string };
  const unlock = await app.inject({
    method: "POST",
    url: "/api/v1/owner/unlock",
    headers: LOCAL,
    payload: { password: PASSWORD },
  });
  expect(unlock.statusCode).toBe(200);
  const { token: ownerToken } = unlock.json() as { token: string };
  return { app, db, sessions, lanKey, ownerToken };
}

function wrongUnlock(
  app: Awaited<ReturnType<typeof setupApp>>["app"],
  cfIp: string,
  remoteAddress = LOOPBACK,
) {
  return app.inject({
    method: "POST",
    url: "/api/v1/owner/unlock",
    remoteAddress,
    headers: { ...LOCAL, "cf-connecting-ip": cfIp },
    payload: { password: "wrong-password" },
  });
}

describe("remote access hardening", () => {
  it("does not treat loopback as trusted when tunnel headers are present", async () => {
    const { app, db, ownerToken } = await setupApp();
    db.prepare("UPDATE settings SET value='1' WHERE key='auth_enforced'").run();

    // A tunnel request from loopback is not trusted just because of the socket:
    // without a device credential or the shared key it is still refused.
    for (const [name, value] of Object.entries(TUNNEL)) {
      const settings = await app.inject({
        url: "/api/v1/settings",
        remoteAddress: LOOPBACK,
        headers: { [name]: value },
      });
      expect(settings.statusCode, name).toBe(401);
      expect(settings.json(), name).toMatchObject({ code: "BAD_ACCESS_KEY" });
    }
    const trusted = await app.inject({
      url: "/api/v1/settings",
      remoteAddress: LOOPBACK,
      headers: { "x-owner-token": ownerToken },
    });
    expect(trusted.statusCode).toBe(200);

    await app.close();
    db.close();
  });

  it("refuses tunnel traffic while auth is not enforced", async () => {
    const { app, db, lanKey, ownerToken } = await setupApp();

    const tunnelSettings = await app.inject({
      url: "/api/v1/settings",
      remoteAddress: LOOPBACK,
      headers: { ...TUNNEL, "x-access-key": lanKey },
    });
    expect(tunnelSettings.statusCode).toBe(403);
    expect(tunnelSettings.json()).toMatchObject({
      code: "REMOTE_NEEDS_AUTH",
      message_ar: "الوصول من خارج المحل يتطلب تفعيل نظام الدخول",
    });

    const health = await app.inject({
      url: "/api/v1/health",
      remoteAddress: LOOPBACK,
      headers: TUNNEL,
    });
    expect(health.statusCode).toBe(200);
    const setupStatus = await app.inject({
      url: "/api/v1/setup/status",
      remoteAddress: LOOPBACK,
      headers: TUNNEL,
    });
    expect(setupStatus.statusCode).toBe(200);

    const lanSettings = await app.inject({
      url: "/api/v1/settings",
      remoteAddress: LAN,
      headers: { "x-access-key": lanKey, "x-owner-token": ownerToken },
    });
    expect(lanSettings.statusCode).toBe(200);

    db.prepare("UPDATE settings SET value='1' WHERE key='auth_enforced'").run();
    const enforced = await app.inject({
      url: "/api/v1/settings",
      remoteAddress: LOOPBACK,
      headers: { ...TUNNEL, "x-access-key": lanKey, "x-owner-token": ownerToken },
    });
    expect(enforced.statusCode).toBe(200);

    await app.close();
    db.close();
  });

  it("refuses pairing and sensitive management routes through the tunnel but allows them on the LAN", async () => {
    const { app, db, lanKey, ownerToken } = await setupApp();
    db.prepare("UPDATE settings SET value='1' WHERE key='auth_enforced'").run();
    const localOwner = { ...LOCAL, "x-owner-token": ownerToken };

    const created = await app.inject({
      method: "POST",
      url: "/api/v1/pairing-codes",
      headers: localOwner,
      payload: { kind: "repair_pc" },
    });
    expect(created.statusCode).toBe(201);
    const { code } = created.json() as { code: string };
    const pairPayload = { code, name: "جهاز الصيانة", lan_key: lanKey };

    const tunnelPair = await app.inject({
      method: "POST",
      url: "/api/v1/devices/pair",
      remoteAddress: LOOPBACK,
      headers: { ...TUNNEL, "x-access-key": lanKey },
      payload: pairPayload,
    });
    expect(tunnelPair.statusCode).toBe(403);
    expect(tunnelPair.json()).toMatchObject({ code: "LOCAL_ONLY" });

    const lanPair = await app.inject({
      method: "POST",
      url: "/api/v1/devices/pair",
      remoteAddress: LAN,
      headers: { "x-access-key": lanKey },
      payload: pairPayload,
    });
    expect(lanPair.statusCode).toBe(201);

    const tunnelUsers = await app.inject({
      url: "/api/v1/users",
      remoteAddress: LOOPBACK,
      headers: { ...TUNNEL, ...localOwner },
    });
    expect(tunnelUsers.statusCode).toBe(403);
    expect(tunnelUsers.json()).toMatchObject({ code: "LOCAL_ONLY" });

    const lanUsers = await app.inject({
      url: "/api/v1/users",
      remoteAddress: LAN,
      headers: { "x-access-key": lanKey, "x-owner-token": ownerToken },
    });
    expect(lanUsers.statusCode).toBe(200);

    for (const request of [
      {
        url: "/api/v1/owner/reset",
        payload: { recovery_code: "bad-code", new_password: "new-password1" },
      },
      {
        url: "/api/v1/auth/owner-pin",
        payload: { pin: "123456", current_password: PASSWORD },
      },
    ]) {
      const refused = await app.inject({
        method: "POST",
        url: request.url,
        remoteAddress: LOOPBACK,
        headers: { ...TUNNEL, ...localOwner, "x-access-key": lanKey },
        payload: request.payload,
      });
      expect(refused.statusCode, request.url).toBe(403);
      expect(refused.json(), request.url).toMatchObject({ code: "LOCAL_ONLY" });
    }

    await app.close();
    db.close();
  });

  it("keys owner lockout by cf-connecting-ip when the tunnel connects locally", async () => {
    const { app, db } = await setupApp();
    db.prepare("UPDATE settings SET value='1' WHERE key='auth_enforced'").run();
    const first = "198.51.100.20";
    const second = "198.51.100.21";

    for (let attempt = 0; attempt < 5; attempt += 1) {
      const failed = await wrongUnlock(app, first);
      expect(failed.statusCode).toBe(401);
    }
    const locked = await wrongUnlock(app, first);
    expect(locked.statusCode).toBe(429);
    expect(locked.json()).toMatchObject({ code: "LOCKED" });

    const otherClient = await wrongUnlock(app, second);
    expect(otherClient.statusCode).toBe(401);
    expect(otherClient.json()).toMatchObject({
      code: "BAD_PASSWORD",
      details: { attempts_remaining: 4 },
    });

    await app.close();
    db.close();
  });

  it("ignores a spoofed cf-connecting-ip from a non-local socket", async () => {
    const { app, db } = await setupApp();
    db.prepare("UPDATE settings SET value='1' WHERE key='auth_enforced'").run();
    const remote = "203.0.113.9";

    for (let attempt = 0; attempt < 5; attempt += 1) {
      const failed = await wrongUnlock(app, `198.51.100.${attempt + 30}`, remote);
      expect(failed.statusCode).toBe(401);
    }
    const stillLocked = await wrongUnlock(app, "198.51.100.99", remote);
    expect(stillLocked.statusCode).toBe(429);
    expect(stillLocked.json()).toMatchObject({ code: "LOCKED" });

    await app.close();
    db.close();
  });
});
