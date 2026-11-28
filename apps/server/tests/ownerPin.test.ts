import { describe, expect, it } from "vitest";
import { buildApp } from "../src/app.js";
import { OwnerSessions } from "../src/auth/ownerSession.js";
import { freshDb } from "../src/testUtils.js";

const PASSWORD = "supersecret1";
const PIN = "123456";
let now = 1_000_000_000_000;
const clock = () => now;

const LOCAL = { "x-cashier-local-token": "main-process-token" };

async function setup() {
  const db = freshDb();
  const app = await buildApp({
    db,
    sessions: new OwnerSessions(clock),
    authClock: clock,
    localSetupToken: "main-process-token",
  });
  const response = await app.inject({
    method: "POST",
    url: "/api/v1/setup",
    headers: LOCAL,
    payload: { password: PASSWORD },
  });
  expect(response.statusCode).toBe(201);
  return { app, db };
}

async function ownerLogin(app: Awaited<ReturnType<typeof setup>>["app"], body: object) {
  return app.inject({
    method: "POST",
    url: "/api/v1/auth/owner-login",
    headers: LOCAL,
    payload: body,
  });
}

async function login(app: Awaited<ReturnType<typeof setup>>["app"], secret: string) {
  return app.inject({
    method: "POST",
    url: "/api/v1/auth/login",
    headers: LOCAL,
    payload: { secret },
  });
}

function responseTextContainsPin(value: unknown, pin: string): boolean {
  return JSON.stringify(value).includes(pin);
}

describe("owner PIN", () => {
  it("stores only an argon2id hash, hides it in every response, and audits the change", async () => {
    const { app, db } = await setup();
    const login = await ownerLogin(app, { password: PASSWORD });
    const { owner_token, session_token } = login.json() as {
      owner_token: string;
      session_token: string;
    };
    const headers = { ...LOCAL, "x-owner-token": owner_token, "x-session-token": session_token };

    const removed = await app.inject({ method: "GET", url: "/api/v1/auth/users" });
    expect(removed.statusCode).toBe(404);

    const saved = await app.inject({
      method: "POST",
      url: "/api/v1/auth/owner-pin",
      headers,
      payload: { pin: PIN, current_password: PASSWORD },
    });
    expect(saved.statusCode).toBe(200);
    expect(saved.json()).toEqual({ ok: true, pin_set: true });

    const row = db.prepare("SELECT value FROM settings WHERE key='owner_pin_hash'").get() as {
      value: string;
    };
    expect(row.value.startsWith("$argon2id$")).toBe(true);
    expect(row.value).not.toBe(PIN);
    expect(responseTextContainsPin(saved.json(), PIN)).toBe(false);

    const management = await app.inject({
      method: "GET",
      url: "/api/v1/users",
      headers: { "x-owner-token": owner_token },
    });
    expect(management.statusCode).toBe(200);
    expect(management.json()).toEqual([]);
    expect(responseTextContainsPin(management.json(), PIN)).toBe(false);
    expect(responseTextContainsPin(management.json(), row.value)).toBe(false);

    const settings = (await app.inject({ method: "GET", url: "/api/v1/settings" })).json();
    expect(settings).not.toHaveProperty("owner_pin_hash");
    expect(responseTextContainsPin(settings, row.value)).toBe(false);

    const audit = db
      .prepare("SELECT action FROM audit_log WHERE action='owner.pin_changed'")
      .all() as Array<{ action: string }>;
    expect(audit).toHaveLength(1);
  });

  it("rejects non-6-digit PINs and a wrong current password without writing a hash", async () => {
    const { app, db } = await setup();
    const login = await ownerLogin(app, { password: PASSWORD });
    const { owner_token, session_token } = login.json() as {
      owner_token: string;
      session_token: string;
    };
    const headers = { ...LOCAL, "x-owner-token": owner_token, "x-session-token": session_token };

    for (const pin of ["1234", "1234567", "abcdef"]) {
      const bad = await app.inject({
        method: "POST",
        url: "/api/v1/auth/owner-pin",
        headers,
        payload: { pin, current_password: PASSWORD },
      });
      expect(bad.statusCode).toBe(400);
      expect(bad.json().code).toBe("VALIDATION");
      expect(bad.json().fields).toEqual(
        expect.arrayContaining([expect.objectContaining({ path: "pin" })]),
      );
    }

    const wrong = await app.inject({
      method: "POST",
      url: "/api/v1/auth/owner-pin",
      headers,
      payload: { pin: PIN, current_password: "wrong-password" },
    });
    expect(wrong.statusCode).toBe(401);
    expect(db.prepare("SELECT value FROM settings WHERE key='owner_pin_hash'").get()).toBeUndefined();

    const noSession = await app.inject({
      method: "POST",
      url: "/api/v1/auth/owner-pin",
      headers: LOCAL,
      payload: { pin: PIN, current_password: PASSWORD },
    });
    expect(noSession.statusCode).toBe(403);
  });

  it("refuses a staff session even with an owner token header", async () => {
    const { app } = await setup();
    await app.inject({
      method: "POST",
      url: "/api/v1/users",
      headers: { ...LOCAL, "x-owner-token": (await ownerLogin(app, { password: PASSWORD })).json().owner_token },
      payload: { name: "أحمد", role: "cashier", pin: "1234" },
    });
    const staff = await app.inject({
      method: "POST",
      url: "/api/v1/auth/login",
      headers: LOCAL,
      payload: { secret: "1234" },
    });
    expect(staff.statusCode).toBe(200);
    const { session_token } = staff.json() as { session_token: string };
    const refused = await app.inject({
      method: "POST",
      url: "/api/v1/auth/owner-pin",
      headers: {
        ...LOCAL,
        "x-session-token": session_token,
        "x-owner-token": "not-a-real-owner-token",
      },
      payload: { pin: PIN, current_password: PASSWORD },
    });
    expect(refused.statusCode).toBe(403);
    expect(refused.json().code).toBe("OWNER_REQUIRED");
  });

  it("logs in with one secret (owner PIN or password), shares one 5-attempt device lock, and unlocks", async () => {
    const { app } = await setup();
    const owner = await ownerLogin(app, { password: PASSWORD });
    const { owner_token, session_token } = owner.json() as {
      owner_token: string;
      session_token: string;
    };
    const headers = { ...LOCAL, "x-owner-token": owner_token, "x-session-token": session_token };
    await app.inject({
      method: "POST",
      url: "/api/v1/auth/owner-pin",
      headers,
      payload: { pin: PIN, current_password: PASSWORD },
    });

    const byPin = await login(app, PIN);
    expect(byPin.statusCode).toBe(200);
    expect(byPin.json()).toHaveProperty("session_token");
    expect(byPin.json()).toHaveProperty("owner_token");
    expect((await login(app, PASSWORD)).statusCode).toBe(200);
    for (let attempt = 0; attempt < 4; attempt += 1) {
      const bad = await login(app, attempt % 2 ? "000000" : "wrong-secret");
      expect(bad.statusCode).toBe(401);
      expect(bad.json()).toMatchObject({
        code: "BAD_SECRET",
        message_ar: "رمز الدخول غير صحيح",
        details: { attempts_remaining: 4 - attempt },
      });
    }
    const fifth = await login(app, "000000");
    expect(fifth.statusCode).toBe(429);
    expect(fifth.json()).toMatchObject({ code: "LOCKED" });
    expect(fifth.json().message_ar).toMatch(/حاول بعد \d+ ثانية/);
    expect((await login(app, PIN)).statusCode).toBe(429);
    expect((await login(app, PASSWORD)).statusCode).toBe(429);

    now += 61_000;
    expect((await login(app, PIN)).statusCode).toBe(200);

    const lock = await app.inject({ method: "POST", url: "/api/v1/auth/lock", headers });
    expect(lock.statusCode).toBe(200);
    const lockedMe = await app.inject({
      method: "GET",
      url: "/api/v1/settings",
      headers: { ...LOCAL, "x-session-token": session_token },
    });
    expect(lockedMe.statusCode).toBe(200); // auth_enforced = 0 keeps today's behaviour
    const unlock = await app.inject({
      method: "POST",
      url: "/api/v1/auth/unlock",
      headers,
      payload: { secret: PIN },
    });
    expect(unlock.statusCode).toBe(200);
    now = 1_000_000_000_000;
  });

  it("accepts owner PIN and password in one field without revealing which failed", async () => {
    const { app } = await setup();
    const owner = await ownerLogin(app, { password: PASSWORD });
    const { owner_token, session_token } = owner.json() as {
      owner_token: string;
      session_token: string;
    };
    const headers = { ...LOCAL, "x-owner-token": owner_token, "x-session-token": session_token };
    expect((await login(app, PASSWORD)).statusCode).toBe(200);

    expect(
      (
        await app.inject({
          method: "POST",
          url: "/api/v1/auth/owner-pin",
          headers,
          payload: { pin: PIN, current_password: PASSWORD },
        })
      ).statusCode,
    ).toBe(200);
    expect((await login(app, PIN)).statusCode).toBe(200);

    const numericBad = await login(app, "000000");
    const textBad = await login(app, "wrong-secret");
    expect(numericBad.json()).toMatchObject({
      code: "BAD_SECRET",
      message_ar: "رمز الدخول غير صحيح",
    });
    expect(textBad.json()).toMatchObject({
      code: "BAD_SECRET",
      message_ar: "رمز الدخول غير صحيح",
      details: { attempts_remaining: 3 },
    });

    const lock = await app.inject({ method: "POST", url: "/api/v1/auth/lock", headers });
    expect(lock.statusCode).toBe(200);
    expect(
      (
        await app.inject({
          method: "POST",
          url: "/api/v1/auth/unlock",
          headers,
          payload: { secret: PASSWORD },
        })
      ).statusCode,
    ).toBe(200);
    await app.inject({ method: "POST", url: "/api/v1/auth/lock", headers });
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
  });

  it("rejects an owner PIN that matches an active staff PIN", async () => {
    const { app } = await setup();
    const owner = await ownerLogin(app, { password: PASSWORD });
    const { owner_token, session_token } = owner.json() as {
      owner_token: string;
      session_token: string;
    };
    const headers = { ...LOCAL, "x-owner-token": owner_token, "x-session-token": session_token };
    const created = await app.inject({
      method: "POST",
      url: "/api/v1/users",
      headers,
      payload: { name: "أحمد", role: "cashier", pin: PIN },
    });
    expect(created.statusCode).toBe(201);

    const duplicate = await app.inject({
      method: "POST",
      url: "/api/v1/auth/owner-pin",
      headers,
      payload: { pin: PIN, current_password: PASSWORD },
    });
    expect(duplicate.statusCode).toBe(400);
    expect(duplicate.json()).toMatchObject({
      code: "PIN_IN_USE",
      message_ar: "هذا الرمز مستخدم، اختر رمزًا آخر",
      fields: [expect.objectContaining({ path: "pin" })],
    });

    const different = await app.inject({
      method: "POST",
      url: "/api/v1/auth/owner-pin",
      headers,
      payload: { pin: "654321", current_password: PASSWORD },
    });
    expect(different.statusCode).toBe(200);
  });

  it("rejects staff create/reset PINs that match the owner PIN or another active staff PIN", async () => {
    const { app } = await setup();
    const owner = await ownerLogin(app, { password: PASSWORD });
    const { owner_token, session_token } = owner.json() as {
      owner_token: string;
      session_token: string;
    };
    const headers = { ...LOCAL, "x-owner-token": owner_token, "x-session-token": session_token };
    expect(
      (
        await app.inject({
          method: "POST",
          url: "/api/v1/auth/owner-pin",
          headers,
          payload: { pin: "654321", current_password: PASSWORD },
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

    expect((await create("أحمد", "654321")).json()).toMatchObject({ code: "PIN_IN_USE" });
    const first = await create("أحمد", "1234");
    expect(first.statusCode).toBe(201);
    expect((await create("سارة", "1234")).json()).toMatchObject({ code: "PIN_IN_USE" });
    const second = await create("سارة", "2345");
    expect(second.statusCode).toBe(201);
    const secondId = (second.json() as { id: number }).id;

    expect((await reset(secondId, "654321")).json()).toMatchObject({
      code: "PIN_IN_USE",
      fields: [expect.objectContaining({ path: "pin" })],
    });
    expect((await reset(secondId, "1234")).json()).toMatchObject({ code: "PIN_IN_USE" });
    expect((await reset(secondId, "3456")).statusCode).toBe(200);
  });

  it("resolves the local device on /auth/me before any login", async () => {
    const { app } = await setup();
    const me = (await app.inject({ method: "GET", url: "/api/v1/auth/me", headers: LOCAL })).json() as {
      user: unknown;
      device: { kind: string } | null;
      permissions: string[];
      is_owner: boolean;
    };
    expect(me.device).toMatchObject({ kind: "cashier_pc" });
    expect(me.user).toBeNull();
    expect(me.permissions).toEqual([]);
    expect(me.is_owner).toBe(false);

    const remote = (await app.inject({ method: "GET", url: "/api/v1/auth/me" })).json() as {
      device: unknown;
    };
    expect(remote.device).toBeNull();
  });
});
