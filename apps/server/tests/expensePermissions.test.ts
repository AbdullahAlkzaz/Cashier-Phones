import { describe, expect, it } from "vitest";
import { buildApp } from "../src/app.js";
import { freshDb } from "../src/testUtils.js";

async function make() {
  const db = freshDb();
  const app = await buildApp({ db });
  const setup = await app.inject({
    method: "POST",
    url: "/api/v1/setup",
    payload: { password: "supersecret1" },
  });
  const { lan_access_key: lanKey } = setup.json() as { lan_access_key: string };
  const { token: ownerToken } = (
    await app.inject({
      method: "POST",
      url: "/api/v1/owner/unlock",
      payload: { password: "supersecret1" },
    })
  ).json() as { token: string };

  const { id: userId } = (
    await app.inject({
      method: "POST",
      url: "/api/v1/users",
      headers: { "x-owner-token": ownerToken },
      payload: { name: "أحمد", role: "cashier", pin: "1234" },
    })
  ).json() as { id: number };

  const { code } = (
    await app.inject({
      method: "POST",
      url: "/api/v1/pairing-codes",
      headers: { "x-owner-token": ownerToken },
      payload: { kind: "cashier_pc" },
    })
  ).json() as { code: string };
  const { token: deviceToken } = (
    await app.inject({
      method: "POST",
      url: "/api/v1/devices/pair",
      payload: { code, name: "الكاشير", lan_key: lanKey },
    })
  ).json() as { token: string };
  const { session_token: sessionToken } = (
    await app.inject({
      method: "POST",
      url: "/api/v1/auth/login",
      headers: { "x-device-token": deviceToken },
      payload: { user_id: userId, pin: "1234" },
    })
  ).json() as { session_token: string };

  return { app, db, ownerToken, userId, headers: {
    "x-device-token": deviceToken,
    "x-session-token": sessionToken,
  } };
}

describe("cashier expense permission", () => {
  it("allows ordinary shop expenses, rejects main, and follows live permissions", async () => {
    const { app, db, ownerToken, userId, headers } = await make();
    db.prepare("UPDATE settings SET value='1' WHERE key='auth_enforced'").run();
    const categoryId = (
      db.prepare("SELECT id FROM expense_categories WHERE name='كهرباء'").get() as { id: number }
    ).id;
    const post = (account: string) =>
      app.inject({
        method: "POST",
        url: "/api/v1/accounts/expenses",
        headers,
        payload: { account, category_id: categoryId, amount: 100 },
      });

    expect((await post("shop")).statusCode).toBe(201);
    expect((await post("main")).statusCode).toBe(403);

    const replaced = await app.inject({
      method: "PUT",
      url: `/api/v1/users/${userId}/permissions`,
      headers: { "x-owner-token": ownerToken },
      payload: { permissions: ["action.sale.create"] },
    });
    expect(replaced.statusCode).toBe(200);
    expect((await post("shop")).statusCode).toBe(403);

    await app.close();
    db.close();
  });
});
