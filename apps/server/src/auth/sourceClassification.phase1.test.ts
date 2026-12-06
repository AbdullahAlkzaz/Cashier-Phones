import http from "node:http";
import { afterEach, describe, expect, test } from "vitest";
import { buildApp } from "../app.js";
import { findTailscaleHost, isTailscaleIpv4, loadConfig } from "../config.js";
import { requestSource } from "./requestContext.js";
import { freshDb } from "../testUtils.js";

const LOCAL_TOKEN = "b".repeat(64);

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
        // explicit empty host means "try autodetect"; on machines without tailscale this becomes absent
        CASHIER_TAILSCALE_HOST: "",
      },
      {},
    );

    expect(cfg.host).toBe("192.168.1.10");
    expect(cfg.port).toBe(4800);
    // Either absent (normal case) or present only if a real 100.64.x exists on host.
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

  test("flag off: source is lan even when request carries spoofed tunnel headers (no behavior change)", async () => {
    const db = freshDb();
    const app = await buildApp({
      db,
      localSetupToken: LOCAL_TOKEN,
      dataDir: ":memory:",
      tailscaleListeners: [], // flag off
    });
    app.get("/__test/source", async (req) => ({ source: requestSource(req) }));
    await app.ready();
    cleanups.push(async () => {
      await app.close();
      db.close();
    });

    const res = await app.inject({
      method: "GET",
      url: "/__test/source",
      headers: {
        "x-forwarded-for": "203.0.113.10",
        "cf-connecting-ip": "203.0.113.10",
        forwarded: "for=203.0.113.10",
      },
      remoteAddress: "192.168.1.55",
    });

    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ source: "lan" });
  });

  test("real listeners: LAN listener classified lan even with spoofed tunnel headers; tailscale listener classified tailscale", async () => {
    // Pre-allocate a port for the simulated Tailscale listener so we can pass
    // listener metadata into buildApp before listening.
    const probe = http.createServer();
    const tailscalePort = await listen(probe, "127.0.0.1", 0);
    await closeServer(probe);

    const db = freshDb();
    const app = await buildApp({
      db,
      localSetupToken: LOCAL_TOKEN,
      dataDir: ":memory:",
      tailscaleListeners: [{ host: "127.0.0.1", port: tailscalePort }],
    });
    app.get("/__test/source", async (req) => ({ source: requestSource(req) }));
    await app.listen({ host: "127.0.0.1", port: 0 });
    cleanups.push(async () => {
      await app.close();
      db.close();
    });

    const lanAddr = app.server.address();
    if (!lanAddr || typeof lanAddr !== "object") throw new Error("missing LAN address");

    // Secondary real HTTP listener forwards to same Fastify app (simulated Tailscale listener).
    const tailscaleServer = http.createServer((req, res) => {
      (app.server as http.Server).emit("request", req, res);
    });
    await new Promise<void>((resolve, reject) => {
      tailscaleServer.once("error", reject);
      tailscaleServer.listen({ host: "127.0.0.1", port: tailscalePort }, () => {
        tailscaleServer.off("error", reject);
        resolve();
      });
    });
    cleanups.push(() => closeServer(tailscaleServer));

    const lanRes = await getJson(`http://127.0.0.1:${lanAddr.port}/__test/source`, {
      "x-forwarded-for": "203.0.113.10",
      "cf-connecting-ip": "203.0.113.10",
      forwarded: "for=203.0.113.10",
    });
    expect(lanRes.status).toBe(200);
    expect(lanRes.body).toEqual({ source: "lan" });

    const tsRes = await getJson(`http://127.0.0.1:${tailscalePort}/__test/source`);
    expect(tsRes.status).toBe(200);
    expect(tsRes.body).toEqual({ source: "tailscale" });
  });
});
