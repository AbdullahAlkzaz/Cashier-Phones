import { describe, expect, it } from "vitest";
import { buildApp } from "../src/app.js";
import { OwnerSessions } from "../src/auth/ownerSession.js";
import { freshDb } from "../src/testUtils.js";

const CLOCK = () => 1_000_000_000_000;

async function makeApp() {
  const db = freshDb();
  const sessions = new OwnerSessions(CLOCK);
  const app = await buildApp({ db, sessions, localSetupToken: "local-token" });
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
  const headers = {
    "x-owner-token": ownerToken,
    "x-cashier-local-token": "local-token",
  };
  return { app, db, sessions, lanKey, ownerToken, headers };
}

describe("device management routes", () => {
  it("marks this device, renames it, and refuses to revoke it", async () => {
    const { app, headers } = await makeApp();

    const listed = await app.inject({
      method: "GET",
      url: "/api/v1/devices",
      headers,
    });
    expect(listed.statusCode).toBe(200);
    const devices = listed.json() as Array<{
      id: number;
      name: string;
      is_current: boolean;
    }>;
    expect(devices).toHaveLength(1);
    expect(devices[0]).toMatchObject({ name: "كاشير", is_current: true });

    const renamed = await app.inject({
      method: "PATCH",
      url: `/api/v1/devices/${devices[0]!.id}`,
      headers,
      payload: { name: "كاشير المحل الرئيسي" },
    });
    expect(renamed.statusCode).toBe(200);
    expect(renamed.json()).toMatchObject({
      name: "كاشير المحل الرئيسي",
      is_current: true,
    });

    const denied = await app.inject({
      method: "POST",
      url: `/api/v1/devices/${devices[0]!.id}/revoke`,
      headers,
    });
    expect(denied.statusCode).toBe(409);
    expect(denied.json()).toMatchObject({
      code: "DEVICE_CURRENT",
      message_ar: expect.stringContaining("الجهاز الحالي"),
    });

    const auditActions = (
      await app.inject({ method: "GET", url: "/api/v1/devices", headers })
    ).json() as Array<{ name: string }>;
    expect(auditActions[0]!.name).toBe("كاشير المحل الرئيسي");
    await app.close();
  });

  it("requires an owner token to rename a device", async () => {
    const { app, headers } = await makeApp();
    const denied = await app.inject({
      method: "PATCH",
      url: "/api/v1/devices/1",
      payload: { name: "جهاز آخر" },
      headers: { "x-cashier-local-token": "local-token" },
    });
    expect(denied.statusCode).toBe(403);
    expect(headers["x-owner-token"]).toBeTruthy();
    await app.close();
  });

  it("still revokes a paired, non-current device", async () => {
    const { app, lanKey, headers } = await makeApp();
    const codeRes = await app.inject({
      method: "POST",
      url: "/api/v1/pairing-codes",
      headers,
      payload: { kind: "repair_pc" },
    });
    const { code } = codeRes.json() as { code: string };
    const pairedRes = await app.inject({
      method: "POST",
      url: "/api/v1/devices/pair",
      payload: { code, name: "الصيانة", lan_key: lanKey },
    });
    const { device_id: pairedId } = pairedRes.json() as { device_id: number };

    const revoke = await app.inject({
      method: "POST",
      url: `/api/v1/devices/${pairedId}/revoke`,
      headers,
    });
    expect(revoke.statusCode).toBe(200);
    await app.close();
  });
});
