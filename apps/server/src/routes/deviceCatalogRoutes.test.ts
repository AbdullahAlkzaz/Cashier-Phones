import { afterEach, describe, expect, test } from "vitest";
import { buildApp } from "../app.js";
import { freshDb } from "../testUtils.js";
import { syncBundledDeviceCatalog } from "../services/deviceCatalogSync.js";
import { permissionForRoute } from "../auth/routePermissions.js";

const LOCAL_TOKEN = "a".repeat(64);

describe("device catalog search endpoint", () => {
  const apps: Array<Awaited<ReturnType<typeof buildApp>>> = [];
  afterEach(async () => {
    await Promise.all(apps.splice(0).map((a) => a.close()));
  });

  test("route is mapped to page.repairs permission", () => {
    expect(permissionForRoute("GET", "/api/v1/device-catalog/search")).toBe("page.repairs");
  });

  test("returns English results, respects type/limit, and hides inactive models", async () => {
    const db = freshDb();
    syncBundledDeviceCatalog(db);
    db.prepare("UPDATE device_models SET is_active = 0 WHERE name_norm = 'iphone 15 pro'").run();

    const app = await buildApp({ db, localSetupToken: LOCAL_TOKEN, dataDir: ":memory:" });
    apps.push(app);

    const setup = await app.inject({
      method: "POST",
      url: "/api/v1/setup",
      payload: { password: "owner-pass-123", shop_name: "متجر" },
    });
    expect(setup.statusCode).toBe(201);

    const login = await app.inject({
      method: "POST",
      url: "/api/v1/auth/login",
      headers: { "x-cashier-local-token": LOCAL_TOKEN },
      payload: { secret: "owner-pass-123" },
    });
    expect(login.statusCode).toBe(200);
    const ownerToken = (login.json() as { owner_token: string }).owner_token;
    const headers = { "x-cashier-local-token": LOCAL_TOKEN, "x-owner-token": ownerToken };

    const res = await app.inject({
      method: "GET",
      url: "/api/v1/device-catalog/search?q=iphone%2015&limit=5",
      headers,
    });
    expect(res.statusCode).toBe(200);
    const body = res.json() as { items: Array<{ model_id: number; brand: string; model: string; device_type: string; release_year: number | null; label: string }> };
    expect(Array.isArray(body.items)).toBe(true);
    expect(body.items.length).toBeGreaterThan(0);
    expect(body.items.length).toBeLessThanOrEqual(5);
    expect(body.items.some((i) => i.model === "iPhone 15 Pro")).toBe(false);
    expect(body.items.some((i) => i.brand === "Apple")).toBe(true);
    for (const item of body.items) {
      expect(item.label).toBe(`${item.brand} ${item.model}`);
      expect(typeof item.model_id).toBe("number");
    }

    const tablet = await app.inject({
      method: "GET",
      url: "/api/v1/device-catalog/search?q=tab&type=tablet&limit=10",
      headers,
    });
    expect(tablet.statusCode).toBe(200);
    const tabletBody = tablet.json() as { items: Array<{ device_type: string }> };
    expect(tabletBody.items.length).toBeGreaterThan(0);
    expect(tabletBody.items.every((i) => i.device_type === "tablet")).toBe(true);
  });

  test("rejects invalid type with validation error shape", async () => {
    const db = freshDb();
    syncBundledDeviceCatalog(db);
    const app = await buildApp({ db, localSetupToken: LOCAL_TOKEN, dataDir: ":memory:" });
    apps.push(app);
    await app.inject({ method: "POST", url: "/api/v1/setup", payload: { password: "owner-pass-123", shop_name: "متجر" } });
    const login = await app.inject({ method: "POST", url: "/api/v1/auth/login", headers: { "x-cashier-local-token": LOCAL_TOKEN }, payload: { secret: "owner-pass-123" } });
    const ownerToken = (login.json() as { owner_token: string }).owner_token;
    const headers = { "x-cashier-local-token": LOCAL_TOKEN, "x-owner-token": ownerToken };

    const res = await app.inject({
      method: "GET",
      url: "/api/v1/device-catalog/search?type=laptop",
      headers,
    });
    expect(res.statusCode).toBe(400);
    const body = res.json() as { code: string; message_ar: string };
    expect(body.code).toBe("VALIDATION");
    expect(typeof body.message_ar).toBe("string");
  });
});
