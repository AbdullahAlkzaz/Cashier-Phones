import { afterEach, describe, expect, test } from "vitest";
import { buildApp } from "../app.js";
import { freshDb } from "../testUtils.js";
import * as authService from "../services/authService.js";

const LOCAL_TOKEN = "a".repeat(64);

async function makeApp(options?: { withLocalToken?: boolean }) {
  const db = freshDb();
  const app = await buildApp({
    db,
    localSetupToken: options?.withLocalToken === false ? undefined : LOCAL_TOKEN,
    dataDir: ":memory:",
  });
  return { db, app };
}

async function setupOwner(app: Awaited<ReturnType<typeof makeApp>>["app"]) {
  const res = await app.inject({
    method: "POST",
    url: "/api/v1/setup",
    payload: { password: "owner-pass-123", shop_name: "متجر" },
  });
  expect(res.statusCode).toBe(201);
  return res.json() as { recovery_code: string; lan_access_key: string };
}

async function loginOwner(app: Awaited<ReturnType<typeof makeApp>>["app"], password: string) {
  const res = await app.inject({
    method: "POST",
    url: "/api/v1/auth/login",
    headers: { "x-cashier-local-token": LOCAL_TOKEN },
    payload: { secret: password },
  });
  expect(res.statusCode).toBe(200);
  return res.json() as { session_token: string; owner_token?: string };
}

async function createPairingCode(
  app: Awaited<ReturnType<typeof makeApp>>["app"],
  ownerToken: string,
  kind: "cashier_pc" | "repair_pc" | "mobile" = "mobile",
) {
  const res = await app.inject({
    method: "POST",
    url: "/api/v1/pairing-codes",
    headers: {
      "x-cashier-local-token": LOCAL_TOKEN,
      "x-owner-token": ownerToken,
    },
    payload: { kind },
  });
  expect(res.statusCode).toBe(201);
  return res.json() as { code: string; expires_in: number; expires_at: string; kind: string };
}

function pairBody(code: string, name = "جهاز اختبار") {
  return { code, name };
}

describe("phase 0 contract: pairing and device auth", () => {
  const apps: Array<Awaited<ReturnType<typeof makeApp>>["app"]> = [];
  afterEach(async () => {
    await Promise.all(apps.splice(0).map((app) => app.close()));
  });

  test("/devices/pair accepts a valid one-time code and returns device token once", async () => {
    const ctx = await makeApp();
    apps.push(ctx.app);
    const setup = await setupOwner(ctx.app);
    const owner = await loginOwner(ctx.app, "owner-pass-123");
    const pairing = await createPairingCode(ctx.app, owner.owner_token!, "mobile");

    const res = await ctx.app.inject({
      method: "POST",
      url: "/api/v1/devices/pair",
      payload: pairBody(pairing.code),
    });

    expect(res.statusCode).toBe(201);
    const body = res.json() as Record<string, unknown>;
    expect(body.device_id).toEqual(expect.any(Number));
    expect(body.kind).toBe("mobile");
    expect(body.name).toBe("جهاز اختبار");
    expect(typeof body.token).toBe("string");
    expect((body.token as string).length).toBeGreaterThanOrEqual(32);
    expect(body.server).toMatchObject({ server_id: expect.any(String), name: "متجر" });
    // raw token is returned once; no other secret fields
    expect(body).not.toHaveProperty("token_hash");
    expect(setup.lan_access_key).toEqual(expect.any(String));
  });

  test("/devices/pair rejects an expired code", async () => {
    const fixedNow = Date.now() + 10_000;
    const db = freshDb();
    const timed = await buildApp({
      db,
      localSetupToken: LOCAL_TOKEN,
      dataDir: ":memory:",
      authClock: () => fixedNow,
    });
    apps.push(timed);
    const setupRes = await timed.inject({
      method: "POST",
      url: "/api/v1/setup",
      payload: { password: "owner-pass-123", shop_name: "متجر" },
    });
    expect(setupRes.statusCode).toBe(201);
    const loginRes = await timed.inject({
      method: "POST",
      url: "/api/v1/auth/login",
      headers: { "x-cashier-local-token": LOCAL_TOKEN },
      payload: { secret: "owner-pass-123" },
    });
    const owner = loginRes.json() as { owner_token: string };
    const pairing = await createPairingCode(timed, owner.owner_token, "mobile");

    // Same DB, clock moved past 5-minute pairing TTL.
    const expiredApp = await buildApp({
      db,
      localSetupToken: LOCAL_TOKEN,
      dataDir: ":memory:",
      authClock: () => fixedNow + 5 * 60 * 1000 + 1,
    });
    apps.push(expiredApp);

    const res = await expiredApp.inject({
      method: "POST",
      url: "/api/v1/devices/pair",
      payload: pairBody(pairing.code),
    });
    expect(res.statusCode).toBe(400);
    expect(res.json()).toMatchObject({ code: "PAIRING_CODE_EXPIRED" });
  });

  test("/devices/pair rejects a consumed code (one-time use)", async () => {
    const ctx = await makeApp();
    apps.push(ctx.app);
    await setupOwner(ctx.app);
    const owner = await loginOwner(ctx.app, "owner-pass-123");
    const pairing = await createPairingCode(ctx.app, owner.owner_token!, "mobile");

    const first = await ctx.app.inject({
      method: "POST",
      url: "/api/v1/devices/pair",
      payload: pairBody(pairing.code),
    });
    expect(first.statusCode).toBe(201);

    const second = await ctx.app.inject({
      method: "POST",
      url: "/api/v1/devices/pair",
      payload: pairBody(pairing.code),
    });
    expect(second.statusCode).toBe(400);
    expect(second.json()).toMatchObject({ code: "BAD_PAIRING_CODE" });
  });

  test("/devices/pair rate-limits repeated wrong codes (lock after budget)", async () => {
    const ctx = await makeApp();
    apps.push(ctx.app);
    await setupOwner(ctx.app);

    let lastStatus = 0;
    let lastCode = "";
    for (let i = 0; i < 6; i++) {
      const res = await ctx.app.inject({
        method: "POST",
        url: "/api/v1/devices/pair",
        payload: pairBody("000000", `جهاز ${i}`),
      });
      lastStatus = res.statusCode;
      lastCode = (res.json() as { code?: string }).code ?? "";
    }

    // Current contract: bad code attempts eventually trigger lock.
    expect([400, 429]).toContain(lastStatus);
    expect(["BAD_PAIRING_CODE", "LOCKED"]).toContain(lastCode);

    const afterLock = await ctx.app.inject({
      method: "POST",
      url: "/api/v1/devices/pair",
      payload: pairBody("000000", "جهاز لاحق"),
    });
    expect(afterLock.statusCode).toBe(429);
    expect(afterLock.json()).toMatchObject({ code: "LOCKED" });
  });

  test("device is identified by x-device-token; /connection-info requires a known paired device", async () => {
    const ctx = await makeApp();
    apps.push(ctx.app);
    await setupOwner(ctx.app);
    const owner = await loginOwner(ctx.app, "owner-pass-123");
    const pairing = await createPairingCode(ctx.app, owner.owner_token!, "mobile");
    const paired = await ctx.app.inject({
      method: "POST",
      url: "/api/v1/devices/pair",
      payload: pairBody(pairing.code),
    });
    const token = (paired.json() as { token: string }).token;

    const ok = await ctx.app.inject({
      method: "GET",
      url: "/api/v1/connection-info",
      headers: { "x-device-token": token },
    });
    expect(ok.statusCode).toBe(200);
    expect(ok.json()).toMatchObject({ server_id: expect.any(String), name: "متجر" });

    const bad = await ctx.app.inject({
      method: "GET",
      url: "/api/v1/connection-info",
      headers: { "x-device-token": "f".repeat(64) },
    });
    expect(bad.statusCode).toBe(401);
    expect(bad.json()).toMatchObject({ code: "DEVICE_TOKEN_INVALID" });
  });

  test("revoked device token is rejected", async () => {
    const ctx = await makeApp();
    apps.push(ctx.app);
    await setupOwner(ctx.app);
    const owner = await loginOwner(ctx.app, "owner-pass-123");
    const pairing = await createPairingCode(ctx.app, owner.owner_token!, "mobile");
    const paired = await ctx.app.inject({
      method: "POST",
      url: "/api/v1/devices/pair",
      payload: pairBody(pairing.code),
    });
    const body = paired.json() as { token: string; device_id: number };

    const revoked = await ctx.app.inject({
      method: "POST",
      url: `/api/v1/devices/${body.device_id}/revoke`,
      headers: {
        "x-cashier-local-token": LOCAL_TOKEN,
        "x-owner-token": owner.owner_token!,
      },
    });
    expect(revoked.statusCode).toBe(200);

    const after = await ctx.app.inject({
      method: "GET",
      url: "/api/v1/connection-info",
      headers: { "x-device-token": body.token },
    });
    expect(after.statusCode).toBe(401);
    expect(after.json()).toMatchObject({ code: "DEVICE_REVOKED" });
  });

  test("ensureLocal: x-cashier-local-token resolves/creates a local cashier device", async () => {
    const ctx = await makeApp();
    apps.push(ctx.app);
    await setupOwner(ctx.app);

    const first = await ctx.app.inject({
      method: "GET",
      url: "/api/v1/auth/me",
      headers: { "x-cashier-local-token": LOCAL_TOKEN },
    });
    expect(first.statusCode).toBe(200);
    const firstBody = first.json() as { device: { kind: string; name: string } | null };
    expect(firstBody.device).toMatchObject({ kind: "cashier_pc", name: "كاشير" });

    const second = await ctx.app.inject({
      method: "GET",
      url: "/api/v1/auth/me",
      headers: { "x-cashier-local-token": LOCAL_TOKEN },
    });
    expect(second.statusCode).toBe(200);
    const secondBody = second.json() as { device: { id: number } | null };
    expect(secondBody.device?.id).toBe((firstBody.device as { id: number } | null)?.id);
  });

  test("NO_CREDENTIAL_PATHS: /devices/pair is reachable without device token or LAN key (code is validated by handler)", async () => {
    const ctx = await makeApp();
    apps.push(ctx.app);
    await setupOwner(ctx.app);

    const res = await ctx.app.inject({
      method: "POST",
      url: "/api/v1/devices/pair",
      payload: pairBody("123456"),
      // no x-device-token, no x-access-key
    });
    // It reached handler (not blocked by LAN credential guard as badLanKey/lanKeyScope).
    expect(res.statusCode).toBe(400);
    expect(res.json()).toMatchObject({ code: "BAD_PAIRING_CODE" });
  });

  test("LAN_KEY_PRE_PAIR_PATHS: LAN key allows only pre-pair reads; other routes need paired device/session", async () => {
    const ctx = await makeApp();
    apps.push(ctx.app);
    const setup = await setupOwner(ctx.app);

    // A pre-pair path is allowed with valid LAN key (no device token).
    const me = await ctx.app.inject({
      method: "GET",
      url: "/api/v1/auth/me",
      headers: { "x-access-key": setup.lan_access_key },
      remoteAddress: "192.168.1.50",
    });
    expect(me.statusCode).toBe(200);

    // A non-pre-pair path is rejected for LAN-key-only client.
    const products = await ctx.app.inject({
      method: "GET",
      url: "/api/v1/products",
      headers: { "x-access-key": setup.lan_access_key },
      remoteAddress: "192.168.1.50",
    });
    expect(products.statusCode).toBe(403);
    expect(products.json()).toMatchObject({ code: "LAN_KEY_SCOPE" });

    // Wrong LAN key is rejected.
    const badKey = await ctx.app.inject({
      method: "GET",
      url: "/api/v1/auth/me",
      headers: { "x-access-key": "wrong-key" },
      remoteAddress: "192.168.1.50",
    });
    expect(badKey.statusCode).toBe(401);
    expect(badKey.json()).toMatchObject({ code: "BAD_ACCESS_KEY" });
  });

  test("LOCAL_ONLY_PATHS: /owner/reset is blocked when request is marked as tunnel (auth_enforced off => REMOTE_NEEDS_AUTH first)", async () => {
    const ctx = await makeApp();
    apps.push(ctx.app);
    await setupOwner(ctx.app);

    // With auth_enforced off (default), the remote/tunnel guard in app.ts runs
    // before the LOCAL_ONLY preHandler and blocks tunnel traffic.
    const res = await ctx.app.inject({
      method: "POST",
      url: "/api/v1/owner/reset",
      headers: { "x-forwarded-for": "203.0.113.10" },
      payload: { recovery_code: "BAD", new_password: "new-pass-123" },
    });
    expect(res.statusCode).toBe(403);
    expect(res.json()).toMatchObject({ code: "REMOTE_NEEDS_AUTH" });
  });

  test("documents current spoof behavior: forwarded/tunnel headers are treated as tunnel on a direct LAN socket (security finding, no fix)", async () => {
    const ctx = await makeApp();
    apps.push(ctx.app);
    await setupOwner(ctx.app);

    // No auth, direct LAN remoteAddress, but attacker-controlled tunnel/proxy headers.
    const res = await ctx.app.inject({
      method: "POST",
      url: "/api/v1/owner/reset",
      remoteAddress: "192.168.1.55",
      headers: {
        "x-forwarded-for": "203.0.113.10",
        "cf-connecting-ip": "203.0.113.10",
        forwarded: "for=203.0.113.10",
      },
      payload: { recovery_code: "BAD", new_password: "new-pass-123" },
    });

    // Current behavior (documented, not fixed): isViaTunnel() returns true when
    // any of these headers exists (see apps/server/src/auth/tunnel.ts), with no
    // trustProxy and no source verification. The request is therefore classified
    // as "tunnel" even though the socket is a direct LAN client.
    //
    // Impact observed now: deny/DoS-style misclassification (403) before handler
    // logic. With auth_enforced off this surfaces as REMOTE_NEEDS_AUTH; with
    // auth_enforced on it surfaces as LOCAL_ONLY (see sibling test).
    //
    // Risk: header presence alone is not a trustworthy source signal. Any future
    // "remote-only" or "tunnel-only" policy based only on these headers can be
    // spoofed by a LAN client; conversely LAN clients can be misclassified.
    // Fix deferred by instruction (design phase only).
    expect(res.statusCode).toBe(403);
    expect(res.json()).toMatchObject({ code: "REMOTE_NEEDS_AUTH" });
  });
});
