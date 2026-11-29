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
    db,
    ownerToken,
    userId,
    headers: {
      "x-device-token": deviceToken,
      "x-session-token": sessionToken,
    },
  };
}

describe("inventory flexible permissions bridge", () => {
  it("يسمح بمسارات المخزون والمرتجعات بالصلاحية مع بقاء auth_enforced = 0", async () => {
    const { app, db, ownerToken, userId, headers } = await make();
    expect(
      (db.prepare("SELECT value FROM settings WHERE key='auth_enforced'").get() as { value: string }).value,
    ).toBe("0");

    const grant = await app.inject({
      method: "PUT",
      url: `/api/v1/users/${userId}/permissions`,
      headers: { "x-owner-token": ownerToken },
      payload: {
        permissions: [
          "action.category.manage",
          "action.product.manage",
          "view.cost",
          "page.purchases",
          "action.purchase.return",
        ],
      },
    });
    expect(grant.statusCode).toBe(200);

    const category = await app.inject({
      method: "POST",
      url: "/api/v1/categories",
      headers,
      payload: { name: "قطع غيار" },
    });
    expect(category.statusCode).toBe(201);

    const product = await app.inject({
      method: "POST",
      url: "/api/v1/products",
      headers,
      payload: { name: "منتج", cost_price: 100, sale_price: 200 },
    });
    expect(product.statusCode).toBe(201);
    const { id: productId } = product.json() as { id: number };

    const edited = await app.inject({
      method: "PATCH",
      url: `/api/v1/products/${productId}`,
      headers,
      payload: { sale_price: 250 },
    });
    expect(edited.statusCode).toBe(200);

    const returns = await app.inject({
      method: "GET",
      url: "/api/v1/purchase-returns?page=1&page_size=10",
      headers,
    });
    expect(returns.statusCode).toBe(200);

    const revoke = await app.inject({
      method: "PUT",
      url: `/api/v1/users/${userId}/permissions`,
      headers: { "x-owner-token": ownerToken },
      payload: { permissions: ["action.sale.create"] },
    });
    expect(revoke.statusCode).toBe(200);
    const denied = await app.inject({
      method: "POST",
      url: "/api/v1/categories",
      headers,
      payload: { name: "تصنيف ممنوع" },
    });
    expect(denied.statusCode).toBe(403);
    expect(denied.json().code).toBe("PERMISSION_REQUIRED");

    const legacyOwner = await app.inject({
      method: "POST",
      url: "/api/v1/categories",
      headers: { "x-owner-token": ownerToken },
      payload: { name: "تصنيف المالك" },
    });
    expect(legacyOwner.statusCode).toBe(201);

    await app.close();
    db.close();
  });
});
