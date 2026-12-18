import http from "node:http";
import os from "node:os";
import { afterEach, describe, expect, test, vi } from "vitest";

vi.setConfig({ testTimeout: 30000 });
import type { FastifyInstance } from "fastify";
import { OWNER_ONLY } from "@cashier/shared";
import { buildApp } from "../app.js";
import { freshDb } from "../testUtils.js";
import {
  LOCAL_ONLY_PATHS,
  REMOTE_ALLOWED_AUTH_PATHS,
  REMOTE_ALLOWED_PUBLIC_PATHS,
  isLocalOnlyRequest,
  isTailscaleBlockedPath,
} from "./tunnel.js";
import { permissionForRoute, routeRegistry } from "./routePermissions.js";
import { requestSource, routePermission } from "./requestContext.js";

/**
 * Characterisation/regression tests for the remote (tailscale/remote listener) guard
 * after the fix that:
 *   - passes routePermission(req) into isTailscaleBlockedPath,
 *   - checks blocking BEFORE the public allowlist (onRequest and preHandler),
 *   - runs isLocalOnlyRequest for isRemoteOwnerOnlyActive as well as isViaTunnel,
 *   - refuses x-cashier-local-token on a remote source (credential gate + resolveDevice).
 *
 * Environment per test: real dual listener (loopback LAN + a non-loopback LAN listener
 * + a non-loopback remote listener), CASHIER_REMOTE_OWNER_ONLY=1 (unless stated),
 * auth_enforced=1, a real owner session created on the remote listener with a real
 * paired device. No production state is shared except the allowlist Set, which is
 * temporarily widened and restored to prove blocking wins over allowlisting.
 */

const LOCAL_TOKEN = "c".repeat(64);
const OWNER_PASSWORD = "owner-pass-123";
const STAFF_PIN = "1234";
const WRONG_PASSWORD = "wrong-pass-999";

function nonLoopbackIpv4(): string | undefined {
  for (const entries of Object.values(os.networkInterfaces())) {
    for (const entry of entries ?? []) {
      if (entry.family === "IPv4" && !entry.internal) return entry.address;
    }
  }
  return undefined;
}

async function listen(server: http.Server, host: string, port = 0): Promise<number> {
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen({ host, port }, () => {
      server.off("error", reject);
      resolve();
    });
  });
  const addr = server.address();
  if (!addr || typeof addr !== "object") throw new Error("no address");
  return addr.port;
}

async function closeServer(server?: http.Server): Promise<void> {
  if (!server) return;
  await new Promise<void>((resolve) => server.close(() => resolve()));
}

interface JsonResult {
  status: number;
  code: string | undefined;
  body: Record<string, unknown> | undefined;
}

async function toResult(res: Response): Promise<JsonResult> {
  const text = await res.text();
  const body = text ? (JSON.parse(text) as Record<string, unknown>) : undefined;
  return { status: res.status, code: typeof body?.code === "string" ? body.code : undefined, body };
}

async function postJson(
  url: string,
  body: unknown,
  headers?: Record<string, string>,
): Promise<JsonResult> {
  const res = await fetch(url, {
    method: "POST",
    headers: { "content-type": "application/json", ...(headers ?? {}) },
    body: JSON.stringify(body),
  });
  return toResult(res);
}

async function putJson(
  url: string,
  body: unknown,
  headers?: Record<string, string>,
): Promise<JsonResult> {
  const res = await fetch(url, {
    method: "PUT",
    headers: { "content-type": "application/json", ...(headers ?? {}) },
    body: JSON.stringify(body),
  });
  return toResult(res);
}

async function getJson(url: string, headers?: Record<string, string>): Promise<JsonResult> {
  return toResult(await fetch(url, { headers }));
}

interface Sighting {
  listener: string;
  url: string;
  permission: string | undefined;
}

interface Harness {
  app: FastifyInstance;
  db: ReturnType<typeof freshDb>;
  lanBase: string;
  /** Non-loopback LAN listener base, when the machine exposes one. */
  lanNonLoopbackBase: string | undefined;
  remoteBase: string;
  remoteHost: string;
  sightings: Sighting[];
  /** Live production routes (probes excluded) and how many have no permission metadata. */
  productionRouteCount: number;
  missingPermissionRoutes: string[];
  ownerHeaders: Record<string, string>;
  staffHeaders: Record<string, string>;
  deviceToken: string;
  ownerToken: string;
  ownerSession: string;
  staffSession: string;
  close: () => Promise<void>;
}

const addedAllowlistPaths = new Set<string>();
const originalFlag = process.env.CASHIER_REMOTE_OWNER_ONLY;

/** Temporarily treat these paths as allowlisted, exactly as a wider allowlist would. */
async function temporarilyAllow<T>(paths: string[], fn: () => Promise<T>): Promise<T> {
  const added = paths.filter((p) => !REMOTE_ALLOWED_PUBLIC_PATHS.has(p));
  for (const p of added) {
    REMOTE_ALLOWED_PUBLIC_PATHS.add(p);
    addedAllowlistPaths.add(p);
  }
  try {
    return await fn();
  } finally {
    for (const p of added) REMOTE_ALLOWED_PUBLIC_PATHS.delete(p);
  }
}

function printTable(title: string, header: string[], rows: string[][]): void {
  const widths = header.map((h, i) => Math.max(h.length, ...rows.map((r) => (r[i] ?? "").length)));
  const line = (cells: string[]) => cells.map((c, i) => c.padEnd(widths[i]!)).join(" | ");
  console.log(`\n### ${title}`);
  console.log(line(header));
  console.log(widths.map((w) => "-".repeat(w)).join("-+-"));
  for (const row of rows) console.log(line(row));
}

function deviceCount(db: ReturnType<typeof freshDb>): number {
  const row = db.prepare("SELECT COUNT(*) AS n FROM devices").get() as { n: number };
  return row.n;
}

async function createHarness(remoteOwnerOnly = true): Promise<Harness> {
  process.env.CASHIER_REMOTE_OWNER_ONLY = remoteOwnerOnly ? "1" : "0";
  const lanIp = nonLoopbackIpv4();
  const remoteHost = lanIp ?? "127.0.0.1";

  const db = freshDb();
  const lanListeners: Array<{ host: string; port: number }> = [];
  const tailscaleListeners: Array<{ host: string; port: number }> = [];
  const app = await buildApp({
    db,
    localSetupToken: LOCAL_TOKEN,
    dataDir: ":memory:",
    lanListeners,
    tailscaleListeners,
  });

  // Snapshot the real route table before test-only routes are registered
  // (routeRegistry returns the live array, so copy it).
  const productionRoutes = [...routeRegistry(app)];
  const missingPermissionRoutes = productionRoutes
    .filter((r) => r.permission === undefined)
    .map((r) => `${r.method} ${r.url}`);

  const sightings: Sighting[] = [];
  app.addHook("onRequest", async (req) => {
    if (!String(req.url).startsWith("/api/v1/__test")) return;
    sightings.push({
      listener: requestSource(req),
      url: req.url.split("?")[0]!,
      permission: routePermission(req),
    });
  });
  // Probe with a permission config shaped exactly like registerRoutePermissions writes it.
  // Non-owner-only permission so an authenticated owner session may still reach the handler.
  app.get(
    "/api/v1/__test/owner-probe",
    { config: { permission: "page.home" } as Record<string, unknown> },
    async () => ({ ok: true }),
  );
  app.get(
    "/api/v1/__test/source",
    { config: { permission: "page.home" } as Record<string, unknown> },
    async (req) => ({ source: requestSource(req) }),
  );
  // Probe with no permission metadata at all.
  app.get("/api/v1/__test/no-permission", async () => ({ ok: true }));

  await app.listen({ host: "127.0.0.1", port: 0 });
  const lanAddr = app.server.address();
  if (!lanAddr || typeof lanAddr !== "object") throw new Error("missing lan addr");
  lanListeners.splice(0, lanListeners.length, { host: "127.0.0.1", port: lanAddr.port });

  // A second LAN listener on the machine's non-loopback address (classified lan by metadata).
  let lanNonLoopbackServer: http.Server | undefined;
  let lanNonLoopbackBase: string | undefined;
  if (lanIp) {
    lanNonLoopbackServer = http.createServer((req, res) => {
      (app.server as http.Server).emit("request", req, res);
    });
    const lanIpPort = await listen(lanNonLoopbackServer, lanIp, 0);
    lanListeners.push({ host: lanIp, port: lanIpPort });
    lanNonLoopbackBase = `http://${lanIp}:${lanIpPort}`;
  }

  const remoteServer = http.createServer((req, res) => {
    (app.server as http.Server).emit("request", req, res);
  });
  const remotePort = await listen(remoteServer, remoteHost, 0);
  tailscaleListeners.splice(0, tailscaleListeners.length, {
    host: remoteHost,
    port: remotePort,
  });

  const lanBase = `http://127.0.0.1:${lanAddr.port}`;
  const remoteBase = `http://${remoteHost}:${remotePort}`;

  const setup = await postJson(`${lanBase}/api/v1/setup`, {
    password: OWNER_PASSWORD,
    shop_name: "متجر",
  });
  expect(setup.status, JSON.stringify(setup.body)).toBe(201);

  const ownerLoginLan = await postJson(
    `${lanBase}/api/v1/auth/login`,
    { secret: OWNER_PASSWORD },
    { "x-cashier-local-token": LOCAL_TOKEN },
  );
  expect(ownerLoginLan.status, JSON.stringify(ownerLoginLan.body)).toBe(200);
  const ownerTokenLan = ownerLoginLan.body!.owner_token as string;
  expect(typeof ownerTokenLan).toBe("string");

  // Creates (or reuses) the local cashier PC device row: prerequisite for auth_enforced.
  const meLocal = await getJson(`${lanBase}/api/v1/auth/me`, {
    "x-cashier-local-token": LOCAL_TOKEN,
  });
  expect(meLocal.status, JSON.stringify(meLocal.body)).toBe(200);
  expect((meLocal.body!.device as { kind: string }).kind).toBe("cashier_pc");

  const staffCreate = await postJson(
    `${lanBase}/api/v1/users`,
    { name: "كاشير اختبار", role: "cashier", pin: STAFF_PIN },
    { "x-cashier-local-token": LOCAL_TOKEN, "x-owner-token": ownerTokenLan },
  );
  expect(staffCreate.status, JSON.stringify(staffCreate.body)).toBe(201);
  const staffId = staffCreate.body!.id as number;

  const staffPerm = await putJson(
    `${lanBase}/api/v1/users/${staffId}/permissions`,
    { permissions: ["page.home"] },
    { "x-cashier-local-token": LOCAL_TOKEN, "x-owner-token": ownerTokenLan },
  );
  expect(staffPerm.status, JSON.stringify(staffPerm.body)).toBe(200);

  // Real paired device (before enforcement, still on LAN).
  const pairingCode = await postJson(
    `${lanBase}/api/v1/pairing-codes`,
    { kind: "mobile" },
    { "x-cashier-local-token": LOCAL_TOKEN, "x-owner-token": ownerTokenLan },
  );
  expect(pairingCode.status, JSON.stringify(pairingCode.body)).toBe(201);
  const pair = await postJson(`${lanBase}/api/v1/devices/pair`, {
    code: pairingCode.body!.code,
    name: "جوال اختبار",
  });
  expect(pair.status, JSON.stringify(pair.body)).toBe(201);
  const deviceToken = pair.body!.token as string;

  const enforce = await putJson(
    `${lanBase}/api/v1/settings/auth-enforced`,
    { enabled: true },
    { "x-cashier-local-token": LOCAL_TOKEN, "x-owner-token": ownerTokenLan },
  );
  expect(enforce.status, JSON.stringify(enforce.body)).toBe(200);

  // Owner session created on the remote listener with the paired device, like the mobile app.
  const ownerLoginRemote = await postJson(
    `${remoteBase}/api/v1/auth/login`,
    { secret: OWNER_PASSWORD },
    { "x-device-token": deviceToken, "x-device-name": "mobile" },
  );
  expect(ownerLoginRemote.status, JSON.stringify(ownerLoginRemote.body)).toBe(200);
  expect(ownerLoginRemote.body).toMatchObject({ user: { role: "owner" } });
  const ownerSession = ownerLoginRemote.body!.session_token as string;
  const ownerToken = ownerLoginRemote.body!.owner_token as string;

  // Staff session bound to the same paired device (created on LAN: staff login is blocked on remote).
  const staffLogin = await postJson(
    `${lanBase}/api/v1/auth/login`,
    { secret: STAFF_PIN },
    { "x-device-token": deviceToken },
  );
  expect(staffLogin.status, JSON.stringify(staffLogin.body)).toBe(200);
  const staffSession = staffLogin.body!.session_token as string;

  return {
    app,
    db,
    lanBase,
    lanNonLoopbackBase,
    remoteBase,
    remoteHost,
    sightings,
    productionRouteCount: productionRoutes.length,
    missingPermissionRoutes,
    ownerHeaders: {
      "x-device-token": deviceToken,
      "x-owner-token": ownerToken,
      "x-session-token": ownerSession,
      "x-device-name": "mobile",
    },
    staffHeaders: { "x-device-token": deviceToken, "x-session-token": staffSession },
    deviceToken,
    ownerToken,
    ownerSession,
    staffSession,
    close: async () => {
      await closeServer(lanNonLoopbackServer);
      await closeServer(remoteServer);
      await app.close();
      db.close();
    },
  };
}

/** GET probes used as one representative OWNER_ONLY route per owner-only permission. */
const OWNER_ONLY_GET_PROBES: Array<{ permission: string; method: "GET"; path: string }> = [
  { permission: "action.user.manage", method: "GET", path: "/api/v1/users" },
  { permission: "action.permission.manage", method: "GET", path: "/api/v1/permissions/catalog" },
  { permission: "action.device.manage", method: "GET", path: "/api/v1/devices" },
  { permission: "action.backup.manage", method: "GET", path: "/api/v1/backups" },
  { permission: "action.security.manage", method: "GET", path: "/api/v1/settings/auth-enforced" },
];

describe("remote onRequest guard vs route permissions (after fix)", () => {
  afterEach(() => {
    if (originalFlag === undefined) delete process.env.CASHIER_REMOTE_OWNER_ONLY;
    else process.env.CASHIER_REMOTE_OWNER_ONLY = originalFlag;
    for (const p of addedAllowlistPaths) REMOTE_ALLOWED_PUBLIC_PATHS.delete(p);
    addedAllowlistPaths.clear();
  });

  test("1) OWNER_ONLY and LOCAL_ONLY stay blocked on remote even when temporarily allowlisted", async () => {
    const h = await createHarness();
    try {
      // The probes really are the live routes carrying those owner-only permissions.
      expect(OWNER_ONLY_GET_PROBES.map((p) => p.permission).sort()).toEqual([...OWNER_ONLY].sort());
      for (const probe of OWNER_ONLY_GET_PROBES) {
        expect(permissionForRoute(probe.method, probe.path)).toBe(probe.permission);
      }

      const rows: string[][] = [];
      for (const probe of OWNER_ONLY_GET_PROBES) {
        const asIs = await getJson(`${h.remoteBase}${probe.path}`, h.ownerHeaders);
        expect(asIs.status, JSON.stringify(asIs.body)).toBe(403);
        expect(asIs.code).toBe("REMOTE_ACTION_BLOCKED");

        // The guard now receives the permission: blocking wins over the allowlist.
        const blockedWithoutPermission = isTailscaleBlockedPath(probe.path);
        const blockedWithPermission = isTailscaleBlockedPath(
          probe.path,
          permissionForRoute(probe.method, probe.path),
        );
        expect(blockedWithPermission).toBe(true);

        const allowlisted = await temporarilyAllow([probe.path], () =>
          getJson(`${h.remoteBase}${probe.path}`, h.ownerHeaders),
        );
        expect(allowlisted.status, JSON.stringify(allowlisted.body)).toBe(403);
        expect(allowlisted.code).toBe("REMOTE_ACTION_BLOCKED");

        rows.push([
          probe.permission,
          `GET ${probe.path}`,
          `${asIs.status} ${asIs.code ?? "-"}`,
          `${allowlisted.status} ${allowlisted.code ?? "-"}`,
          String(blockedWithoutPermission),
          String(blockedWithPermission),
        ]);
      }
      printTable(
        "OWNER_ONLY on remote with owner session (as-is vs temporarily allowlisted)",
        ["permission", "route", "as-is", "allowlisted", "blocked(path)", "blocked(path,perm)"],
        rows,
      );

      // LOCAL_ONLY paths: same outcome, allowlisting does not bypass the local-only block.
      const localRows: string[][] = [];
      const body = {};
      for (const path of LOCAL_ONLY_PATHS) {
        const permission = permissionForRoute("POST", path);
        const asIs = await postJson(`${h.remoteBase}${path}`, body, h.ownerHeaders);
        expect(asIs.status, JSON.stringify(asIs.body)).toBe(403);
        expect(asIs.code).toBe("REMOTE_ACTION_BLOCKED");
        expect(isLocalOnlyRequest(path, permission)).toBe(true);
        expect(isTailscaleBlockedPath(path, permission)).toBe(true);

        const allowlisted = await temporarilyAllow([path], () =>
          postJson(`${h.remoteBase}${path}`, body, h.ownerHeaders),
        );
        expect(allowlisted.status, JSON.stringify(allowlisted.body)).toBe(403);
        expect(allowlisted.code).toBe("REMOTE_ACTION_BLOCKED");

        localRows.push([
          `POST ${path}`,
          String(permission),
          `${asIs.status} ${asIs.code ?? "-"}`,
          `${allowlisted.status} ${allowlisted.code ?? "-"}`,
        ]);
      }
      printTable(
        "LOCAL_ONLY paths on remote with owner session (as-is vs temporarily allowlisted)",
        ["route", "permission", "as-is", "allowlisted"],
        localRows,
      );

      // A staff session on a temporarily allowlisted OWNER_ONLY route is also blocked by
      // the guard now (not merely by createRequirePermission).
      const staffOnOwnerOnly = await temporarilyAllow(["/api/v1/backups"], () =>
        getJson(`${h.remoteBase}/api/v1/backups`, h.staffHeaders),
      );
      expect(staffOnOwnerOnly.status, JSON.stringify(staffOnOwnerOnly.body)).toBe(403);
      expect(staffOnOwnerOnly.code).toBe("REMOTE_ACTION_BLOCKED");

      // Control: the same owner-only route still works for an owner session on LAN.
      const lanOwnerOnly = await getJson(`${h.lanBase}/api/v1/users`, h.ownerHeaders);
      expect(lanOwnerOnly.status, JSON.stringify(lanOwnerOnly.body)).toBe(200);

      console.log(
        `\nstaff on allowlisted /api/v1/backups => ${staffOnOwnerOnly.status} ${staffOnOwnerOnly.code}; LAN owner /api/v1/users => ${lanOwnerOnly.status}`,
      );
    } finally {
      await h.close();
    }
  });

  test("2) routePermission(req) is available inside onRequest; unregistered permission is refused", async () => {
    const h = await createHarness();
    try {
      await temporarilyAllow(["/api/v1/__test/owner-probe"], async () => {
        const remoteRes = await getJson(`${h.remoteBase}/api/v1/__test/owner-probe`, h.ownerHeaders);
        expect(remoteRes.status, JSON.stringify(remoteRes.body)).toBe(200);
        const lanRes = await getJson(`${h.lanBase}/api/v1/__test/owner-probe`, h.ownerHeaders);
        expect(lanRes.status, JSON.stringify(lanRes.body)).toBe(200);
      });

      const probeSightings = h.sightings.filter((s) => s.url === "/api/v1/__test/owner-probe");
      expect(probeSightings).toContainEqual({
        listener: "remote",
        url: "/api/v1/__test/owner-probe",
        permission: "page.home",
      });
      expect(probeSightings).toContainEqual({
        listener: "lan",
        url: "/api/v1/__test/owner-probe",
        permission: "page.home",
      });
      printTable(
        "routePermission(req) as seen inside onRequest",
        ["listener", "url", "permission"],
        probeSightings.map((s) => [s.listener, s.url, String(s.permission)]),
      );

      // No live production route lacks metadata today.
      expect(h.missingPermissionRoutes).toEqual([]);
      console.log(
        `\nlive production routes: ${h.productionRouteCount}; without permission metadata: ${h.missingPermissionRoutes.length}`,
      );

      // Without metadata the same hook sees undefined; the request is refused later.
      const remoteRes = await temporarilyAllow(["/api/v1/__test/no-permission"], () =>
        getJson(`${h.remoteBase}/api/v1/__test/no-permission`, h.ownerHeaders),
      );
      const lanRes = await getJson(`${h.lanBase}/api/v1/__test/no-permission`, h.ownerHeaders);
      expect(remoteRes.status, JSON.stringify(remoteRes.body)).toBe(403);
      expect(remoteRes.code).toBe("PERMISSION_REQUIRED");
      expect(lanRes.status, JSON.stringify(lanRes.body)).toBe(403);
      expect(lanRes.code).toBe("PERMISSION_REQUIRED");

      const noPermSighting = h.sightings.find(
        (s) => s.url === "/api/v1/__test/no-permission" && s.listener === "remote",
      );
      expect(noPermSighting).toBeDefined();
      expect(noPermSighting!.permission).toBeUndefined();
      printTable(
        "route without permission metadata (owner session)",
        ["listener", "status", "code", "seen permission"],
        [
          [
            "remote (temporarily allowlisted)",
            String(remoteRes.status),
            remoteRes.code ?? "-",
            String(noPermSighting!.permission),
          ],
          ["lan", String(lanRes.status), lanRes.code ?? "-", "undefined"],
        ],
      );
    } finally {
      await h.close();
    }
  });

  test("3) local token is refused on remote, not used for ensureLocal, and still works on a non-loopback LAN listener", async () => {
    const h = await createHarness();
    try {
      const devicesBefore = deviceCount(h.db);

      // Bare local token on remote => credential gate refuses it.
      const localTokenRemote = await getJson(`${h.remoteBase}/api/v1/auth/me`, {
        "x-cashier-local-token": LOCAL_TOKEN,
      });
      expect(localTokenRemote.status, JSON.stringify(localTokenRemote.body)).toBe(401);
      expect(localTokenRemote.code).toBe("BAD_ACCESS_KEY");

      const wrongLocalToken = await getJson(`${h.remoteBase}/api/v1/auth/me`, {
        "x-cashier-local-token": "d".repeat(64),
      });
      expect(wrongLocalToken.status, JSON.stringify(wrongLocalToken.body)).toBe(401);
      expect(wrongLocalToken.code).toBe("BAD_ACCESS_KEY");

      // Pass the credential gate with an owner token but keep the local token: the
      // local token must not resolve/ensure the cashier PC device on remote.
      const ownerPlusLocalToken = await getJson(`${h.remoteBase}/api/v1/auth/me`, {
        "x-owner-token": h.ownerToken,
        "x-cashier-local-token": LOCAL_TOKEN,
      });
      expect(ownerPlusLocalToken.status, JSON.stringify(ownerPlusLocalToken.body)).toBe(200);
      expect(ownerPlusLocalToken.body!.device).toBeNull();

      const devicesAfterRemote = deviceCount(h.db);
      expect(devicesAfterRemote).toBe(devicesBefore);

      // The remote deny-by-default guard still runs first for non-allowlisted paths.
      const productsRemote = await getJson(`${h.remoteBase}/api/v1/products`, {
        "x-cashier-local-token": LOCAL_TOKEN,
      });
      expect(productsRemote.status, JSON.stringify(productsRemote.body)).toBe(403);
      expect(productsRemote.code).toBe("REMOTE_ACTION_BLOCKED");

      // Control: the local desktop token works on a non-loopback LAN listener (flag on,
      // auth enforced) and resolves the embedded cashier PC, not a remote device.
      const lanRows: string[][] = [];
      let lanLocalToken: JsonResult | undefined;
      let lanSource: JsonResult | undefined;
      if (h.lanNonLoopbackBase) {
        lanSource = await getJson(`${h.lanNonLoopbackBase}/api/v1/__test/source`, h.ownerHeaders);
        expect(lanSource.status, JSON.stringify(lanSource.body)).toBe(200);
        expect((lanSource.body as { source: string }).source).toBe("lan");

        lanLocalToken = await getJson(`${h.lanNonLoopbackBase}/api/v1/auth/me`, {
          "x-cashier-local-token": LOCAL_TOKEN,
        });
        expect(lanLocalToken.status, JSON.stringify(lanLocalToken.body)).toBe(200);
        expect((lanLocalToken.body!.device as { kind: string }).kind).toBe("cashier_pc");
        lanRows.push([
          "GET /api/v1/auth/me (local token, non-loopback LAN)",
          String(lanLocalToken.status),
          lanLocalToken.code ?? "-",
        ]);
        lanRows.push([
          "source classification (non-loopback LAN)",
          String(lanSource.status),
          String((lanSource.body as { source: string }).source),
        ]);
      } else {
        console.warn("\nno non-loopback IPv4 on this machine: skipping the LAN-listener control");
      }

      // Same path with a real owner session still works on LAN (auth enforced).
      const productsLan = await getJson(`${h.lanBase}/api/v1/products`, h.ownerHeaders);
      expect(productsLan.status, JSON.stringify(productsLan.body)).toBe(200);

      printTable(
        "x-cashier-local-token: remote vs LAN",
        ["request", "status", "code"],
        [
          [
            "GET /api/v1/auth/me (local token, remote)",
            String(localTokenRemote.status),
            localTokenRemote.code ?? "-",
          ],
          [
            "GET /api/v1/auth/me (wrong local token, remote)",
            String(wrongLocalToken.status),
            wrongLocalToken.code ?? "-",
          ],
          [
            "GET /api/v1/auth/me (owner token + local token, remote)",
            String(ownerPlusLocalToken.status),
            `device=${String(ownerPlusLocalToken.body!.device)}`,
          ],
          [
            "GET /api/v1/products (local token, remote)",
            String(productsRemote.status),
            productsRemote.code ?? "-",
          ],
          ...lanRows,
          [
            "GET /api/v1/products (owner session, loopback LAN)",
            String(productsLan.status),
            productsLan.code ?? "-",
          ],
        ],
      );
      console.log(
        `\ndevices rows before/after remote local-token requests: ${devicesBefore}/${devicesAfterRemote}; LAN local-token device kind: ${lanLocalToken ? String((lanLocalToken.body!.device as { kind: string }).kind) : "skipped"}`,
      );
    } finally {
      await h.close();
    }
  });

  test("4) auth entry paths and the three public paths stay allowed on remote", async () => {
    const h = await createHarness();
    try {
      // Every path below is expected to be reachable after blocking moved before the allowlist.
      for (const path of REMOTE_ALLOWED_AUTH_PATHS) {
        expect(isTailscaleBlockedPath(path, permissionForRoute("POST", path))).toBe(false);
        expect(isTailscaleBlockedPath(path, permissionForRoute("GET", path))).toBe(false);
      }
      for (const path of REMOTE_ALLOWED_PUBLIC_PATHS) {
        expect(isTailscaleBlockedPath(path)).toBe(false);
      }

      const health = await getJson(`${h.remoteBase}/api/v1/health`);
      const setupStatus = await getJson(`${h.remoteBase}/api/v1/setup/status`);
      const proof = await postJson(`${h.remoteBase}/api/v1/server-proof`, {
        nonce: "0".repeat(32),
        hint: "0".repeat(64),
      });
      const login = await postJson(
        `${h.remoteBase}/api/v1/auth/login`,
        { secret: OWNER_PASSWORD },
        h.ownerHeaders,
      );
      const ownerLogin = await postJson(
        `${h.remoteBase}/api/v1/auth/owner-login`,
        { password: OWNER_PASSWORD },
        h.ownerHeaders,
      );
      const me = await getJson(`${h.remoteBase}/api/v1/auth/me`, h.ownerHeaders);
      const lock = await postJson(`${h.remoteBase}/api/v1/auth/lock`, {}, h.ownerHeaders);
      const unlock = await postJson(
        `${h.remoteBase}/api/v1/auth/unlock`,
        { secret: OWNER_PASSWORD },
        h.ownerHeaders,
      );
      const logout = await postJson(`${h.remoteBase}/api/v1/auth/logout`, {}, h.ownerHeaders);

      const expectations: Array<[string, JsonResult, number, string | undefined]> = [
        ["GET /api/v1/health", health, 200, undefined],
        ["GET /api/v1/setup/status", setupStatus, 200, undefined],
        ["POST /api/v1/server-proof (unknown hint)", proof, 404, "DEVICE_NOT_FOUND"],
        ["POST /api/v1/auth/login (owner password)", login, 200, undefined],
        ["POST /api/v1/auth/owner-login (owner password)", ownerLogin, 200, undefined],
        ["GET /api/v1/auth/me (owner session)", me, 200, undefined],
        ["POST /api/v1/auth/lock", lock, 200, undefined],
        ["POST /api/v1/auth/unlock (owner password)", unlock, 200, undefined],
        ["POST /api/v1/auth/logout", logout, 200, undefined],
      ];
      for (const [label, result, status, code] of expectations) {
        expect(result.status, `${label}: ${JSON.stringify(result.body)}`).toBe(status);
        expect(result.code).toBe(code);
        expect(result.code).not.toBe("REMOTE_ACTION_BLOCKED");
      }

      printTable(
        "allowed on remote after moving the block check before the allowlist",
        ["request", "status", "code"],
        expectations.map(([label, result]) => [label, String(result.status), result.code ?? "-"]),
      );
    } finally {
      await h.close();
    }
  });

  test("5) flag off keeps the old behaviour: local token is accepted on remote", async () => {
    const h = await createHarness(false);
    try {
      const remoteMe = await getJson(`${h.remoteBase}/api/v1/auth/me`, {
        "x-cashier-local-token": LOCAL_TOKEN,
      });
      expect(remoteMe.status, JSON.stringify(remoteMe.body)).toBe(200);
      expect((remoteMe.body!.device as { kind: string }).kind).toBe("cashier_pc");

      // Old remote reachability (no remote-owner-only blocking) is preserved.
      const serverInfo = await getJson(`${h.remoteBase}/api/v1/server-info`);
      expect(serverInfo.status, JSON.stringify(serverInfo.body)).toBe(200);

      // Non-owner staff session on remote is allowed when the flag is off.
      const remoteStaffMe = await getJson(`${h.remoteBase}/api/v1/auth/me`, h.staffHeaders);
      expect(remoteStaffMe.status, JSON.stringify(remoteStaffMe.body)).toBe(200);
      expect(remoteStaffMe.body!.is_owner).toBe(false);

      // Owner session reaches an owner-only route on remote when the flag is off.
      const remoteUsers = await getJson(`${h.remoteBase}/api/v1/users`, h.ownerHeaders);
      expect(remoteUsers.status, JSON.stringify(remoteUsers.body)).toBe(200);

      printTable(
        "flag off: remote listener unchanged",
        ["request", "status", "code"],
        [
          [
            "GET /api/v1/auth/me (local token)",
            String(remoteMe.status),
            `device=${String((remoteMe.body!.device as { kind: string }).kind)}`,
          ],
          ["GET /api/v1/server-info", String(serverInfo.status), serverInfo.code ?? "-"],
          [
            "GET /api/v1/auth/me (staff session)",
            String(remoteStaffMe.status),
            remoteStaffMe.code ?? "-",
          ],
          ["GET /api/v1/users (owner session)", String(remoteUsers.status), remoteUsers.code ?? "-"],
        ],
      );
    } finally {
      await h.close();
    }
  });

  test("6) no secrets in logs or audit for the new deny paths", async () => {
    const logSpy = vi.spyOn(console, "log").mockImplementation(() => {});
    const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});
    const errSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    const infoSpy = vi.spyOn(console, "info").mockImplementation(() => {});
    try {
      const h = await createHarness();
      try {
        // Remote local token refused by the credential gate.
        await getJson(`${h.remoteBase}/api/v1/auth/me`, {
          "x-cashier-local-token": LOCAL_TOKEN,
        });
        // Owner-only path blocked by the guard (as-is and while allowlisted).
        await getJson(`${h.remoteBase}/api/v1/users`, h.ownerHeaders);
        await temporarilyAllow(["/api/v1/users"], () =>
          getJson(`${h.remoteBase}/api/v1/users`, h.ownerHeaders),
        );
        // LOCAL_ONLY path blocked while allowlisted.
        await temporarilyAllow(["/api/v1/devices/pair"], () =>
          postJson(`${h.remoteBase}/api/v1/devices/pair`, {}, h.ownerHeaders),
        );
        // Remote login failures/success (real device credential) for audit coverage.
        await postJson(
          `${h.remoteBase}/api/v1/auth/login`,
          { secret: WRONG_PASSWORD },
          h.ownerHeaders,
        );
        await postJson(`${h.remoteBase}/api/v1/auth/login`, { secret: STAFF_PIN }, h.ownerHeaders);
        await postJson(
          `${h.remoteBase}/api/v1/auth/login`,
          { secret: OWNER_PASSWORD },
          h.ownerHeaders,
        );

        const rows = h.db
          .prepare("SELECT action, entity, before_json, after_json, device_name FROM audit_log ORDER BY id")
          .all() as Array<Record<string, unknown>>;
        const auditActions = rows.map((r) => String(r.action));
        const auditText = JSON.stringify(rows);
        const loggerText = [
          ...logSpy.mock.calls,
          ...warnSpy.mock.calls,
          ...errSpy.mock.calls,
          ...infoSpy.mock.calls,
        ]
          .flat()
          .map((v) => (typeof v === "string" ? v : JSON.stringify(v)))
          .join("\n");

        const secrets = [
          OWNER_PASSWORD,
          STAFF_PIN,
          WRONG_PASSWORD,
          LOCAL_TOKEN,
          h.deviceToken,
          h.ownerToken,
          h.ownerSession,
          h.staffSession,
        ];
        for (const secret of secrets) {
          expect(auditText, `audit leaked ${secret}`).not.toContain(secret);
          expect(loggerText, `logs leaked ${secret}`).not.toContain(secret);
        }
        expect(auditText).not.toMatch(/"password"\s*:/i);
        expect(auditText).not.toMatch(/"pin"\s*:/i);
        expect(auditText).not.toMatch(/"secret"\s*:/i);
        expect(auditText).not.toMatch(/"token"\s*:/i);

        expect(auditActions).toContain("remote.access_denied_non_owner");
        expect(auditActions).toContain("remote.login_failed");
        expect(auditActions).toContain("remote.login_success");

        printTable(
          "audit/log secret scan",
          ["check", "result"],
          [
            ["audit rows", String(rows.length)],
            ["remote.access_denied_non_owner", String(auditActions.includes("remote.access_denied_non_owner"))],
            ["remote.login_failed", String(auditActions.includes("remote.login_failed"))],
            ["remote.login_success", String(auditActions.includes("remote.login_success"))],
            ["secrets found", "0"],
          ],
        );
      } finally {
        await h.close();
      }
    } finally {
      vi.restoreAllMocks();
    }
  });
});
