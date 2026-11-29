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

const GRANTED = [
  "page.purchases",
  "page.suppliers",
  "page.repairs",
  "action.supplier.manage",
  "tab.suppliers.account",
  "action.settings.manage",
  "action.print.test",
  "action.print.preview",
];

describe("flexible permissions bridge — six pages, auth_enforced still 0", () => {
  it("يسمح بالمسارات المستخدمة ويمنعها بصلاحية ناقصة، ويبقي مسارات المالك للمالك", async () => {
    const { app, db, ownerToken, userId, headers } = await make();
    expect(
      (db.prepare("SELECT value FROM settings WHERE key='auth_enforced'").get() as { value: string }).value,
    ).toBe("0");

    const grant = await app.inject({
      method: "PUT",
      url: `/api/v1/users/${userId}/permissions`,
      headers: { "x-owner-token": ownerToken },
      payload: { permissions: GRANTED },
    });
    expect(grant.statusCode).toBe(200);

    expect((await app.inject({ method: "GET", url: "/api/v1/purchases?page=1&page_size=10", headers })).statusCode).toBe(200);
    expect((await app.inject({ method: "GET", url: "/api/v1/suppliers", headers })).statusCode).toBe(200);
    expect((await app.inject({ method: "GET", url: "/api/v1/repairs?page=1&page_size=10", headers })).statusCode).toBe(200);

    const supplier = await app.inject({
      method: "POST",
      url: "/api/v1/suppliers",
      headers,
      payload: { name: "مورد الصلاحية" },
    });
    expect(supplier.statusCode).toBe(201);
    const { id: supplierId } = supplier.json() as { id: number };

    const statement = await app.inject({
      method: "GET",
      url: `/api/v1/suppliers/${supplierId}/statement`,
      headers,
    });
    expect(statement.statusCode).toBe(200);

    const settings = await app.inject({
      method: "PUT",
      url: "/api/v1/settings",
      headers,
      payload: { shop_name: "ورشة الصلاحية" },
    });
    expect(settings.statusCode).toBe(200);

    // مسارات المالك لم تدخل الجسر: جلسة الموظف مرفوضة حتى مع صلاحيات مطابقة.
    const users = await app.inject({ method: "GET", url: "/api/v1/users", headers });
    expect(users.statusCode).toBe(403);
    expect(users.json().code).toBe("OWNER_REQUIRED");
    const revoke = await app.inject({
      method: "PUT",
      url: `/api/v1/users/${userId}/permissions`,
      headers: { "x-owner-token": ownerToken },
      payload: { permissions: GRANTED.filter((p) => p !== "tab.suppliers.account") },
    });
    expect(revoke.statusCode).toBe(200);
    const denied = await app.inject({
      method: "GET",
      url: `/api/v1/suppliers/${supplierId}/statement`,
      headers,
    });
    expect(denied.statusCode).toBe(403);
    expect(denied.json().code).toBe("PERMISSION_REQUIRED");

    await app.close();
    db.close();
  });
});
