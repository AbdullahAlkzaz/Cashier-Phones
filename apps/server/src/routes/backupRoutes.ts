import type { FastifyInstance, FastifyRequest } from "fastify";
import type { Db } from "../db/index.js";
import * as backup from "../services/backupService.js";

export interface RestoreGate {
  readonly active: boolean;
  begin(): void;
  end(): void;
}

/** Per-app flag; no module-level state, so tests and servers stay independent. */
export function createRestoreGate(): RestoreGate {
  let active = false;
  return {
    get active() {
      return active;
    },
    begin() {
      active = true;
    },
    end() {
      active = false;
    },
  };
}

const RESTORE_PATH = /^\/api\/v1\/backups\/[^/]+\/restore\/?$/;

export function isRestorePath(url: string): boolean {
  return RESTORE_PATH.test(url.split("?")[0] ?? "");
}

export interface BackupRouteDeps {
  db: Db;
  dataDir: string;
  imageDir: string;
  reloadDatabase: (sourceFile: string) => void | Promise<void>;
  requireOwner: (req: FastifyRequest) => Promise<void>;
  deviceName: (req: FastifyRequest) => string | undefined;
  restoreGate: RestoreGate;
}

export function registerBackupRoutes(app: FastifyInstance, deps: BackupRouteDeps): void {
  const owner = { preHandler: deps.requireOwner };
  const P = "/api/v1/backups";
  const common = () => ({ db: deps.db, dataDir: deps.dataDir, imageDir: deps.imageDir });

  app.get(P, owner, async () => ({ items: await backup.listBackups(deps.dataDir) }));
  app.post(P, owner, async (req, reply) =>
    reply.status(201).send(
      await backup.createBackup({
        ...common(),
        deviceName: deps.deviceName(req),
      }),
    ),
  );
  app.post(`${P}/:id/restore`, owner, async (req) => {
    const { id } = req.params as { id: string };
    deps.restoreGate.begin();
    try {
      return await backup.restoreBackup({
        ...common(),
        id,
        reloadDatabase: deps.reloadDatabase,
        deviceName: deps.deviceName(req),
      });
    } finally {
      deps.restoreGate.end();
    }
  });
}
