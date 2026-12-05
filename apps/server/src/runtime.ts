import path from "node:path";
import type { FastifyInstance } from "fastify";
import { buildApp } from "./app.js";
import { loadConfig, type Config } from "./config.js";
import { migrate, type Db } from "./db/index.js";
import { createLiveDb } from "./db/liveDb.js";
import { vitestDataDir } from "./db/pathGuard.js";
import { startBackupScheduler } from "./services/backupService.js";

export interface ServerRuntime {
  app: FastifyInstance;
  db: Db;
  config: Config;
  address: string;
  stopBackups?: () => void;
}

export type ServerListen = (
  app: FastifyInstance,
  config: Config,
) => Promise<void>;

let active: ServerRuntime | undefined;
let starting: Promise<ServerRuntime> | undefined;
let stopping: Promise<void> | undefined;

function dbFile(dataDir: string): string {
  return dataDir === ":memory:" ? dataDir : path.join(dataDir, "cashier.db");
}

function formatAddress(app: FastifyInstance, config: Config): string {
  const address = app.server.address();
  if (address && typeof address === "object")
    return `http://${address.address}:${address.port}`;
  return `http://${config.host}:${config.port}`;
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
    app = await buildApp({
      db,
      localSetupToken: config.localSetupToken,
      dataDir: config.dataDir,
      reloadDatabase: live.replaceFromFile,
      lanUrl: `http://${config.host}:${config.port}`,
      imageDir:
        config.dataDir === ":memory:"
          ? path.join(
              process.env.VITEST ? vitestDataDir() : path.resolve("data"),
              "images",
            )
          : path.join(config.dataDir, "images"),
    });
    await listen(app, config);
    const stopBackups =
      config.dataDir === ":memory:"
        ? undefined
        : startBackupScheduler({
            db,
            dataDir: config.dataDir,
            imageDir: path.join(config.dataDir, "images"),
            onError: (error) => console.error("Daily backup failed", error),
          });
    return { app, db, config, stopBackups, address: formatAddress(app, config) };
  } catch (error) {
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
