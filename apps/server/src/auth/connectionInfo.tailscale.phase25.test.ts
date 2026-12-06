import http from "node:http";
import { afterEach, describe, expect, test } from "vitest";
import { buildApp } from "../app.js";
import { freshDb } from "../testUtils.js";
import { connectionInfoSchema } from "@cashier/shared";

const LOCAL_TOKEN = "d".repeat(64);
const OWNER_PASSWORD = "owner-pass-123";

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
  if (!server.listening) return;
  await new Promise<void>((resolve) => server.close(() => resolve()));
}
async function postJson(url: string, body: unknown, headers?: Record<string, string>) {
  const res = await fetch(url, {
    method: "POST",
    headers: { "content-type": "application/json", ...(headers ?? {}) },
    body: JSON.stringify(body),
  });
  const text = await res.text();
  return { status: res.status, body: text ? (JSON.parse(text) as unknown) : undefined, text };
}
async function getJson(url: string, headers?: Record<string, string>) {
  const res = await fetch(url, { headers });
  const text = await res.text();
  return { status: res.status, body: text ? (JSON.parse(text) as unknown) : undefined, text };
}

describe("phase 2.5: tailscale_url advertised only on paired connection-info", () => {
  const cleanups: Array<() => Promise<void>> = [];
  afterEach(async () => {
    while (cleanups.length) await cleanups.pop()!();
  });

  test("schema: tailscale_url is optional and old responses without it still parse", () => {
    const oldResponse = {
      server_id: "srv-1",
      name: "Cashier",
      lan_url: "http://192.168.1.10:3001",
      remote_url: "",
    };
    expect(connectionInfoSchema.parse(oldResponse)).toEqual(oldResponse);

    const withTs = { ...oldResponse, tailscale_url: "http://100.64.0.2:3001" };
    expect(connectionInfoSchema.parse(withTs)).toEqual(withTs);
  });

  test("tailscale_url absent when getter missing/returns undefined; present for paired device when listener running; absent from public /server-info; pair_url/QR unchanged", async () => {
    const db = freshDb();
    const app = await buildApp({
      db,
      localSetupToken: LOCAL_TOKEN,
      dataDir: ":memory:",
      lanUrl: "http://192.168.1.10:3001",
      // no getTailscaleUrl => tailscale off/missing
    });
    await app.listen({ host: "127.0.0.1", port: 0 });
    const addr = app.server.address();
    if (!addr || typeof addr !== "object") throw new Error("no addr");
    const base = `http://127.0.0.1:${addr.port}`;
    cleanups.push(async () => { await app.close(); db.close(); });

    const setup = await postJson(`${base}/api/v1/setup`, { password: OWNER_PASSWORD, shop_name: "متجر" });
    expect(setup.status).toBe(201);
    const ownerLogin = await postJson(`${base}/api/v1/auth/login`, { secret: OWNER_PASSWORD }, { "x-cashier-local-token": LOCAL_TOKEN });
    expect(ownerLogin.status).toBe(200);
    const owner = ownerLogin.body as { owner_token: string };

    // Pair a device (as real pairing flow).
    const codeRes = await postJson(`${base}/api/v1/pairing-codes`, { kind: "mobile" }, { "x-cashier-local-token": LOCAL_TOKEN, "x-owner-token": owner.owner_token });
    expect(codeRes.status).toBe(201);
    const code = (codeRes.body as { code: string; pair_url: string }).code;
    const pair = await postJson(`${base}/api/v1/devices/pair`, { code, name: "جوال" });
    expect(pair.status).toBe(201);
    const paired = pair.body as { token: string; server: Record<string, unknown>; pair_url?: string };

    // connection-info (paired device) - tailscale absent because no listener/getter.
    const conn = await getJson(`${base}/api/v1/connection-info`, { "x-device-token": paired.token });
    expect(conn.status).toBe(200);
    expect(conn.body).toMatchObject({
      server_id: expect.any(String),
      name: "متجر",
      lan_url: "http://192.168.1.10:3001",
      remote_url: "",
    });
    expect(Object.prototype.hasOwnProperty.call(conn.body, "tailscale_url")).toBe(false);

    // public server-info must not expose tailscale_url
    const pub = await getJson(`${base}/api/v1/server-info`);
    expect(pub.status).toBe(200);
    expect(pub.body).toEqual({ server_id: (conn.body as any).server_id, name: "متجر" });
    expect(Object.prototype.hasOwnProperty.call(pub.body, "tailscale_url")).toBe(false);

    // pair response server info must not expose tailscale_url
    expect(Object.prototype.hasOwnProperty.call(paired.server, "tailscale_url")).toBe(false);

    // pairing link/QR (pair_url) remains unchanged and contains no tailscale
    const codeRes2 = await postJson(`${base}/api/v1/pairing-codes`, { kind: "mobile" }, { "x-cashier-local-token": LOCAL_TOKEN, "x-owner-token": owner.owner_token });
    const pairUrl = (codeRes2.body as { pair_url: string }).pair_url;
    expect(pairUrl).toContain("lan=http%3A%2F%2F192.168.1.10%3A3001");
    expect(pairUrl).not.toContain("tailscale");
    expect(pairUrl).not.toContain("100.");
  });

  test("tailscale_url present only when listener actually running, uses actual listener address; becomes absent after listener stops", async () => {
    // Real listener to simulate tailscale bind.
    const tsServer = http.createServer((_req, res) => { res.statusCode = 404; res.end(); });
    const tsPort = await listen(tsServer, "127.0.0.1", 0);
    cleanups.push(async () => { await closeServer(tsServer); });

    let running = true;
    const getTailscaleUrl = () => {
      if (!running || !tsServer.listening) return undefined;
      const a = tsServer.address();
      if (!a || typeof a !== "object") return undefined;
      return `http://${a.address}:${a.port}`;
    };

    const db = freshDb();
    const app = await buildApp({
      db,
      localSetupToken: LOCAL_TOKEN,
      dataDir: ":memory:",
      lanUrl: "http://192.168.1.10:3001",
      getTailscaleUrl,
    });
    await app.listen({ host: "127.0.0.1", port: 0 });
    const addr = app.server.address();
    if (!addr || typeof addr !== "object") throw new Error("no addr");
    const base = `http://127.0.0.1:${addr.port}`;
    cleanups.push(async () => { await app.close(); db.close(); });

    const setup = await postJson(`${base}/api/v1/setup`, { password: OWNER_PASSWORD, shop_name: "متجر" });
    expect(setup.status).toBe(201);
    const ownerLogin = await postJson(`${base}/api/v1/auth/login`, { secret: OWNER_PASSWORD }, { "x-cashier-local-token": LOCAL_TOKEN });
    const owner = ownerLogin.body as { owner_token: string };
    const codeRes = await postJson(`${base}/api/v1/pairing-codes`, { kind: "mobile" }, { "x-cashier-local-token": LOCAL_TOKEN, "x-owner-token": owner.owner_token });
    const pair = await postJson(`${base}/api/v1/devices/pair`, { code: (codeRes.body as any).code, name: "جوال" });
    const token = (pair.body as any).token as string;

    const conn = await getJson(`${base}/api/v1/connection-info`, { "x-device-token": token });
    expect(conn.status).toBe(200);
    expect(conn.body).toMatchObject({
      server_id: expect.any(String),
      name: "متجر",
      lan_url: "http://192.168.1.10:3001",
      remote_url: "",
      tailscale_url: `http://127.0.0.1:${tsPort}`,
    });

    // After stop: getter returns undefined => field absent (not stale last-known address).
    running = false;
    await closeServer(tsServer);
    const afterStop = await getJson(`${base}/api/v1/connection-info`, { "x-device-token": token });
    expect(afterStop.status).toBe(200);
    expect(Object.prototype.hasOwnProperty.call(afterStop.body, "tailscale_url")).toBe(false);
    expect(afterStop.body).toMatchObject({
      lan_url: "http://192.168.1.10:3001",
      remote_url: "",
    });
  });

  test("remote source (flag on): /connection-info blocked with REMOTE_ACTION_BLOCKED when auth_enforced is off AND when on", async () => {
    // Setup a real remote listener (non-loopback) so request is classified remote.
    const os = await import("node:os");
    let remoteHost: string | undefined;
    for (const entries of Object.values(os.networkInterfaces())) {
      for (const entry of entries ?? []) {
        if ((entry as any).family === "IPv4" && !(entry as any).internal) { remoteHost = (entry as any).address; break; }
      }
      if (remoteHost) break;
    }
    if (!remoteHost) return; // cannot bind non-loopback in this env

    const tsServer = http.createServer((_req, res) => { res.statusCode = 404; res.end(); });
    const tsPort = await listen(tsServer, remoteHost, 0);
    cleanups.push(async () => { await closeServer(tsServer); });

    const db = freshDb();
    const lanListeners: Array<{ host: string; port: number }> = [];
    const tailscaleListeners: Array<{ host: string; port: number }> = [];
    const prev = process.env.CASHIER_REMOTE_OWNER_ONLY;
    process.env.CASHIER_REMOTE_OWNER_ONLY = "1";
    cleanups.push(async () => {
      if (prev === undefined) delete process.env.CASHIER_REMOTE_OWNER_ONLY;
      else process.env.CASHIER_REMOTE_OWNER_ONLY = prev;
    });

    const app = await buildApp({
      db,
      localSetupToken: LOCAL_TOKEN,
      dataDir: ":memory:",
      lanUrl: "http://192.168.1.10:3001",
      lanListeners,
      tailscaleListeners,
      getTailscaleUrl: () => {
        if (!tsServer.listening) return undefined;
        const a = tsServer.address();
        if (!a || typeof a !== "object") return undefined;
        return `http://${a.address}:${a.port}`;
      },
    });
    await app.listen({ host: "127.0.0.1", port: 0 });
    const lanAddr = app.server.address();
    if (!lanAddr || typeof lanAddr !== "object") throw new Error("no lan addr");
    lanListeners.splice(0, lanListeners.length, { host: "127.0.0.1", port: lanAddr.port });

    // Remote listener forwards into the same Fastify server.
    const remoteServer = http.createServer((req, res) => { (app.server as http.Server).emit("request", req, res); });
    const remotePort = await listen(remoteServer, remoteHost, 0);
    tailscaleListeners.splice(0, tailscaleListeners.length, { host: remoteHost, port: remotePort });
    cleanups.push(async () => { await closeServer(remoteServer); await app.close(); db.close(); });

    const lanBase = `http://127.0.0.1:${lanAddr.port}`;
    const remoteBase = `http://${remoteHost}:${remotePort}`;

    // Setup + owner + device pairing on LAN.
    await postJson(`${lanBase}/api/v1/setup`, { password: OWNER_PASSWORD, shop_name: "متجر" });
    const ownerLogin = await postJson(`${lanBase}/api/v1/auth/login`, { secret: OWNER_PASSWORD }, { "x-cashier-local-token": LOCAL_TOKEN });
    const owner = ownerLogin.body as { owner_token: string; session_token: string };
    const codeRes = await postJson(`${lanBase}/api/v1/pairing-codes`, { kind: "mobile" }, { "x-cashier-local-token": LOCAL_TOKEN, "x-owner-token": owner.owner_token });
    const pair = await postJson(`${lanBase}/api/v1/devices/pair`, { code: (codeRes.body as any).code, name: "جوال" });
    const token = (pair.body as any).token as string;

    // Case A: auth_enforced OFF + remote + flag on => REMOTE_ACTION_BLOCKED.
    const beforeEnforce = await getJson(`${remoteBase}/api/v1/connection-info`, { "x-device-token": token });
    expect(beforeEnforce.status).toBe(403);
    expect(beforeEnforce.body).toMatchObject({ code: "REMOTE_ACTION_BLOCKED" });

    // Enable auth_enforced (prereqs).
    const staffCreate = await postJson(`${lanBase}/api/v1/users`, { name: "كاشير", role: "cashier", pin: "1234" }, { "x-cashier-local-token": LOCAL_TOKEN, "x-owner-token": owner.owner_token });
    const staff = staffCreate.body as { id: number };
    await fetch(`${lanBase}/api/v1/users/${staff.id}/permissions`, { method:"PUT", headers:{ "content-type":"application/json", "x-cashier-local-token": LOCAL_TOKEN, "x-owner-token": owner.owner_token }, body: JSON.stringify({ permissions:["page.home"] }) });
    const enforceRes = await fetch(`${lanBase}/api/v1/settings/auth-enforced`, { method:"PUT", headers:{ "content-type":"application/json", "x-cashier-local-token": LOCAL_TOKEN, "x-owner-token": owner.owner_token }, body: JSON.stringify({ enabled:true }) });
    expect(enforceRes.status).toBe(200);

    // Case B: auth_enforced ON + remote + flag on => REMOTE_ACTION_BLOCKED.
    // /connection-info is not allowlisted on remote (decision: do not expose connection-info over remote).
    const afterEnforce = await getJson(`${remoteBase}/api/v1/connection-info`, { "x-device-token": token });
    expect(afterEnforce.status).toBe(403);
    expect(afterEnforce.body).toMatchObject({ code: "REMOTE_ACTION_BLOCKED" });
  });

  test("LAN still returns tailscale_url for paired device when listener is actually running (unchanged)", async () => {
    const tsServer = http.createServer((_req, res) => { res.statusCode = 404; res.end(); });
    const tsPort = await listen(tsServer, "127.0.0.1", 0);
    cleanups.push(async () => { await closeServer(tsServer); });

    const db = freshDb();
    const app = await buildApp({
      db,
      localSetupToken: LOCAL_TOKEN,
      dataDir: ":memory:",
      lanUrl: "http://192.168.1.10:3001",
      getTailscaleUrl: () => {
        if (!tsServer.listening) return undefined;
        const a = tsServer.address();
        if (!a || typeof a !== "object") return undefined;
        return `http://${a.address}:${a.port}`;
      },
    });
    await app.listen({ host: "127.0.0.1", port: 0 });
    const addr = app.server.address();
    if (!addr || typeof addr !== "object") throw new Error("no addr");
    const base = `http://127.0.0.1:${addr.port}`;
    cleanups.push(async () => { await app.close(); db.close(); });

    await postJson(`${base}/api/v1/setup`, { password: OWNER_PASSWORD, shop_name: "متجر" });
    const ownerLogin = await postJson(`${base}/api/v1/auth/login`, { secret: OWNER_PASSWORD }, { "x-cashier-local-token": LOCAL_TOKEN });
    const owner = ownerLogin.body as { owner_token: string };
    const codeRes = await postJson(`${base}/api/v1/pairing-codes`, { kind: "mobile" }, { "x-cashier-local-token": LOCAL_TOKEN, "x-owner-token": owner.owner_token });
    const pair = await postJson(`${base}/api/v1/devices/pair`, { code: (codeRes.body as any).code, name: "جوال" });
    const token = (pair.body as any).token as string;

    const conn = await getJson(`${base}/api/v1/connection-info`, { "x-device-token": token });
    expect(conn.status).toBe(200);
    expect(conn.body).toMatchObject({
      lan_url: "http://192.168.1.10:3001",
      remote_url: "",
      tailscale_url: `http://127.0.0.1:${tsPort}`,
    });
  });
});