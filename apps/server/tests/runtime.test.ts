import { afterEach, describe, expect, it } from "vitest";
import type { FastifyInstance } from "fastify";
import { findLanHost } from "../src/config.js";
import { isServerRunning, startServer, stopServer } from "../src/runtime.js";

afterEach(async () => {
  await stopServer();
});

describe("embedded server runtime", () => {
  it("selects a private LAN address and ignores public interfaces", () => {
    expect(findLanHost({
      en0: [
        { address: "203.0.113.8", netmask: "255.255.255.0", family: "IPv4", mac: "", internal: false, cidr: "203.0.113.8/24" },
        { address: "192.168.1.25", netmask: "255.255.255.0", family: "IPv4", mac: "", internal: false, cidr: "192.168.1.25/24" },
      ],
    })).toBe("192.168.1.25");
  });

  it("starts once, serves the existing API, and stops with the database", async () => {
    const fakeListen = async (app: FastifyInstance) => { await app.ready(); };
    const first = await startServer({ host: "127.0.0.1", port: 0, dataDir: ":memory:" }, fakeListen);
    const second = await startServer({ host: "127.0.0.1", port: 0, dataDir: ":memory:" }, fakeListen);

    expect(second).toBe(first);
    expect(isServerRunning()).toBe(true);
    expect((await first.app.inject("/api/v1/health")).statusCode).toBe(200);
    expect((await first.app.inject("/api/v1/setup/status")).statusCode).toBe(200);

    await stopServer();
    expect(isServerRunning()).toBe(false);
    expect(() => first.db.prepare("SELECT 1").get()).toThrow();
  });

  it("rejects wildcard network binding without creating a server", async () => {
    await expect(startServer({ host: "0.0.0.0", port: 0, dataDir: ":memory:" })).rejects.toThrow("non-wildcard");
    expect(isServerRunning()).toBe(false);
  });

  it("cleans up after a listen failure", async () => {
    const failingListen = async () => { throw new Error("listen failed"); };
    await expect(startServer({ host: "127.0.0.1", port: 0, dataDir: ":memory:" }, failingListen)).rejects.toThrow("listen failed");
    expect(isServerRunning()).toBe(false);
  });
});
