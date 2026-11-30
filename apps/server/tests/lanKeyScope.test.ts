import { describe, expect, it } from "vitest";
import { buildApp } from "../src/app.js";
import { freshDb } from "../src/testUtils.js";

const LAN = "192.168.1.20";
const PASSWORD = "supersecret1";

async function setup() {
  const db = freshDb();
  const app = await buildApp({ db });
  const response = await app.inject({
    method: "POST",
    url: "/api/v1/setup",
    payload: { password: PASSWORD },
  });
  expect(response.statusCode).toBe(201);
  const { lan_access_key: lanKey } = response.json() as { lan_access_key: string };
  return { app, db, lanKey };
}

describe("LAN key scope", () => {
  it("refuses an ordinary route when the shared key is the only credential", async () => {
    const { app, db, lanKey } = await setup();
    const response = await app.inject({
      url: "/api/v1/settings",
      remoteAddress: LAN,
      headers: { "x-access-key": lanKey },
    });
    expect(response.statusCode).toBe(403);
    expect(response.json()).toMatchObject({ code: "LAN_KEY_SCOPE" });
    await app.close();
    db.close();
  });

  it("accepts the shared key on pairing routes and keeps a paired device working", async () => {
    const { app, db, lanKey } = await setup();
    const key = { "x-access-key": lanKey };

    const unlocked = await app.inject({
      method: "POST",
      url: "/api/v1/owner/unlock",
      remoteAddress: LAN,
      headers: key,
      payload: { password: PASSWORD },
    });
    expect(unlocked.statusCode).toBe(200);
    const { token: ownerToken } = unlocked.json() as { token: string };

    const created = await app.inject({
      method: "POST",
      url: "/api/v1/pairing-codes",
      remoteAddress: LAN,
      headers: { ...key, "x-owner-token": ownerToken },
      payload: { kind: "repair_pc" },
    });
    expect(created.statusCode).toBe(201);
    const { code } = created.json() as { code: string };

    const paired = await app.inject({
      method: "POST",
      url: "/api/v1/devices/pair",
      remoteAddress: LAN,
      headers: key,
      payload: { code, name: "جهاز الصيانة", lan_key: lanKey },
    });
    expect(paired.statusCode).toBe(201);
    const { token: deviceToken } = paired.json() as { token: string };

    const normal = await app.inject({
      url: "/api/v1/settings",
      remoteAddress: LAN,
      headers: { ...key, "x-device-token": deviceToken },
    });
    expect(normal.statusCode).toBe(200);
    await app.close();
    db.close();
  });
});
