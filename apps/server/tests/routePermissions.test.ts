import { describe, expect, it } from "vitest";
import type { FastifyRequest } from "fastify";
import { DEFAULT_TEMPLATES, PERMISSION_CATALOG } from "@cashier/shared";
import { buildApp } from "../src/app.js";
import { OwnerSessions } from "../src/auth/ownerSession.js";
import { RequestContext, createRequirePermission } from "../src/auth/requestContext.js";
import { DevicesService } from "../src/services/devicesService.js";
import { UserSessions } from "../src/services/userSessionsService.js";
import {
  PUBLIC,
  isRoutePermission,
  routeRegistry,
} from "../src/auth/routePermissions.js";
import { freshDb } from "../src/testUtils.js";

describe("route permission metadata", () => {
  it("gives every live route an explicit permission or public entry", async () => {
    const db = freshDb();
    const app = await buildApp({ db });
    const routes = routeRegistry(app);
    expect(routes.length).toBeGreaterThan(0);
    for (const route of routes) {
      expect(
        route.permission,
        `${route.method} ${route.url} has no permission metadata`,
      ).toBeDefined();
      expect(
        isRoutePermission(route.permission),
        `${route.method} ${route.url} has invalid metadata`,
      ).toBe(true);
    }
    const keys = new Set(routes.map((route) => `${route.method} ${route.url}`));
    expect(keys.has("POST /api/v1/users/:id/apply-template")).toBe(true);
    expect(keys.has("PUT /api/v1/users/:id/permissions")).toBe(true);
    expect(keys.has("GET /api/v1/permissions/catalog")).toBe(true);
    expect(keys.has("OPTIONS *") || keys.has("OPTIONS /*")).toBe(true);
    const head = routes.find(
      (route) => route.method === "HEAD" && route.url === "/api/v1/sales",
    );
    const get = routes.find(
      (route) => route.method === "GET" && route.url === "/api/v1/sales",
    );
    expect(head?.permission).toBe(get?.permission);
    await app.close();
    db.close();
  });

  it("marks public allowlist routes explicitly", async () => {
    const db = freshDb();
    const app = await buildApp({ db });
    const byKey = new Map(
      routeRegistry(app).map((route) => [`${route.method} ${route.url}`, route.permission]),
    );
    expect(byKey.get("GET /api/v1/health")).toBe(PUBLIC);
    expect(byKey.get("GET /api/v1/server-info")).toBe(PUBLIC);
    expect(byKey.get("GET /api/v1/connection-info")).toBe(PUBLIC);
    expect(byKey.get("POST /api/v1/devices/pair")).toBe(PUBLIC);
    expect(byKey.get("GET /api/v1/settings/remote-url")).toBe("action.security.manage");
    expect(byKey.get("PUT /api/v1/settings/remote-url")).toBe("action.security.manage");
    expect(byKey.has("GET /api/v1/auth/users")).toBe(false);
    expect(PERMISSION_CATALOG).not.toContain("action.self.changePin");
    expect(DEFAULT_TEMPLATES.cashier).not.toContain("action.self.changePin");
    expect(DEFAULT_TEMPLATES.technician).not.toContain("action.self.changePin");
    await app.close();
    db.close();
  });

  it("keeps purchases OFF and print/expense routes explicitly classified", async () => {
    const db = freshDb();
    const app = await buildApp({ db });
    const byKey = new Map(
      routeRegistry(app).map((route) => [`${route.method} ${route.url}`, route.permission]),
    );
    const cashier = new Set<string>(DEFAULT_TEMPLATES.cashier);
    const technician = new Set<string>(DEFAULT_TEMPLATES.technician);

    expect(cashier.has("page.purchases")).toBe(false);
    expect([...cashier].some((permission) => permission.startsWith("action.purchase."))).toBe(false);
    expect(byKey.get("POST /api/v1/purchases")).toBe("action.purchase.create");

    expect(cashier.has("action.expense.create")).toBe(true);
    expect(byKey.get("POST /api/v1/accounts/expenses")).toBe("action.expense.create");
    expect(byKey.get("GET /api/v1/accounts/my-expenses")).toBe("action.expense.create");
    for (const method of ["POST", "GET", "PUT", "DELETE"])
      expect(byKey.get(`${method} /api/v1/accounts/expenses/:id/image`)).toBe("action.expense.create");
    expect(cashier.has("action.safe.count")).toBe(false);

    expect(cashier.has("action.print.repair")).toBe(true);
    expect(technician.has("action.print.repair")).toBe(true);
    expect(byKey.get("POST /api/v1/print/repairs/:id/sticker")).toBe("action.print.repair");
    for (const permission of ["action.print.test", "action.print.calibrate", "action.print.preview"])
      expect(cashier.has(permission)).toBe(false);
    expect(byKey.get("POST /api/v1/print/test")).toBe("action.print.test");
    expect(byKey.get("POST /api/v1/print/preview/receipt")).toBe("action.print.preview");

    await app.close();
    db.close();
  });

  it("makes print test/calibration/preview owner-only once auth is enforced", async () => {
    const db = freshDb();
    const sessions = new OwnerSessions(() => 1_000_000);
    const app = await buildApp({ db, sessions });
    db.prepare("UPDATE settings SET value='1' WHERE key='auth_enforced'").run();
    const token = sessions.create().token;
    const paths = [
      "/api/v1/print/test",
      "/api/v1/print/label-test",
      "/api/v1/print/label-calibrate",
      "/api/v1/print/preview/receipt",
      "/api/v1/print/preview/sticker",
    ];

    for (const url of paths) {
      const denied = await app.inject({ method: "POST", url });
      expect(denied.statusCode, `${url} without a session`).toBe(401);
    }
    const allowed = await app.inject({
      method: "POST",
      url: "/api/v1/print/preview/receipt",
      headers: { "x-owner-token": token },
    });
    expect(allowed.statusCode).not.toBe(403);

    await app.close();
    db.close();
  });

  it("is a no-op while auth_enforced = 0", async () => {
    const db = freshDb();
    const context = new RequestContext({
      db,
      ownerSessions: new OwnerSessions(),
      staffSessions: new UserSessions(db),
      devices: new DevicesService(db),
      isLoopback: () => true,
      hasLocalToken: () => false,
    });
    const requirePermission = createRequirePermission(context);
    await expect(requirePermission({} as FastifyRequest)).resolves.toBeUndefined();
    db.close();
  });
});
