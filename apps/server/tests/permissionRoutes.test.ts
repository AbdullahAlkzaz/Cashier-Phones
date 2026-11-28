import { describe, expect, it } from "vitest";
import { OWNER_ONLY } from "@cashier/shared";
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
  const { token: ownerToken } = (
    await app.inject({
      method: "POST",
      url: "/api/v1/owner/unlock",
      payload: { password: "supersecret1" },
    })
  ).json() as { token: string };
  expect(setup.statusCode).toBe(201);
  return { app, db, ownerToken };
}

async function createUser(app: Awaited<ReturnType<typeof buildApp>>, ownerToken: string) {
  const response = await app.inject({
    method: "POST",
    url: "/api/v1/users",
    headers: { "x-owner-token": ownerToken },
    payload: { name: "أحمد", role: "cashier", pin: "1234" },
  });
  expect(response.statusCode).toBe(201);
  return response.json() as { id: number };
}

describe("permission routes", () => {
  it("requires an owner token for every permission route", async () => {
    const { app, ownerToken } = await make();
    const user = await createUser(app, ownerToken);
    const cases = [
      { method: "GET" as const, url: `/api/v1/users/${user.id}/permissions` },
      {
        method: "PUT" as const,
        url: `/api/v1/users/${user.id}/permissions`,
        payload: { permissions: ["action.sale.create"] },
      },
      { method: "POST" as const, url: `/api/v1/users/${user.id}/apply-template` },
      { method: "GET" as const, url: "/api/v1/permissions/catalog" },
    ];
    for (const item of cases)
      expect((await app.inject(item)).statusCode, `${item.method} ${item.url}`).toBe(403);
    await app.close();
  });

  it("copies the cashier template at creation and reads it back", async () => {
    const { app, ownerToken } = await make();
    const user = await createUser(app, ownerToken);
    const response = await app.inject({
      method: "GET",
      url: `/api/v1/users/${user.id}/permissions`,
      headers: { "x-owner-token": ownerToken },
    });
    expect(response.statusCode).toBe(200);
    const body = response.json() as { user_id: number; permissions: string[] };
    expect(body.user_id).toBe(user.id);
    expect(body.permissions).toContain("action.sale.create");
    expect(body.permissions).toContain("view.repairs.all");
    expect(body.permissions).not.toContain("view.cost");
    expect(body.permissions).not.toContain("action.user.manage");
    await app.close();
  });

  it("replaces permissions, rejects unknown and owner-only names, and audits changes", async () => {
    const { app, db, ownerToken } = await make();
    const user = await createUser(app, ownerToken);
    const put = (permissions: string[]) =>
      app.inject({
        method: "PUT",
        url: `/api/v1/users/${user.id}/permissions`,
        headers: { "x-owner-token": ownerToken },
        payload: { permissions },
      });

    const ok = await put(["action.sale.create", "action.sale.create", "view.repairs.all"]);
    expect(ok.statusCode).toBe(200);
    expect((ok.json() as { permissions: string[] }).permissions).toEqual([
      "action.sale.create",
      "view.repairs.all",
    ]);
    expect((await put(["made.up.permission"])).statusCode).toBe(400);
    expect((await put(["made.up.permission"])).json()).toMatchObject({
      code: "UNKNOWN_PERMISSION",
      fields: [{ path: "permissions" }],
    });
    for (const permission of OWNER_ONLY) {
      const denied = await put([permission]);
      expect(denied.statusCode).toBe(400);
      expect(denied.json()).toMatchObject({ code: "OWNER_ONLY_PERMISSION" });
    }
    const ownerOnlyRows = db
      .prepare(
        `SELECT COUNT(*) n FROM user_permissions WHERE permission IN (${OWNER_ONLY.map(() => "?").join(",")})`,
      )
      .get(...OWNER_ONLY) as { n: number };
    expect(ownerOnlyRows.n).toBe(0);
    const actions = (
      db.prepare("SELECT action FROM audit_log").all() as { action: string }[]
    ).map((row) => row.action);
    expect(actions).toContain("permissions.updated");
    await app.close();
  });

  it("changing role never changes permissions; applying the template is explicit", async () => {
    const { app, db, ownerToken } = await make();
    const user = await createUser(app, ownerToken);
    await app.inject({
      method: "PATCH",
      url: `/api/v1/users/${user.id}`,
      headers: { "x-owner-token": ownerToken },
      payload: { role: "technician" },
    });
    const afterRole = await app.inject({
      method: "GET",
      url: `/api/v1/users/${user.id}/permissions`,
      headers: { "x-owner-token": ownerToken },
    });
    expect((afterRole.json() as { permissions: string[] }).permissions).toContain(
      "action.sale.create",
    );

    const applied = await app.inject({
      method: "POST",
      url: `/api/v1/users/${user.id}/apply-template`,
      headers: { "x-owner-token": ownerToken },
    });
    expect(applied.statusCode).toBe(200);
    const body = applied.json() as { permissions: string[] };
    expect(body.permissions).toContain("action.repair.work");
    expect(body.permissions).not.toContain("action.sale.create");
    expect(body.permissions).not.toContain("view.repairs.all");
    expect(
      (
        db
          .prepare("SELECT action FROM audit_log WHERE action='permissions.template_applied'")
          .get() as { action: string } | undefined
      )?.action,
    ).toBe("permissions.template_applied");
    await app.close();
  });

  it("lists active and disabled users only for the owner", async () => {
    const { app, ownerToken } = await make();
    const user = await createUser(app, ownerToken);
    await app.inject({
      method: "PATCH",
      url: `/api/v1/users/${user.id}`,
      headers: { "x-owner-token": ownerToken },
      payload: { is_active: false },
    });

    expect((await app.inject({ url: "/api/v1/users" })).statusCode).toBe(403);
    const response = await app.inject({
      url: "/api/v1/users",
      headers: { "x-owner-token": ownerToken },
    });
    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual([
      { id: user.id, name: "أحمد", role: "cashier", is_active: false },
    ]);
    await app.close();
  });

  it("saves auto_lock_minutes only for the owner and validates the range", async () => {
    const { app, ownerToken } = await make();
    expect(
      (
        await app.inject({
          method: "PUT",
          url: "/api/v1/settings/auto-lock",
          payload: { auto_lock_minutes: 20 },
        })
      ).statusCode,
    ).toBe(403);
    expect(
      (
        await app.inject({
          method: "PUT",
          url: "/api/v1/settings/auto-lock",
          headers: { "x-owner-token": ownerToken },
          payload: { auto_lock_minutes: -1 },
        })
      ).statusCode,
    ).toBe(400);
    const saved = await app.inject({
      method: "PUT",
      url: "/api/v1/settings/auto-lock",
      headers: { "x-owner-token": ownerToken },
      payload: { auto_lock_minutes: 0 },
    });
    expect(saved.statusCode).toBe(200);
    expect(saved.json()).toEqual({ auto_lock_minutes: 0 });
    expect(
      (
        await app.inject({
          url: "/api/v1/auth/me",
          headers: { "x-owner-token": ownerToken },
        })
      ).json() as { auto_lock_minutes: number },
    ).toMatchObject({ auto_lock_minutes: 0 });
    await app.close();
  });

  it("returns the catalog with only the five OWNER_ONLY names", async () => {
    const { app, ownerToken } = await make();
    const response = await app.inject({
      method: "GET",
      url: "/api/v1/permissions/catalog",
      headers: { "x-owner-token": ownerToken },
    });
    expect(response.statusCode).toBe(200);
    const body = response.json() as { owner_only: string[]; permissions: string[] };
    expect([...body.owner_only].sort()).toEqual([...OWNER_ONLY].sort());
    expect(body.permissions).toContain("view.repairs.all");
    await app.close();
  });
});
