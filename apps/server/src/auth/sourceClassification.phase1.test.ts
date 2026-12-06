import http from "node:http";
import os from "node:os";
import { afterEach, describe, expect, test } from "vitest";
import { buildApp } from "../app.js";
import { findTailscaleHost, isTailscaleIpv4, loadConfig } from "../config.js";
import { requestSource } from "./requestContext.js";
import { freshDb } from "../testUtils.js";

const LOCAL_TOKEN = "b".repeat(64);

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

async function getJson(url: string, headers?: Record<string, string>): Promise<{ status: number; body: unknown }> {
  const res = await fetch(url, { headers });
  const body = (await res.json()) as unknown;
  return { status: res.status, body };
}

describe("phase 1: request source classification by listener (flagged)", () => {
  const cleanups: Array<() => Promise<void>> = [];
  afterEach(async () => {
    while (cleanups.length) await cleanups.pop()!();
  });

  test("config: tailscale CGNAT classification is separate from LAN private ranges", () => {
    expect(isTailscaleIpv4("100.64.0.1")).toBe(true);
    expect(isTailscaleIpv4("100.127.255.254")).toBe(true);
    expect(isTailscaleIpv4("100.63.0.1")).toBe(false);
    expect(isTailscaleIpv4("100.128.0.1")).toBe(false);
    expect(isTailscaleIpv4("192.168.1.10")).toBe(false);
    expect(isTailscaleIpv4("10.0.0.1")).toBe(false);

    expect(findTailscaleHost({})).toBeUndefined();
    expect(
      findTailscaleHost({
        lo0: [{ address: "127.0.0.1", family: "IPv4", internal: true } as never],
        utun9: [{ address: "100.101.102.103", family: "IPv4", internal: false } as never],
      }),
    ).toBe("100.101.102.103");
  });

  test("flag off: loadConfig keeps single LAN bind and no tailscale target (existing behavior)", () => {
    const cfg = loadConfig(
      {
        CASHIER_HOST: "192.168.1.10",
        CASHIER_PORT: "4800",
        CASHIER_DATA_DIR: ":memory:",
      },
      {},
    );

    expect(cfg.host).toBe("192.168.1.10");
    expect(cfg.port).toBe(4800);
    expect(cfg.tailscale).toBeUndefined();
  });

  test("flag on + no tailscale interface/host: config keeps LAN and does not throw (no boot break)", () => {
    const cfg = loadConfig(
      {
        CASHIER_HOST: "192.168.1.10",
        CASHIER_PORT: "4800",
        CASHIER_DATA_DIR: ":memory:",
        CASHIER_TAILSCALE_ENABLED: "1",
        CASHIER_TAILSCALE_HOST: "",
      },
      {},
    );

    expect(cfg.host).toBe("192.168.1.10");
    expect(cfg.port).toBe(4800);
    if (cfg.tailscale) {
      expect(isTailscaleIpv4(cfg.tailscale.host)).toBe(true);
      expect(cfg.tailscale.port).toBe(4800);
    }
  });

  test("flag on + explicit tailscale host: adds secondary bind target without changing LAN", () => {
    const cfg = loadConfig(
      {
        CASHIER_HOST: "192.168.1.10",
        CASHIER_PORT: "4800",
        CASHIER_DATA_DIR: ":memory:",
        CASHIER_TAILSCALE_ENABLED: "1",
        CASHIER_TAILSCALE_HOST: "100.88.77.66",
      },
      {},
    );

    expect(cfg.host).toBe("192.168.1.10");
    expect(cfg.tailscale).toEqual({ kind: "tailscale", host: "100.88.77.66", port: 4800 });
  });

  test("loopback is classified lan always (even with spoofed tunnel headers and even if LAN config differs)", async () => {
    const db = freshDb();
    const app = await buildApp({
      db,
      localSetupToken: LOCAL_TOKEN,
      dataDir: ":memory:",
      lanListeners: [{ host: "192.168.1.10", port: 4800 }],
      tailscaleListeners: [],
    });
    app.get("/__test/source", async (req) => ({ source: requestSource(req) }));
    await app.ready();
    cleanups.push(async () => {
      await app.close();
      db.close();
    });

    // CHANGED (before): "source is lan because unknown listener defaulted to lan".
    // CHANGED (after):  "source is lan because loopback is an explicit exception (local desktop/tests)".
    // Reason: fail-closed classification; loopback must remain lan.
    const res = await app.inject({
      method: "GET",
      url: "/__test/source",
      headers: {
        "x-forwarded-for": "203.0.113.10",
        "cf-connecting-ip": "203.0.113.10",
        forwarded: "for=203.0.113.10",
      },
      remoteAddress: "127.0.0.1",
    });

    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ source: "lan" });
  });

  test("fail-closed: non-loopback not matching configured LAN is remote; configured LAN IP is lan", async () => {
    const lanIp = nonLoopbackIpv4();
    if (!lanIp) return;

    // Remote listener on a real non-loopback IP, not configured as LAN.
    const db = freshDb();
    const lanListeners: Array<{ host: string; port: number }> = [{ host: "127.0.0.1", port: 65534 }];
    const tailscaleListeners: Array<{ host: string; port: number }> = [];
    const app = await buildApp({
      db,
      localSetupToken: LOCAL_TOKEN,
      dataDir: ":memory:",
      lanListeners,
      tailscaleListeners,
    });
    app.get("/__test/source", async (req) => ({ source: requestSource(req) }));
    await app.listen({ host: "127.0.0.1", port: 0 });
    cleanups.push(async () => { await app.close(); db.close(); });
    const lanAddr = app.server.address();
    if (!lanAddr || typeof lanAddr !== "object") throw new Error("missing LAN address");
    lanListeners.splice(0, lanListeners.length, { host: "127.0.0.1", port: lanAddr.port });

    const remoteServer = http.createServer((req, res) => {
      (app.server as http.Server).emit("request", req, res);
    });
    const remotePort = await listen(remoteServer, lanIp, 0);
    cleanups.push(() => closeServer(remoteServer));

    // CHANGED (before): unknown listener defaulted to lan => expected {source:"lan"}.
    // CHANGED (after):  non-loopback not matching configured LAN => remote (fail-closed).
    // Reason: condition 1.
    const remoteRes = await getJson(`http://${lanIp}:${remotePort}/__test/source`);
    expect(remoteRes.status).toBe(200);
    expect(remoteRes.body).toEqual({ source: "remote" });

    // Loopback remains lan.
    const loopbackRes = await getJson(`http://127.0.0.1:${lanAddr.port}/__test/source`);
    expect(loopbackRes.status).toBe(200);
    expect(loopbackRes.body).toEqual({ source: "lan" });

    // Configured LAN IP is lan (same listener address configured).
    const db2 = freshDb();
    const lanListeners2: Array<{ host: string; port: number }> = [{ host: lanIp, port: 0 }];
    const app2 = await buildApp({
      db: db2,
      localSetupToken: LOCAL_TOKEN,
      dataDir: ":memory:",
      lanListeners: lanListeners2,
      tailscaleListeners: [],
    });
    app2.get("/__test/source", async (req) => ({ source: requestSource(req) }));
    await app2.ready();
    cleanups.push(async () => { await app2.close(); db2.close(); });
    const lanServer2 = http.createServer((req, res) => { (app2.server as http.Server).emit("request", req, res); });
    const lanPort2 = await listen(lanServer2, lanIp, 0);
    lanListeners2.splice(0, lanListeners2.length, { host: lanIp, port: lanPort2 });
    cleanups.push(() => closeServer(lanServer2));

    const lanIpRes = await getJson(`http://${lanIp}:${lanPort2}/__test/source`);
    expect(lanIpRes.status).toBe(200);
    expect(lanIpRes.body).toEqual({ source: "lan" });
  });
});
