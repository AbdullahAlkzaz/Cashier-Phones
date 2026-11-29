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

const PASSWORD = "superpass1";
const clock = () => 1_700_000_000_000;
const OWNER_NAME = "المالك";

async function make() {
  const db = freshDb();
  const sessions = new OwnerSessions(clock);
  const app = await buildApp({ db, sessions, authClock: clock });
  const { lanKey } = await authService.setupOwner(db, PASSWORD);
  const users = new UsersService(db, clock);
  const devices = new DevicesService(db, clock);
  const ownerId = Number(
    (
      db.prepare("SELECT value FROM settings WHERE key='owner_user_id'").get() as {
        value: string;
      }
    ).value,
  );
  const code = devices.createPairingCode("cashier_pc", {});
  const paired = devices.pair({ code: code.code, name: "الصندوق", lanKey }, true, {});
  const headers = { "x-device-token": paired.token, "x-owner-token": sessions.create().token };
  return { db, app, sessions, users, devices, paired, ownerId, headers };
}

type Fixture = Awaited<ReturnType<typeof make>>;

describe("real owner identity (task 004 follow-up)", () => {
  it("uses the owner row for login, session, /auth/me and the audit log", async () => {
    const f = await make();
    const login = await f.app.inject({
      method: "POST",
      url: "/api/v1/auth/owner-login",
      headers: { "x-device-token": f.paired.token },
      payload: { password: PASSWORD },
    });
    expect(login.statusCode).toBe(200);
    expect(login.json()).toMatchObject({
      user: { id: f.ownerId, name: OWNER_NAME, role: "owner" },
    });

    const sessionToken = (login.json() as { session_token: string }).session_token;
    const session = f.db
      .prepare("SELECT user_id, device_id FROM user_sessions WHERE token_hash = ?")
      .get(sessionTokenHash(sessionToken)) as { user_id: number | null; device_id: number };
    expect(session.user_id).toBe(f.ownerId);
    expect(session.device_id).toBe(f.paired.device_id);

    const me = await f.app.inject({
      url: "/api/v1/auth/me",
      headers: {
        "x-device-token": f.paired.token,
        "x-owner-token": (login.json() as { owner_token: string }).owner_token,
        "x-session-token": sessionToken,
      },
    });
    expect(me.json()).toMatchObject({
      user: { id: f.ownerId, name: OWNER_NAME, role: "owner" },
      is_owner: true,
    });
    const audits = f.db
      .prepare("SELECT user_id, device_id FROM audit_log WHERE action='owner.login'")
      .all() as Array<{ user_id: number | null; device_id: number | null }>;
    expect(audits).toContainEqual({ user_id: f.ownerId, device_id: f.paired.device_id });
    await f.app.close();
    f.db.close();
  });

  it("never accepts the owner identity row as a PIN login", async () => {
    const f = await make();
    const owner = f.db.prepare("SELECT * FROM users WHERE id=?").get(f.ownerId) as {
      id: number;
      name: string;
      role: "cashier" | "technician" | "owner";
      pin_hash: string;
      is_active: number;
      failed_attempts: number;
      locked_until: string | null;
      created_at: string;
    };
    expect(owner).toMatchObject({ name: OWNER_NAME, role: "owner" });
    expect(owner.pin_hash).not.toContain("0000");

    const sessions = new UserSessions(f.db, clock);
    await expect(
      loginWithPin(
        f.db,
        f.users,
        sessions,
        { userId: f.ownerId, pin: "1234", deviceId: f.paired.device_id },
        {},
      ),
    ).rejects.toMatchObject({ code: "OWNER_NOT_STAFF" });
    await expect(f.users.verifyPinForUser(f.ownerId, "1234")).rejects.toMatchObject({
      code: "OWNER_NOT_STAFF",
    });
    await expect(f.users.verifyPin(owner, "0000")).resolves.toBe(false);

    const login = await f.app.inject({
      method: "POST",
      url: "/api/v1/auth/login",
      headers: { "x-device-token": f.paired.token },
      payload: { secret: "1234" },
    });
    expect(login.statusCode).toBe(401);
    expect((login.json() as { user?: unknown }).user).toBeUndefined();
    await f.app.close();
    f.db.close();
  });

  it("hides the owner row from the users list", async () => {
    const f = await make();
    const listed = await f.app.inject({
      url: "/api/v1/users",
      headers: f.headers,
    });
    expect(listed.statusCode).toBe(200);
    const users = listed.json() as Array<{ id: number; role: string }>;
    expect(users.some((u) => u.id === f.ownerId || u.role === "owner")).toBe(false);
    expect(f.users.list().some((u) => u.id === f.ownerId)).toBe(false);
    await f.app.close();
    f.db.close();
  });

  it("refuses to modify, deactivate, reset or re-template the owner row", async () => {
    const f = await make();
    const cases = [
      { method: "PATCH" as const, url: `/api/v1/users/${f.ownerId}`, payload: { is_active: false } },
      { method: "PATCH" as const, url: `/api/v1/users/${f.ownerId}`, payload: { name: "تغيير" } },
      {
        method: "POST" as const,
        url: `/api/v1/users/${f.ownerId}/reset-pin`,
        payload: { pin: "5678" },
      },
      {
        method: "PUT" as const,
        url: `/api/v1/users/${f.ownerId}/permissions`,
        payload: { permissions: [] },
      },
      { method: "POST" as const, url: `/api/v1/users/${f.ownerId}/apply-template`, payload: {} },
      { method: "GET" as const, url: `/api/v1/users/${f.ownerId}/permissions` },
    ];
    for (const item of cases) {
      const res = await f.app.inject({ ...item, headers: f.headers });
      expect(res.statusCode, `${item.method} ${item.url}`).toBe(403);
      expect(res.json(), `${item.method} ${item.url}`).toMatchObject({
        code: "OWNER_NOT_STAFF",
      });
    }
    expect(
      f.db.prepare("SELECT name, role, is_active FROM users WHERE id=?").get(f.ownerId),
    ).toMatchObject({ name: OWNER_NAME, role: "owner", is_active: 1 });
    await f.app.close();
    f.db.close();
  });
});
