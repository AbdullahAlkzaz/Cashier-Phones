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
      payload: { secret: "1234" },
    })
  ).json() as { session_token: string };

  return {
    app,
    userId,
    ownerToken,
    headers: {
      "x-device-token": deviceToken,
      "x-session-token": sessionToken,
    },
  };
}

async function grant(
  app: Awaited<ReturnType<typeof buildApp>>,
  ownerToken: string,
  userId: number,
  permissions: string[],
) {
  const response = await app.inject({
    method: "PUT",
    url: `/api/v1/users/${userId}/permissions`,
    headers: { "x-owner-token": ownerToken },
    payload: { permissions },
  });
  expect(response.statusCode).toBe(200);
}

describe("accounts debts and financial position routes", () => {
  it("lets a staff session open the debts tab but hides supplier balances without tab.suppliers.account", async () => {
    const { app, userId, ownerToken, headers } = await make();
    await grant(app, ownerToken, userId, ["page.accounts", "tab.accounts.debts"]);

    const deniedOwner = await app.inject({ method: "GET", url: "/api/v1/accounts/debts" });
    expect(deniedOwner.statusCode).toBe(403);

    const withoutSuppliers = await app.inject({
      method: "GET",
      url: "/api/v1/accounts/debts",
      headers,
    });
    expect(withoutSuppliers.statusCode).toBe(200);
    expect(withoutSuppliers.json()).toMatchObject({
      suppliers: [],
      suppliers_visible: false,
      totals: { payables: 0 },
    });

    await grant(app, ownerToken, userId, [
      "page.accounts",
      "tab.accounts.debts",
      "tab.suppliers.account",
    ]);
    const withSuppliers = await app.inject({
      method: "GET",
      url: "/api/v1/accounts/debts",
      headers,
    });
    expect(withSuppliers.statusCode).toBe(200);
    expect(withSuppliers.json().suppliers_visible).toBe(true);
    await app.close();
  });

  it("keeps the financial position owner-only until the reports permission is bridged", async () => {
    const { app, userId, ownerToken, headers } = await make();
    await grant(app, ownerToken, userId, ["page.accounts", "view.cost"]);
    const staff = await app.inject({
      method: "GET",
      url: "/api/v1/accounts/financial-position",
      headers,
    });
    expect(staff.statusCode).toBe(403);

    const owner = await app.inject({
      method: "GET",
      url: "/api/v1/accounts/financial-position",
      headers: { "x-owner-token": ownerToken },
    });
    expect(owner.statusCode).toBe(200);
    expect(owner.json()).toMatchObject({
      cash: expect.any(Number),
      stock_cost: expect.any(Number),
      receivables: expect.any(Number),
      payables: expect.any(Number),
      net: expect.any(Number),
    });
    await app.close();
  });

  it("returns payment method balances only to the owner and adds the main safe only when asked", async () => {
    const { app, ownerToken, headers } = await make();

    const staff = await app.inject({
      method: "GET",
      url: "/api/v1/accounts/payment-methods?unit=shop&include_main=1",
      headers,
    });
    expect(staff.statusCode).toBe(200);
    const staffCodes = (staff.json() as Array<{ code: string }>).map((row) => row.code);
    expect(staffCodes).toContain("shop");
    expect(staffCodes).not.toContain("main");
    expect(staffCodes).not.toContain("services");
    for (const row of staff.json() as Array<Record<string, unknown>>)
      expect(row).not.toHaveProperty("balance");

    const owner = await app.inject({
      method: "GET",
      url: "/api/v1/accounts/payment-methods?unit=shop&include_main=1",
      headers: { "x-owner-token": ownerToken },
    });
    expect(owner.statusCode).toBe(200);
    const ownerRows = owner.json() as Array<{ code: string; balance?: number }>;
    expect(ownerRows.map((row) => row.code)).toContain("main");
    expect(ownerRows.find((row) => row.code === "shop")).toHaveProperty("balance");
    await app.close();
  });
});
