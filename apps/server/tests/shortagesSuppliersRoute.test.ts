import { describe, expect, it } from "vitest";
import { buildApp } from "../src/app.js";
import { freshDb } from "../src/testUtils.js";

const LAN = "192.168.1.20";
const PIN = "1234";
const OWNER_PASSWORD = "supersecret1";

async function makeApp() {
  const db = freshDb();
  const app = await buildApp({ db });
  const setup = await app.inject({
    method: "POST",
    url: "/api/v1/setup",
    payload: { password: OWNER_PASSWORD },
  });
  expect(setup.statusCode).toBe(201);
  const { lan_access_key: lanKey } = setup.json() as { lan_access_key: string };

  const unlock = await app.inject({
    method: "POST",
    url: "/api/v1/owner/unlock",
    payload: { password: OWNER_PASSWORD },
  });
  expect(unlock.statusCode).toBe(200);
  const { token: ownerToken } = unlock.json() as { token: string };
  return { app, db, lanKey, ownerToken };
}

async function createStaffSession(
  app: Awaited<ReturnType<typeof buildApp>>,
  ownerToken: string,
  lanKey: string,
  permissions: string[],
) {
  const created = await app.inject({
    method: "POST",
    url: "/api/v1/users",
    headers: { "x-owner-token": ownerToken },
    payload: { name: "موظف النواقص", role: "cashier", pin: PIN },
  });
  expect(created.statusCode).toBe(201);
  const user = created.json() as { id: number };

  const setPerms = await app.inject({
    method: "PUT",
    url: `/api/v1/users/${user.id}/permissions`,
    headers: { "x-owner-token": ownerToken },
    payload: { permissions },
  });
  expect(setPerms.statusCode).toBe(200);

  const codeRes = await app.inject({
    method: "POST",
    url: "/api/v1/pairing-codes",
    headers: { "x-owner-token": ownerToken },
    payload: { kind: "cashier_pc" },
  });
  expect(codeRes.statusCode).toBe(201);
  const { code } = codeRes.json() as { code: string };

  const pairedRes = await app.inject({
    method: "POST",
    url: "/api/v1/devices/pair",
    remoteAddress: LAN,
    payload: { code, name: "كاشير", lan_key: lanKey },
  });
  expect(pairedRes.statusCode).toBe(201);
  const paired = pairedRes.json() as { device_id: number; token: string };

  const login = await app.inject({
    method: "POST",
    url: "/api/v1/auth/login",
    headers: { "x-device-token": paired.token },
    payload: { secret: PIN },
  });
  expect(login.statusCode).toBe(200);
  const { session_token: sessionToken } = login.json() as { session_token: string };
  return { headers: { "x-device-token": paired.token, "x-session-token": sessionToken } };
}

describe("GET /api/v1/inventory/shortages/suppliers", () => {
  it("returns active suppliers (id+name only) for owner and for staff with view.shortages", async () => {
    const { app, db, lanKey, ownerToken } = await makeApp();
    db.prepare("INSERT INTO suppliers(name, phone, notes, is_active) VALUES ('مورد ب', '0100', 'حساس', 1)").run();
    db.prepare("INSERT INTO suppliers(name, phone, notes, is_active) VALUES ('مورد أ', '0111', NULL, 1)").run();
    db.prepare("INSERT INTO suppliers(name, phone, notes, is_active) VALUES ('مورد متوقف', '0222', NULL, 0)").run();

    // Enforce auth so permission checks are active (default is off in freshDb).
    db.prepare("UPDATE settings SET value='1' WHERE key='auth_enforced'").run();

    const ownerRes = await app.inject({
      method: "GET",
      url: "/api/v1/inventory/shortages/suppliers",
      headers: { "x-owner-token": ownerToken },
    });
    expect(ownerRes.statusCode).toBe(200);
    const ownerBody = ownerRes.json() as Array<Record<string, unknown>>;
    expect(ownerBody).toEqual([
      { id: expect.any(Number), name: "مورد أ" },
      { id: expect.any(Number), name: "مورد ب" },
    ]);
    // no sensitive fields
    for (const row of ownerBody) {
      expect(Object.keys(row).sort()).toEqual(["id", "name"]);
    }

    const staff = await createStaffSession(app, ownerToken, lanKey, ["view.shortages"]);
    const staffRes = await app.inject({
      method: "GET",
      url: "/api/v1/inventory/shortages/suppliers",
      headers: staff.headers,
    });
    expect(staffRes.statusCode).toBe(200);
    expect(staffRes.json()).toEqual(ownerBody);

    await app.close();
  });

  it("rejects staff without view.shortages", async () => {
    const { app, db, lanKey, ownerToken } = await makeApp();
    const staff = await createStaffSession(app, ownerToken, lanKey, ["page.inventory"]);
    db.prepare("UPDATE settings SET value='1' WHERE key='auth_enforced'").run();
    const res = await app.inject({
      method: "GET",
      url: "/api/v1/inventory/shortages/suppliers",
      headers: staff.headers,
    });
    expect(res.statusCode).toBe(403);
    await app.close();
  });
});
