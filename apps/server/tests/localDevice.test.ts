import { describe, expect, it } from "vitest";
import { buildApp } from "../src/app.js";
import { freshDb } from "../src/testUtils.js";

const LAN = "192.168.1.20";
const LOCAL = { "x-cashier-local-token": "main-process-token" };
const PASSWORD = "supersecret1";

async function setup() {
  const db = freshDb();
  const app = await buildApp({ db, localSetupToken: "main-process-token" });
  const response = await app.inject({
    method: "POST",
    url: "/api/v1/setup",
    remoteAddress: LAN,
    headers: LOCAL,
    payload: { password: PASSWORD },
  });
  expect(response.statusCode).toBe(201);
  const { lan_access_key: lanKey } = response.json() as { lan_access_key: string };
  return { app, db, lanKey };
}

describe("embedded Cashier PC on a LAN-bound server", () => {
  it("recognises the local token from a non-loopback IP as cashier_pc", async () => {
    const { app } = await setup();

    const me = await app.inject({
      url: "/api/v1/auth/me",
      remoteAddress: LAN,
      headers: LOCAL,
    });
    expect(me.statusCode).toBe(200);
    expect((me.json() as { device: { kind: string } | null }).device).toMatchObject({
      kind: "cashier_pc",
    });

    const login = await app.inject({
      method: "POST",
      url: "/api/v1/auth/owner-login",
      remoteAddress: LAN,
      headers: LOCAL,
      payload: { password: PASSWORD },
    });
    expect(login.statusCode).toBe(200);
    const { session_token } = login.json() as { session_token: string };
    const signedIn = await app.inject({
      url: "/api/v1/auth/me",
      remoteAddress: LAN,
      headers: { ...LOCAL, "x-session-token": session_token },
    });
    expect((signedIn.json() as { user: { name: string } | null }).user).toMatchObject({
      name: "المالك",
    });
    await app.close();
  });

  it("shows the pairing prompt with the LAN key and refuses login until paired", async () => {
    const { app, lanKey } = await setup();
    const remote = { "x-access-key": lanKey };

    const me = await app.inject({
      url: "/api/v1/auth/me",
      remoteAddress: LAN,
      headers: remote,
    });
    expect(me.statusCode).toBe(200);
    expect((me.json() as { device: unknown }).device).toBeNull();

    const login = await app.inject({
      method: "POST",
      url: "/api/v1/auth/login",
      remoteAddress: LAN,
      headers: remote,
      payload: { secret: "1234" },
    });
    expect(login.statusCode).toBe(403);
    expect(login.json().code).toBe("LAN_KEY_SCOPE");

    const wrong = await app.inject({
      url: "/api/v1/auth/me",
      remoteAddress: LAN,
      headers: { ...remote, "x-cashier-local-token": "wrong" },
    });
    expect((wrong.json() as { device: unknown }).device).toBeNull();
    await app.close();
  });
});
