import { describe, expect, it } from "vitest";
import { buildApp } from "../src/app.js";
import { OwnerSessions } from "../src/auth/ownerSession.js";
import { freshDb } from "../src/testUtils.js";
import * as authService from "../src/services/authService.js";
import { DevicesService } from "../src/services/devicesService.js";
import { loginWithPin } from "../src/services/staffLoginService.js";
import {
  UserSessions,
  sessionTokenHash,
} from "../src/services/userSessionsService.js";
import { UsersService } from "../src/services/usersService.js";

const PIN = "1234";
let now = 1_000_000_000_000;
const clock = () => now;

function rawSecretStored(db: ReturnType<typeof freshDb>, secrets: string[]): boolean {
  const tables = db
    .prepare(
      "SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'",
    )
    .all() as { name: string }[];
  for (const table of tables) {
    const rows = db.prepare(`SELECT * FROM "${table.name}"`).all() as Record<
      string,
      unknown
    >[];
    for (const row of rows) {
      for (const value of Object.values(row)) {
        if (typeof value === "string" && secrets.includes(value)) return true;
      }
    }
  }
  return false;
}

async function makeApp() {
  const db = freshDb();
  const app = await buildApp({
    db,
    sessions: new OwnerSessions(clock),
    authClock: clock,
  });
  const setup = await app.inject({
    method: "POST",
    url: "/api/v1/setup",
    payload: { password: "supersecret1" },
  });
  const { lan_access_key: lanKey } = setup.json() as { lan_access_key: string };
  const unlock = await app.inject({
    method: "POST",
    url: "/api/v1/owner/unlock",
    payload: { password: "supersecret1" },
  });
  const { token: ownerToken } = unlock.json() as { token: string };
  return { app, db, lanKey, ownerToken };
}

describe("staff auth services", () => {
  it("hashes PINs, never stores raw PINs, codes or tokens, and hides hashes", async () => {
    const db = freshDb();
    const users = new UsersService(db, clock);
    const devices = new DevicesService(db, clock);
    const { lanKey } = await authService.setupOwner(db, "supersecret1");
    const created = await users.create(
      { name: "أحمد", role: "cashier", pin: PIN },
      {},
    );
    expect(created).toEqual({ id: created.id, name: "أحمد", role: "cashier" });
    expect(created).not.toHaveProperty("pin_hash");
    const row = db
      .prepare("SELECT pin_hash FROM users WHERE id=?")
      .get(created.id) as { pin_hash: string };
    expect(row.pin_hash.startsWith("$argon2id$")).toBe(true);
    expect(row.pin_hash).not.toBe(PIN);

    const code = devices.createPairingCode("repair_pc", {});
    const paired = devices.pair(
      { code: code.code, name: "الصيانة", lanKey },
      true,
      {},
    );
    expect(paired.token).toHaveLength(64);
    const hashRow = db
      .prepare("SELECT token_hash FROM devices WHERE id=?")
      .get(paired.device_id) as { token_hash: string };
    expect(hashRow.token_hash).not.toBe(paired.token);
    expect(rawSecretStored(db, [PIN, code.code, paired.token])).toBe(false);

    const sessions = new UserSessions(db, clock);
    const session = sessions.create(null, paired.device_id);
    expect(
      (
        db
          .prepare("SELECT token_hash FROM user_sessions WHERE id=?")
          .get(session.session_id) as { token_hash: string }
      ).token_hash,
    ).not.toBe(session.token);
    expect(rawSecretStored(db, [session.token])).toBe(false);
  });

  it("rejects PINs that are not 4 to 6 digits", async () => {
    const db = freshDb();
    const users = new UsersService(db, clock);
    await expect(
      users.create({ name: "أحمد", role: "cashier", pin: "123" }, {}),
    ).rejects.toMatchObject({ code: "VALIDATION" });
    const user = await users.create(
      { name: "أحمد", role: "cashier", pin: PIN },
      {},
    );
    await expect(users.resetPin(user.id, "1234567", {})).rejects.toMatchObject({
      code: "VALIDATION",
    });
    await expect(users.resetPin(user.id, "12345", {})).resolves.toMatchObject({
      id: user.id,
    });
  });

  it("uses a pairing code once and expires it after five minutes", async () => {
    const db = freshDb();
    const devices = new DevicesService(db, clock);
    const { lanKey } = await authService.setupOwner(db, "supersecret1");
    const first = devices.createPairingCode("repair_pc", {});
    const paired = devices.pair(
      { code: first.code, name: "الصيانة", lanKey },
      true,
      {},
    );
    await expect(
      Promise.resolve().then(() =>
        devices.pair({ code: first.code, name: "مرة أخرى", lanKey }, true, {}),
      ),
    ).rejects.toMatchObject({ code: "BAD_PAIRING_CODE" });
    expect(paired.device_id).toBeGreaterThan(0);

    const second = devices.createPairingCode("mobile", {});
    now += 5 * 60 * 1000 + 1;
    await expect(
      Promise.resolve().then(() =>
        devices.pair({ code: second.code, name: "هاتف", lanKey }, true, {}),
      ),
    ).rejects.toMatchObject({ code: "PAIRING_CODE_EXPIRED" });
    now = 1_000_000_000_000;
  });

  it("rejects a revoked device immediately", async () => {
    const db = freshDb();
    const devices = new DevicesService(db, clock);
    const { lanKey } = await authService.setupOwner(db, "supersecret1");
    const code = devices.createPairingCode("repair_pc", {});
    const paired = devices.pair(
      { code: code.code, name: "الصيانة", lanKey },
      true,
      {},
    );
    devices.revoke(paired.device_id, {});
    await expect(
      Promise.resolve().then(() => devices.resolve(paired.token)),
    ).rejects.toMatchObject({ code: "DEVICE_REVOKED" });
    expect(
      (
        db
          .prepare("SELECT revoked_at FROM devices WHERE id=?")
          .get(paired.device_id) as { revoked_at: string | null }
      ).revoked_at,
    ).not.toBeNull();
  });

  it("locks a user after five wrong PINs, then allows the right PIN after one minute", async () => {
    const db = freshDb();
    const users = new UsersService(db, clock);
    const devices = new DevicesService(db, clock);
    const sessions = new UserSessions(db, clock);
    const { lanKey } = await authService.setupOwner(db, "supersecret1");
    const user = await users.create(
      { name: "محمد", role: "cashier", pin: PIN },
      {},
    );
    const code = devices.createPairingCode("cashier_pc", {});
    const device = devices.pair(
      { code: code.code, name: "الكاشير", lanKey },
      true,
      {},
    );
    const input = { userId: user.id, pin: "0000", deviceId: device.device_id };

    for (let i = 0; i < 4; i++) {
      await expect(loginWithPin(db, users, sessions, input, {})).rejects.toMatchObject({
        code: "BAD_PIN",
      });
    }
    await expect(loginWithPin(db, users, sessions, input, {})).rejects.toMatchObject({
      code: "LOCKED",
    });
    await expect(
      loginWithPin(db, users, sessions, { ...input, pin: PIN }, {}),
    ).rejects.toMatchObject({ code: "LOCKED" });
    now += 60 * 1000 + 1;
    const ok = await loginWithPin(db, users, sessions, { ...input, pin: PIN }, {});
    expect(ok.user.id).toBe(user.id);
    expect(ok.session_token).toHaveLength(64);
    now = 1_000_000_000_000;
  });

  it("keeps a separate failed-attempt counter per device", async () => {
    const db = freshDb();
    const users = new UsersService(db, clock);
    const devices = new DevicesService(db, clock);
    const sessions = new UserSessions(db, clock);
    const { lanKey } = await authService.setupOwner(db, "supersecret1");
    const user = await users.create(
      { name: "سارة", role: "cashier", pin: PIN },
      {},
    );
    const pair = (kind: "cashier_pc" | "repair_pc", name: string) => {
      const code = devices.createPairingCode(kind, {});
      return devices.pair({ code: code.code, name, lanKey }, true, {});
    };
    const a = pair("cashier_pc", "الكاشير");
    const b = pair("repair_pc", "الصيانة");

    for (let i = 0; i < 4; i++) {
      await expect(
        loginWithPin(
          db,
          users,
          sessions,
          { userId: user.id, pin: "0000", deviceId: a.device_id },
          {},
        ),
      ).rejects.toMatchObject({ code: "BAD_PIN" });
    }
    expect(
      await loginWithPin(
        db,
        users,
        sessions,
        { userId: user.id, pin: PIN, deviceId: b.device_id },
        {},
      ),
    ).toMatchObject({ user: { id: user.id } });
    expect(sessions.lockedForDevice(user.id, a.device_id)).toBe(0);

    await expect(
      loginWithPin(
        db,
        users,
        sessions,
        { userId: user.id, pin: "0000", deviceId: a.device_id },
        {},
      ),
    ).rejects.toMatchObject({ code: "LOCKED" });
    expect(sessions.lockedForDevice(user.id, a.device_id)).toBeGreaterThan(0);
    expect(
      await loginWithPin(
        db,
        users,
        sessions,
        { userId: user.id, pin: PIN, deviceId: b.device_id },
        {},
      ),
    ).toMatchObject({ user: { id: user.id } });
  });

  it("expires a session after sixteen hours and locks without ending the row", async () => {
    const db = freshDb();
    const devices = new DevicesService(db, clock);
    const sessions = new UserSessions(db, clock);
    const { lanKey } = await authService.setupOwner(db, "supersecret1");
    const code = devices.createPairingCode("cashier_pc", {});
    const device = devices.pair(
      { code: code.code, name: "الكاشير", lanKey },
      true,
      {},
    );
    const session = sessions.create(null, device.device_id);
    expect(sessions.resolve(session.token, device.device_id).id).toBe(
      session.session_id,
    );
    sessions.lock(session.token);
    await expect(
      Promise.resolve().then(() =>
        sessions.resolve(session.token, device.device_id),
      ),
    ).rejects.toMatchObject({ code: "SESSION_LOCKED" });
    sessions.unlock(session.token);
    expect(
      (
        db
          .prepare("SELECT ended_at FROM user_sessions WHERE id=?")
          .get(session.session_id) as { ended_at: string | null }
      ).ended_at,
    ).toBeNull();

    now += 16 * 60 * 60 * 1000 + 1;
    await expect(
      Promise.resolve().then(() =>
        sessions.resolve(session.token, device.device_id),
      ),
    ).rejects.toMatchObject({ code: "SESSION_EXPIRED" });
    now = 1_000_000_000_000;
  });
});

describe("new auth routes", () => {
  it("refuses user management without an owner token and never returns a hash", async () => {
    const { app, db, ownerToken } = await makeApp();
    const deniedCases = [
      { method: "POST" as const, url: "/api/v1/users", payload: { name: "أحمد", role: "cashier", pin: PIN } },
      { method: "PATCH" as const, url: "/api/v1/users/1", payload: { is_active: false } },
      { method: "POST" as const, url: "/api/v1/users/1/reset-pin", payload: { pin: PIN } },
      { method: "POST" as const, url: "/api/v1/pairing-codes", payload: { kind: "mobile" } },
      { method: "GET" as const, url: "/api/v1/devices" },
      { method: "POST" as const, url: "/api/v1/devices/1/revoke" },
    ];
    for (const item of deniedCases)
      expect((await app.inject(item)).statusCode, `${item.method} ${item.url}`).toBe(403);

    const created = await app.inject({
      method: "POST",
      url: "/api/v1/users",
      headers: { "x-owner-token": ownerToken },
      payload: { name: "أحمد", role: "cashier", pin: PIN },
    });
    expect(created.statusCode).toBe(201);
    expect(created.json()).not.toHaveProperty("pin_hash");
    expect(created.body).not.toContain(PIN);
    const row = db.prepare("SELECT pin_hash FROM users").get() as {
      pin_hash: string;
    };
    expect(row.pin_hash.startsWith("$argon2id$")).toBe(true);
    const auditActions = (
      db.prepare("SELECT action FROM audit_log").all() as { action: string }[]
    ).map((auditRow) => auditRow.action);
    expect(auditActions).toContain("user.created");

    const removed = await app.inject({ url: "/api/v1/auth/users" });
    expect(removed.statusCode).toBe(404);
    const managed = await app.inject({
      url: "/api/v1/users",
      headers: { "x-owner-token": ownerToken },
    });
    expect(managed.json()).toEqual([
      { id: expect.any(Number), name: "أحمد", role: "cashier", is_active: true },
    ]);
    await app.close();
  });

  it("pairs, logs in, and refuses the device immediately after revocation", async () => {
    const { app, lanKey, ownerToken } = await makeApp();
    const created = await app.inject({
      method: "POST",
      url: "/api/v1/users",
      headers: { "x-owner-token": ownerToken },
      payload: { name: "أحمد", role: "cashier", pin: PIN },
    });
    const user = created.json() as { id: number };
    const codeRes = await app.inject({
      method: "POST",
      url: "/api/v1/pairing-codes",
      headers: { "x-owner-token": ownerToken },
      payload: { kind: "repair_pc" },
    });
    expect(codeRes.statusCode).toBe(201);
    const { code } = codeRes.json() as { code: string };
    const pairedRes = await app.inject({
      method: "POST",
      url: "/api/v1/devices/pair",
      payload: { code, name: "الصيانة", lan_key: lanKey },
    });
    expect(pairedRes.statusCode).toBe(201);
    const paired = pairedRes.json() as { device_id: number; token: string };
    const deviceHeaders = { "x-device-token": paired.token };
    const login = await app.inject({
      method: "POST",
      url: "/api/v1/auth/login",
      headers: deviceHeaders,
      payload: { secret: PIN },
    });
    expect(login.statusCode).toBe(200);
    expect(login.body).not.toContain(PIN);
    const { session_token: sessionToken } = login.json() as {
      session_token: string;
    };

    const revoke = await app.inject({
      method: "POST",
      url: `/api/v1/devices/${paired.device_id}/revoke`,
      headers: { "x-owner-token": ownerToken },
    });
    expect(revoke.statusCode).toBe(200);
    expect(
      (
        await app.inject({
          method: "POST",
          url: "/api/v1/auth/login",
          headers: deviceHeaders,
          payload: { secret: PIN },
        })
      ).statusCode,
    ).toBe(401);
    expect(
      (
        await app.inject({
          method: "POST",
          url: "/api/v1/owner-login",
          headers: deviceHeaders,
          payload: { password: "supersecret1" },
        })
      ).statusCode,
    ).toBe(404);
    const ownerLogin = await app.inject({
      method: "POST",
      url: "/api/v1/auth/owner-login",
      headers: deviceHeaders,
      payload: { password: "supersecret1" },
    });
    expect(ownerLogin.statusCode).toBe(401);

    const lock = await app.inject({
      method: "POST",
      url: "/api/v1/auth/lock",
      headers: { ...deviceHeaders, "x-session-token": sessionToken },
    });
    expect(lock.statusCode).toBe(401);
    await app.close();
  });

  it("owner-login returns both tokens and creates an owner user session", async () => {
    const { app, db, lanKey, ownerToken } = await makeApp();
    const codeRes = await app.inject({
      method: "POST",
      url: "/api/v1/pairing-codes",
      headers: { "x-owner-token": ownerToken },
      payload: { kind: "cashier_pc" },
    });
    const { code } = codeRes.json() as { code: string };
    const paired = (
      await app.inject({
        method: "POST",
        url: "/api/v1/devices/pair",
        payload: { code, name: "الكاشير", lan_key: lanKey },
      })
    ).json() as { device_id: number; token: string };

    const login = await app.inject({
      method: "POST",
      url: "/api/v1/auth/owner-login",
      headers: { "x-device-token": paired.token },
      payload: { password: "supersecret1" },
    });
    expect(login.statusCode).toBe(200);
    const body = login.json() as {
      owner_token: string;
      session_token: string;
      expires_in: number;
      session_expires_in: number;
    };
    expect(body.owner_token).toHaveLength(64);
    expect(body.session_token).toHaveLength(64);
    expect(body.expires_in).toBe(57600);
    expect(body.session_expires_in).toBe(57600);
    const row = db
      .prepare("SELECT user_id, device_id FROM user_sessions WHERE token_hash = ?")
      .get(sessionTokenHash(body.session_token)) as {
      user_id: number | null;
      device_id: number;
    };
    const ownerId = (
      db.prepare("SELECT value FROM settings WHERE key='owner_user_id'").get() as {
        value: string;
      }
    ).value;
    expect(row.user_id).toBe(Number(ownerId));
    expect(row.device_id).toBe(paired.device_id);

    const existing = await app.inject({
      method: "POST",
      url: "/api/v1/owner/unlock",
      payload: { password: "supersecret1" },
    });
    expect(existing.statusCode).toBe(200);
    expect(Object.keys(existing.json()).sort()).toEqual(["expires_in", "token"]);
    await app.close();
  });

  it("locks and unlocks a session without ending it", async () => {
    const { app, lanKey, ownerToken } = await makeApp();
    const created = await app.inject({
      method: "POST",
      url: "/api/v1/users",
      headers: { "x-owner-token": ownerToken },
      payload: { name: "أحمد", role: "cashier", pin: PIN },
    });
    const user = created.json() as { id: number };
    const codeRes = await app.inject({
      method: "POST",
      url: "/api/v1/pairing-codes",
      headers: { "x-owner-token": ownerToken },
      payload: { kind: "cashier_pc" },
    });
    const { code } = codeRes.json() as { code: string };
    const paired = (
      await app.inject({
        method: "POST",
        url: "/api/v1/devices/pair",
        payload: { code, name: "الكاشير", lan_key: lanKey },
      })
    ).json() as { token: string };
    const deviceHeaders = { "x-device-token": paired.token };
    const login = await app.inject({
      method: "POST",
      url: "/api/v1/auth/login",
      headers: deviceHeaders,
      payload: { secret: PIN },
    });
    const { session_token: token } = login.json() as { session_token: string };
    const headers = { ...deviceHeaders, "x-session-token": token };

    expect(
      (
        await app.inject({ method: "POST", url: "/api/v1/auth/lock", headers })
      ).statusCode,
    ).toBe(200);
    expect(
      (
        await app.inject({
          method: "POST",
          url: "/api/v1/auth/logout",
          headers,
        })
      ).statusCode,
    ).toBe(423);
    expect(
      (
        await app.inject({
          method: "POST",
          url: "/api/v1/auth/unlock",
          headers,
          payload: { secret: PIN },
        })
      ).statusCode,
    ).toBe(200);
    expect(
      (
        await app.inject({
          method: "POST",
          url: "/api/v1/auth/logout",
          headers,
        })
      ).statusCode,
    ).toBe(200);
    await app.close();
  });

  it("refuses duplicate PINs on staff create and reset", async () => {
    const { app, lanKey, ownerToken } = await makeApp();
    const { code } = (
      await app.inject({
        method: "POST",
        url: "/api/v1/pairing-codes",
        headers: { "x-owner-token": ownerToken },
        payload: { kind: "cashier_pc" },
      })
    ).json() as { code: string };
    const paired = (
      await app.inject({
        method: "POST",
        url: "/api/v1/devices/pair",
        payload: { code, name: "الكاشير", lan_key: lanKey },
      })
    ).json() as { token: string };
    const deviceHeaders = { "x-device-token": paired.token };
    const owner = await app.inject({
      method: "POST",
      url: "/api/v1/auth/login",
      headers: deviceHeaders,
      payload: { secret: "supersecret1" },
    });
    expect(owner.statusCode).toBe(200);
    const { owner_token, session_token } = owner.json() as {
      owner_token: string;
      session_token: string;
    };
    const headers = {
      ...deviceHeaders,
      "x-owner-token": owner_token,
      "x-session-token": session_token,
    };
    expect(
      (
        await app.inject({
          method: "POST",
          url: "/api/v1/auth/owner-pin",
          headers,
          payload: { pin: "654321", current_password: "supersecret1" },
        })
      ).statusCode,
    ).toBe(200);

    const create = (name: string, pin: string) =>
      app.inject({
        method: "POST",
        url: "/api/v1/users",
        headers,
        payload: { name, role: "cashier", pin },
      });
    const reset = (id: number, pin: string) =>
      app.inject({
        method: "POST",
        url: `/api/v1/users/${id}/reset-pin`,
        headers,
        payload: { pin },
      });

    expect((await create("أحمد", PIN)).statusCode).toBe(201);
    const duplicateStaff = await create("سارة", PIN);
    expect(duplicateStaff.statusCode).toBe(400);
    expect(duplicateStaff.json()).toMatchObject({
      code: "PIN_IN_USE",
      message_ar: "هذا الرمز مستخدم، اختر رمزًا آخر",
      fields: [expect.objectContaining({ path: "pin" })],
    });
    expect((await create("منى", "654321")).json()).toMatchObject({
      code: "PIN_IN_USE",
    });

    const second = await create("سارة", "2345");
    const secondId = (second.json() as { id: number }).id;
    expect((await reset(secondId, PIN)).json()).toMatchObject({ code: "PIN_IN_USE" });
    expect((await reset(secondId, "654321")).json()).toMatchObject({ code: "PIN_IN_USE" });
    expect((await reset(secondId, "3456")).statusCode).toBe(200);
  });

  it("refuses another person's PIN when unlocking a staff session", async () => {
    const { app, lanKey, ownerToken } = await makeApp();
    for (const [name, pin] of [
      ["أحمد", PIN],
      ["سارة", "2345"],
    ]) {
      const created = await app.inject({
        method: "POST",
        url: "/api/v1/users",
        headers: { "x-owner-token": ownerToken },
        payload: { name, role: "cashier", pin },
      });
      expect(created.statusCode).toBe(201);
    }
    const { code } = (
      await app.inject({
        method: "POST",
        url: "/api/v1/pairing-codes",
        headers: { "x-owner-token": ownerToken },
        payload: { kind: "cashier_pc" },
      })
    ).json() as { code: string };
    const paired = (
      await app.inject({
        method: "POST",
        url: "/api/v1/devices/pair",
        payload: { code, name: "الكاشير", lan_key: lanKey },
      })
    ).json() as { token: string };
    const deviceHeaders = { "x-device-token": paired.token };
    const login = await app.inject({
      method: "POST",
      url: "/api/v1/auth/login",
      headers: deviceHeaders,
      payload: { secret: PIN },
    });
    const { session_token: token } = login.json() as { session_token: string };
    const headers = { ...deviceHeaders, "x-session-token": token };
    await app.inject({ method: "POST", url: "/api/v1/auth/lock", headers });

    const otherPin = await app.inject({
      method: "POST",
      url: "/api/v1/auth/unlock",
      headers,
      payload: { secret: "2345" },
    });
    expect(otherPin.statusCode).toBe(401);
    expect(otherPin.json()).toMatchObject({ code: "BAD_SECRET" });
    const ownPin = await app.inject({
      method: "POST",
      url: "/api/v1/auth/unlock",
      headers,
      payload: { secret: PIN },
    });
    expect(ownPin.statusCode).toBe(200);
  });

  it("locks one device after five wrong secrets and shows the remaining seconds in Arabic", async () => {
    const { app, lanKey, ownerToken } = await makeApp();
    const created = await app.inject({
      method: "POST",
      url: "/api/v1/users",
      headers: { "x-owner-token": ownerToken },
      payload: { name: "أحمد", role: "cashier", pin: PIN },
    });
    expect(created.statusCode).toBe(201);
    const { code } = (
      await app.inject({
        method: "POST",
        url: "/api/v1/pairing-codes",
        headers: { "x-owner-token": ownerToken },
        payload: { kind: "cashier_pc" },
      })
    ).json() as { code: string };
    const paired = (
      await app.inject({
        method: "POST",
        url: "/api/v1/devices/pair",
        payload: { code, name: "الكاشير", lan_key: lanKey },
      })
    ).json() as { token: string };
    const headers = { "x-device-token": paired.token };
    const attempt = (secret: string) =>
      app.inject({
        method: "POST",
        url: "/api/v1/auth/login",
        headers,
        payload: { secret },
      });

    for (let i = 0; i < 4; i += 1) {
      const bad = await attempt("0000");
      expect(bad.statusCode).toBe(401);
      expect(bad.json()).toMatchObject({
        code: "BAD_SECRET",
        message_ar: "رمز الدخول غير صحيح",
        details: { attempts_remaining: 4 - i },
      });
    }
    const locked = await attempt("0000");
    expect(locked.statusCode).toBe(429);
    expect(locked.json()).toMatchObject({ code: "LOCKED" });
    expect(locked.json().message_ar).toMatch(/حاول بعد \d+ ثانية/);
    expect((await attempt(PIN)).statusCode).toBe(429);

    now += 61_000;
    expect((await attempt(PIN)).statusCode).toBe(200);
    now = 1_000_000_000_000;
  });

  it("limits wrong unlock PINs per user and per device", async () => {
    const { app, lanKey, ownerToken } = await makeApp();
    const created = await app.inject({
      method: "POST",
      url: "/api/v1/users",
      headers: { "x-owner-token": ownerToken },
      payload: { name: "منى", role: "cashier", pin: PIN },
    });
    const user = created.json() as { id: number };
    const codeRes = await app.inject({
      method: "POST",
      url: "/api/v1/pairing-codes",
      headers: { "x-owner-token": ownerToken },
      payload: { kind: "cashier_pc" },
    });
    const { code } = codeRes.json() as { code: string };
    const paired = (
      await app.inject({
        method: "POST",
        url: "/api/v1/devices/pair",
        payload: { code, name: "الكاشير", lan_key: lanKey },
      })
    ).json() as { token: string };
    const deviceHeaders = { "x-device-token": paired.token };
    const login = await app.inject({
      method: "POST",
      url: "/api/v1/auth/login",
      headers: deviceHeaders,
      payload: { secret: PIN },
    });
    const { session_token: token } = login.json() as { session_token: string };
    const headers = { ...deviceHeaders, "x-session-token": token };
    await app.inject({ method: "POST", url: "/api/v1/auth/lock", headers });

    for (let i = 0; i < 4; i++) {
      const result = await app.inject({
        method: "POST",
        url: "/api/v1/auth/unlock",
        headers,
        payload: { secret: "0000" },
      });
      expect(result.statusCode).toBe(401);
      expect(result.json()).toMatchObject({ code: "BAD_SECRET" });
    }
    expect(
      (
        await app.inject({
          method: "POST",
          url: "/api/v1/auth/unlock",
          headers,
          payload: { secret: "0000" },
        })
      ).statusCode,
    ).toBe(429);
    expect(
      (
        await app.inject({
          method: "POST",
          url: "/api/v1/auth/unlock",
          headers,
          payload: { secret: PIN },
        })
      ).statusCode,
    ).toBe(429);
    now += 60 * 1000 + 1;
    expect(
      (
        await app.inject({
          method: "POST",
          url: "/api/v1/auth/unlock",
          headers,
          payload: { secret: PIN },
        })
      ).statusCode,
    ).toBe(200);
    now = 1_000_000_000_000;
    await app.close();
  });

  it("locks device pairing by IP after five wrong attempts", async () => {
    const { app, lanKey, ownerToken } = await makeApp();
    const codeRes = await app.inject({
      method: "POST",
      url: "/api/v1/pairing-codes",
      headers: { "x-owner-token": ownerToken },
      payload: { kind: "repair_pc" },
    });
    const { code } = codeRes.json() as { code: string };
    for (let i = 0; i < 4; i++) {
      const result = await app.inject({
        method: "POST",
        url: "/api/v1/devices/pair",
        payload: { code: "000000", name: "الصيانة", lan_key: lanKey },
      });
      expect(result.statusCode).toBe(400);
      expect(result.json()).toMatchObject({ code: "BAD_PAIRING_CODE" });
    }
    expect(
      (
        await app.inject({
          method: "POST",
          url: "/api/v1/devices/pair",
          payload: { code: "000000", name: "الصيانة", lan_key: lanKey },
        })
      ).statusCode,
    ).toBe(429);
    expect(
      (
        await app.inject({
          method: "POST",
          url: "/api/v1/devices/pair",
          payload: { code, name: "الصيانة", lan_key: lanKey },
        })
      ).statusCode,
    ).toBe(429);
    now += 10 * 60 * 1000 + 1;
    const unlock = await app.inject({
      method: "POST",
      url: "/api/v1/owner/unlock",
      payload: { password: "supersecret1" },
    });
    expect(unlock.statusCode).toBe(200);
    const { token: freshOwnerToken } = unlock.json() as { token: string };
    const fresh = await app.inject({
      method: "POST",
      url: "/api/v1/pairing-codes",
      headers: { "x-owner-token": freshOwnerToken },
      payload: { kind: "repair_pc" },
    });
    expect(fresh.statusCode).toBe(201);
    const { code: freshCode } = fresh.json() as { code: string };
    expect(
      (
        await app.inject({
          method: "POST",
          url: "/api/v1/devices/pair",
          payload: { code: freshCode, name: "الصيانة", lan_key: lanKey },
        })
      ).statusCode,
    ).toBe(201);
    now = 1_000_000_000_000;
    await app.close();
  });
});
