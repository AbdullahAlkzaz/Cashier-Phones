import http from "node:http";
import path from "node:path";
import type { FastifyInstance } from "fastify";
import { buildApp } from "./app.js";
import { bindTargets, findLanHosts, findTailscaleHost, isTailscaleIpv4, loadConfig, type BindTarget, type Config } from "./config.js";
import { migrate, type Db } from "./db/index.js";
import { createLiveDb } from "./db/liveDb.js";
import { vitestDataDir } from "./db/pathGuard.js";
import { startLanWatcher, type LanWatcher } from "./lanWatcher.js";
import { startBackupScheduler } from "./services/backupService.js";
import { syncBundledDeviceCatalog } from "./services/deviceCatalogSync.js";

export interface ServerRuntime {
  app: FastifyInstance;
  db: Db;
  config: Config;
  address: string;
  tailscaleAddress?: string;
  loopbackAddress?: string;
  stopBackups?: () => void;
}

export type ServerListen = (
  app: FastifyInstance,
  config: Config,
) => Promise<void>;

let active: ServerRuntime | undefined;
let starting: Promise<ServerRuntime> | undefined;
let stopping: Promise<void> | undefined;
let extraTailscaleServer: http.Server | undefined;
let extraLoopbackServer: http.Server | undefined;
let lanWatcher: LanWatcher | undefined;
let tailscaleRetryTimer: ReturnType<typeof setInterval> | undefined;
let activeTailscaleListeners: Array<{ host: string; port: number }> = [];

function currentTailscaleUrl(): string | undefined {
  if (!extraTailscaleServer?.listening) return undefined;
  const addr = extraTailscaleServer.address();
  if (!addr || typeof addr !== "object") return undefined;
  const host = addr.address.includes(":") ? `[${addr.address}]` : addr.address;
  return `http://${host}:${addr.port}`;
}

const TAILSCALE_RETRY_MS = 30_000;

function dbFile(dataDir: string): string {
  return dataDir === ":memory:" ? dataDir : path.join(dataDir, "cashier.db");
}

function formatAddress(app: FastifyInstance, config: Config): string {
  const address = app.server.address();
  if (address && typeof address === "object")
    return `http://${address.address}:${address.port}`;
  return `http://${config.host}:${config.port}`;
}

function formatHttpAddress(server: http.Server): string | undefined {
  const address = server.address();
  if (!address || typeof address !== "object") return undefined;
  return `http://${address.address}:${address.port}`;
}

async function listenExtraTailscale(
  app: FastifyInstance,
  target: BindTarget,
): Promise<http.Server> {
  const server = http.createServer((req, res) => {
    (app.server as http.Server).emit("request", req, res);
  });
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen({ host: target.host, port: target.port }, () => {
      server.off("error", reject);
      resolve();
    });
  });
  return server;
}

async function closeExtraTailscale(): Promise<void> {
  const server = extraTailscaleServer;
  extraTailscaleServer = undefined;
  if (!server) return;
  await new Promise<void>((resolve) => server.close(() => resolve()));
}

async function closeExtraLoopback(): Promise<void> {
  const server = extraLoopbackServer;
  extraLoopbackServer = undefined;
  if (!server) return;
  await new Promise<void>((resolve) => server.close(() => resolve()));
}

function stopTailscaleRetry(): void {
  if (tailscaleRetryTimer) clearInterval(tailscaleRetryTimer);
  tailscaleRetryTimer = undefined;
}

function startTailscaleRetry(
  app: FastifyInstance,
  config: Config,
  tailscaleListeners: Array<{ host: string; port: number }>,
): void {
  if (process.env.CASHIER_TAILSCALE_ENABLED !== "1") return;
  if (tailscaleRetryTimer) return;
  tailscaleRetryTimer = setInterval(() => {
    void (async () => {
      if (!active || extraTailscaleServer) return;
      const host = findTailscaleHost();
      if (!host || !isTailscaleIpv4(host)) return;
      try {
        const target: BindTarget = {
          kind: "tailscale",
          host,
          port: config.tailscale?.port ?? Number(process.env.CASHIER_TAILSCALE_PORT ?? config.port),
        };
        extraTailscaleServer = await listenExtraTailscale(app, target);
        const actual = extraTailscaleServer.address();
        tailscaleListeners.splice(0, tailscaleListeners.length, {
          host: actual && typeof actual === "object" ? actual.address : target.host,
          port: actual && typeof actual === "object" ? actual.port : target.port,
        });
        active.tailscaleAddress = formatHttpAddress(extraTailscaleServer);
        console.log(`[cashier] Tailscale listener attached on ${active.tailscaleAddress}`);
      } catch (error) {
        console.warn("[cashier] Tailscale listener retry failed", {
          code: (error as NodeJS.ErrnoException).code ?? "UNKNOWN",
        });
      }
    })();
  }, TAILSCALE_RETRY_MS);
  tailscaleRetryTimer.unref?.();
}

async function createRuntime(
  overrides: Partial<Config>,
  listen: ServerListen = async (app, config) => {
    await app.listen({ port: config.port, host: config.host });
  },
): Promise<ServerRuntime> {
  const config = loadConfig(process.env, overrides);
  const live = createLiveDb(dbFile(config.dataDir));
  const db: Db = live.db;
  let app: FastifyInstance | undefined;

  try {
    const applied = migrate(db);
    if (applied.length) console.log("migrations applied:", applied.join(", "));
    try {
      const catalogSync = syncBundledDeviceCatalog(db);
      if (catalogSync.status === "applied") {
        console.log(
          `[catalog] synced (${catalogSync.brandsInserted} brands, ${catalogSync.modelsInserted} models added, ${catalogSync.modelsUpdated} updated)`,
        );
      } else if (catalogSync.status === "failed") {
        console.warn("[catalog] sync failed; continuing without blocking server:", catalogSync.reason);
      }
    } catch (err) {
      console.warn("[catalog] sync failed; continuing without blocking server:", err);
    }
    const targets = bindTargets(config);
    const lanListeners: Array<{ host: string; port: number }> = [
      { host: config.host, port: config.port },
    ];
    const tailscaleListeners: Array<{ host: string; port: number }> = targets
      .filter((target) => target.kind === "tailscale")
      .map((target) => ({ host: target.host, port: target.port }));
    activeTailscaleListeners = tailscaleListeners;
    app = await buildApp({
      db,
      localSetupToken: config.localSetupToken,
      dataDir: config.dataDir,
      reloadDatabase: live.replaceFromFile,
      lanUrl: `http://${config.host}:${config.port}`,
      lanListeners,
      tailscaleListeners,
      getTailscaleUrl: currentTailscaleUrl,
      // A real loopback listener means loopback peers must authenticate like anyone else.
      trustLoopback: !config.loopback,
      imageDir:
        config.dataDir === ":memory:"
          ? path.join(
              process.env.VITEST ? vitestDataDir() : path.resolve("data"),
              "images",
            )
          : path.join(config.dataDir, "images"),
    });
    await listen(app, config);
    // Use actual bound LAN address for fail-closed source classification.
    const bound = app.server.address();
    if (bound && typeof bound === "object") {
      lanListeners.splice(0, lanListeners.length, { host: bound.address, port: bound.port });
    }

    let tailscaleAddress: string | undefined;
    const tailscaleTarget = targets.find((target) => target.kind === "tailscale");
    if (tailscaleTarget) {
      try {
        extraTailscaleServer = await listenExtraTailscale(app, tailscaleTarget);
        const actual = extraTailscaleServer.address();
        tailscaleListeners.splice(0, tailscaleListeners.length, {
          host: actual && typeof actual === "object" ? actual.address : tailscaleTarget.host,
          port: actual && typeof actual === "object" ? actual.port : tailscaleTarget.port,
        });
        tailscaleAddress = formatHttpAddress(extraTailscaleServer);
        console.log(`[cashier] Tailscale listener on ${tailscaleAddress}`);
      } catch (error) {
        console.warn("[cashier] Tailscale listener unavailable at startup; continuing with LAN only", {
          code: (error as NodeJS.ErrnoException).code ?? "UNKNOWN",
        });
      }
    } else if (process.env.CASHIER_TAILSCALE_ENABLED === "1") {
      // Flag is on but no interface was found during config load; startServer will schedule retry.
      console.warn("[cashier] Tailscale enabled but no interface detected at startup; will retry");
    }

    let loopbackAddress: string | undefined;
    const loopbackTarget = targets.find((target) => target.kind === "loopback");
    if (loopbackTarget) {
      try {
        extraLoopbackServer = await listenExtraTailscale(app, loopbackTarget);
        loopbackAddress = formatHttpAddress(extraLoopbackServer);
        console.log(`[cashier] Loopback listener on ${loopbackAddress}`);
      } catch (error) {
        console.warn("[cashier] Loopback listener unavailable; desktop keeps using the LAN address", {
          code: (error as NodeJS.ErrnoException).code ?? "UNKNOWN",
        });
      }
    }

    // Follow the PC's LAN address when the router/Wi-Fi changes. Off when the address was
    // pinned explicitly (CASHIER_HOST / override) or CASHIER_LAN_WATCH=0.
    const lanPinned = Boolean(overrides.host ?? process.env.CASHIER_HOST?.trim());
    const primaryLan = lanListeners[0];
    if (!lanPinned && process.env.CASHIER_LAN_WATCH !== "0" && primaryLan && primaryLan.port > 0) {
      const liveApp = app;
      lanWatcher = startLanWatcher({
        port: primaryLan.port,
        primary: primaryLan.host,
        listeners: lanListeners,
        getHosts: () => findLanHosts().slice(0, 1),
        listen: (host, port) => listenExtraTailscale(liveApp, { kind: "lan", host, port }),
        log: (message, meta) => console.log(`[cashier] ${message}`, meta ?? ""),
      });
    }

    const stopBackups =
      config.dataDir === ":memory:"
        ? undefined
        : startBackupScheduler({
            db,
            dataDir: config.dataDir,
            imageDir: path.join(config.dataDir, "images"),
            onError: (error) => console.error("Daily backup failed", error),
          });
    return { app, db, config, stopBackups, address: formatAddress(app, config), tailscaleAddress, loopbackAddress };
  } catch (error) {
    await lanWatcher?.stop();
    lanWatcher = undefined;
    await closeExtraTailscale();
    await closeExtraLoopback();
    if (app) await app.close().catch(() => undefined);
    db.close();
    throw error;
  }
}

export function startServer(
  overrides: Partial<Config> = {},
  listen?: ServerListen,
): Promise<ServerRuntime> {
  if (active) return Promise.resolve(active);
  if (starting) return starting;

  starting = createRuntime(overrides, listen).then((runtime) => {
    active = runtime;
    if (process.env.CASHIER_TAILSCALE_ENABLED === "1" && !runtime.tailscaleAddress)
      startTailscaleRetry(runtime.app, runtime.config, activeTailscaleListeners);
    return runtime;
  });
  const result = starting.finally(() => {
    starting = undefined;
  });
  starting = result;
  return result;
}

export function stopServer(): Promise<void> {
  if (stopping) return stopping;
  stopping = (async () => {
    if (starting) await starting.catch(() => undefined);
    const runtime = active;
    active = undefined;
    if (!runtime) return;
    stopTailscaleRetry();
    await lanWatcher?.stop();
    lanWatcher = undefined;
    await closeExtraTailscale();
    await closeExtraLoopback();
    runtime.stopBackups?.();
    await runtime.app.close();
    runtime.db.close();
  })().finally(() => {
    stopping = undefined;
  });
  return stopping;
}

export function isServerRunning(): boolean {
  return active !== undefined;
}
