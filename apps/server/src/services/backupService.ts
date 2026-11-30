import fs from "node:fs/promises";
import {
  copyFileSync,
  createReadStream,
  createWriteStream,
  mkdtempSync,
  readdirSync,
  rmSync,
} from "node:fs";
import os from "node:os";
import path from "node:path";
import { pipeline } from "node:stream/promises";
import Database from "better-sqlite3";
import { migrationsDir, type Db } from "../db/index.js";
import { assertNotAppDataPath } from "../db/pathGuard.js";
import { AppError, Errors } from "../errors.js";
import { audit } from "./auditService.js";

/** One dated folder per backup: cashier.db + images/ (full files and thumbnails). */
const DAILY_ID = /^\d{14}-\d{3}$/;
const SAFETY_ID = /^pre-restore-\d{14}-\d{3}(?:-\d+)?$/;
const ANY_ID = new RegExp(`^(?:${DAILY_ID.source}|${SAFETY_ID.source})$`);
const KEEP_DAYS = 7;
export const FIRST_BACKUP_CHECK_MS = 60 * 1000;
const HOUR_MS = 60 * 60 * 1000;
const DAY_MS = 24 * HOUR_MS;

export interface BackupInfo {
  id: string;
  at: string;
  size_bytes: number;
  has_images: boolean;
  is_safety: boolean;
  warnings: string[];
}

export interface BackupDeps {
  dataDir: string;
  imageDir: string;
}

export function backupRoot(dataDir: string): string {
  assertNotAppDataPath(dataDir, "مجلد النسخ الاحتياطي");
  return path.join(dataDir, "backups");
}

function pathsFor(root: string, id: string) {
  const dir = path.join(root, id);
  return {
    root,
    dir,
    dbFile: path.join(dir, "cashier.db"),
    imagesDir: path.join(dir, "images"),
  };
}

function dailyId(at: Date): string {
  const stamp = at.toISOString().replace(/[-:T]/g, "").slice(0, 14);
  return `${stamp}-${String(at.getUTCMilliseconds()).padStart(3, "0")}`;
}

/** Backup IDs carry the exact UTC creation time; directory mtime can change after a copy/restore. */
function atFromId(id: string): string {
  const match = id.match(/^(?:pre-restore-)?(\d{14})-(\d{3})(?:-\d+)?$/);
  const stamp = match?.[1];
  if (!stamp) return "";
  return new Date(
    Date.UTC(
      Number(stamp.slice(0, 4)),
      Number(stamp.slice(4, 6)) - 1,
      Number(stamp.slice(6, 8)),
      Number(stamp.slice(8, 10)),
      Number(stamp.slice(10, 12)),
      Number(stamp.slice(12, 14)),
      Number(match?.[2] ?? 0),
    ),
  ).toISOString();
}

async function exists(target: string, directory = false): Promise<boolean> {
  try {
    const stat = await fs.stat(target);
    return directory ? stat.isDirectory() : stat.isFile();
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return false;
    throw error;
  }
}

async function dirSize(target: string): Promise<number> {
  let total = 0;
  let entries;
  try {
    entries = await fs.readdir(target, { withFileTypes: true });
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return 0;
    throw error;
  }
  for (const entry of entries) {
    const file = path.join(target, entry.name);
    if (entry.isDirectory()) total += await dirSize(file);
    else total += (await fs.stat(file)).size;
  }
  return total;
}

/** Streams each file; a file removed mid-copy is skipped without failing the backup. */
async function copyTree(
  source: string,
  destination: string,
  warnings: string[],
): Promise<void> {
  await fs.mkdir(destination, { recursive: true });
  let entries;
  try {
    entries = await fs.readdir(source, { withFileTypes: true });
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") {
      warnings.push("مجلد الصور غير موجود، أُنشئ مجلد صور فارغ في النسخة");
      return;
    }
    throw error;
  }
  for (const entry of entries) {
    const from = path.join(source, entry.name);
    const to = path.join(destination, entry.name);
    if (entry.isDirectory()) {
      await copyTree(from, to, warnings);
      continue;
    }
    try {
      await pipeline(createReadStream(from), createWriteStream(to));
    } catch (error) {
      await fs.rm(to, { force: true }).catch(() => undefined);
      if ((error as NodeJS.ErrnoException).code === "ENOENT") {
        warnings.push(`تم تخطي ${entry.name} لأنها حُذفت أثناء النسخ`);
        continue;
      }
      throw error;
    }
  }
}

function programMigrationNames(): string[] {
  // Same directory as migrate(): source ../db/migrations, bundle ../main/migrations.
  return readdirSync(migrationsDir())
    .filter((name) => name.endsWith(".sql"))
    .sort();
}

export interface ValidateBackupDeps {
  /** Base folder for the isolated copy; production uses os.tmpdir(). */
  tmpRoot?: string;
  /** Injectable so tests can simulate SQLite open errors. */
  open?: (file: string) => Database.Database;
  /** Receives the real reason; production writes to the server console. */
  log?: (reason: string, details?: Record<string, unknown>) => void;
}

function errorCode(error: unknown): string {
  return typeof error === "object" && error !== null && "code" in error
    ? String((error as { code: unknown }).code)
    : "";
}

function openFailure(error: unknown): AppError {
  const code = errorCode(error);
  const message = String(error);
  if (["EACCES", "EPERM", "SQLITE_AUTH", "SQLITE_READONLY"].includes(code))
    return Errors.backupAccessDenied();
  if (["ENOENT", "SQLITE_CANTOPEN"].includes(code)) return Errors.backupCantOpen();
  if (code === "SQLITE_NOTADB" || /not a database/i.test(message))
    return Errors.backupNotDatabase();
  if (code === "SQLITE_CORRUPT" || /malformed|corrupt/i.test(message))
    return Errors.backupCorrupt();
  return Errors.backupCantOpen();
}

/**
 * Read-only checks on a copy under os.tmpdir(): opening a WAL-mode backup can
 * create -wal/-shm next to the copy, never inside the backup folder. All checks
 * run before any write; the real reason is logged, not hidden behind one message.
 */
export function validateBackup(dbFile: string, deps: ValidateBackupDeps = {}): void {
  const tmpDir = mkdtempSync(path.join(deps.tmpRoot ?? os.tmpdir(), "cashier-validate-"));
  const copy = path.join(tmpDir, "cashier.db");
  let snapshot: Database.Database | undefined;
  const log =
    deps.log ??
    ((reason: string, details?: Record<string, unknown>) =>
      console.error("Backup validation failed:", reason, details ?? ""));

  try {
    try {
      copyFileSync(dbFile, copy);
    } catch (error) {
      log("copy", { dbFile, code: errorCode(error), message: String(error) });
      const code = errorCode(error);
      if (["EACCES", "EPERM"].includes(code)) throw Errors.backupAccessDenied();
      if (code === "ENOENT") throw Errors.backupNotFound();
      throw Errors.backupCantOpen();
    }

    try {
      snapshot = deps.open ? deps.open(copy) : new Database(copy, { fileMustExist: true });
    } catch (error) {
      log("open", { code: errorCode(error), message: String(error) });
      throw openFailure(error);
    }

    let stage = "integrity_check";
    let applied: string[] = [];
    let program: string[] = [];
    try {
      const row = snapshot.prepare("PRAGMA integrity_check").get() as
        | { integrity_check?: string }
        | undefined;
      if (row?.integrity_check !== "ok") {
        log(stage, { integrity_check: row?.integrity_check });
        throw Errors.backupCorrupt();
      }

      stage = "schema";
      const hasMigrations = snapshot
        .prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='_migrations'")
        .get();
      const tables = (
        snapshot
          .prepare(
            "SELECT COUNT(*) AS c FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'",
          )
          .get() as { c: number }
      ).c;
      if (tables === 0) {
        log(stage, { tables });
        throw Errors.backupIncomplete();
      }
      applied = hasMigrations
        ? (
            snapshot.prepare("SELECT name FROM _migrations ORDER BY name").all() as {
              name: string;
            }[]
          ).map((item) => item.name)
        : [];

      stage = "program_migrations";
      program = programMigrationNames();
    } catch (error) {
      if (error instanceof AppError) throw error;
      log(stage, { code: errorCode(error), message: String(error) });
      if (stage === "program_migrations") throw Errors.backupProgramMigrations();
      const code = errorCode(error);
      if (code === "SQLITE_NOTADB" || /not a database/i.test(String(error)))
        throw Errors.backupNotDatabase();
      if (code === "SQLITE_CORRUPT" || /malformed|corrupt/i.test(String(error)))
        throw Errors.backupCorrupt();
      throw Errors.backupIncomplete();
    }

    const lastBackup = applied.at(-1) ?? "";
    const lastProgram = program.at(-1) ?? "";
    if (lastBackup && (!lastProgram || lastBackup > lastProgram)) {
      log("newer_migration", { lastBackup, lastProgram });
      throw Errors.backupNewerMigration(lastBackup, lastProgram);
    }
  } catch (error) {
    if (error instanceof AppError) throw error;
    log("unexpected", { message: String(error) });
    throw Errors.backupCorrupt();
  } finally {
    try {
      snapshot?.close();
    } catch (error) {
      log("close", { message: String(error) });
    }
    rmSync(tmpDir, { recursive: true, force: true });
  }
}

/** Keeps one newest backup per day for the last 7 days; safety copies are never touched. */
export async function pruneBackups(
  root: string,
  keepDays = KEEP_DAYS,
  now = new Date(),
): Promise<string[]> {
  let entries;
  try {
    entries = await fs.readdir(root, { withFileTypes: true });
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return [];
    throw error;
  }
  const daily = entries
    .filter((entry) => entry.isDirectory() && DAILY_ID.test(entry.name))
    .map((entry) => entry.name)
    .sort();
  const cutoff = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
  cutoff.setUTCDate(cutoff.getUTCDate() - (keepDays - 1));
  const cutoffDay = cutoff.toISOString().slice(0, 10).replace(/-/g, "");
  const newestByDay = new Map<string, string>();
  const removable: string[] = [];
  for (const id of daily) {
    const day = id.slice(0, 8);
    if (day < cutoffDay) {
      removable.push(id);
      continue;
    }
    const previous = newestByDay.get(day);
    if (previous) removable.push(previous);
    newestByDay.set(day, id);
  }
  for (const id of removable) {
    await fs.rm(path.join(root, id), { recursive: true, force: true });
  }
  return removable;
}

async function describe(root: string, id: string, at: string): Promise<BackupInfo> {
  const p = pathsFor(root, id);
  return {
    id,
    at,
    size_bytes: await dirSize(p.dir),
    has_images: await exists(p.imagesDir, true),
    is_safety: SAFETY_ID.test(id),
    warnings: [],
  };
}

export async function listBackups(dataDir: string): Promise<BackupInfo[]> {
  const root = backupRoot(dataDir);
  let entries;
  try {
    entries = await fs.readdir(root, { withFileTypes: true });
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return [];
    throw error;
  }
  const items: BackupInfo[] = [];
  for (const entry of entries) {
    if (!entry.isDirectory() || !ANY_ID.test(entry.name)) continue;
    const p = pathsFor(root, entry.name);
    if (!(await exists(p.dbFile))) continue;
    items.push(await describe(root, entry.name, atFromId(entry.name)));
  }
  return items.sort((a, b) => b.at.localeCompare(a.at) || b.id.localeCompare(a.id));
}

export interface CreateBackupOptions extends BackupDeps {
  db: Db;
  at?: Date;
  id?: string;
  keepDays?: number;
  skipRetention?: boolean;
  deviceName?: string;
  action?: string;
}

/** Online SQLite backup API; no long lock, sales continue while it runs. */
export async function createBackup(options: CreateBackupOptions): Promise<BackupInfo> {
  const at = options.at ?? new Date();
  const root = backupRoot(options.dataDir);
  let id = options.id ?? dailyId(at);
  if (options.id && (await exists(pathsFor(root, id).dir, true))) {
    id = `${id}-${Date.now()}`;
  }
  const p = pathsFor(root, id);
  const temporary = path.join(root, `.tmp-${id}-${process.pid}`);
  await fs.mkdir(root, { recursive: true });
  await fs.rm(temporary, { recursive: true, force: true });
  await fs.mkdir(temporary, { recursive: true });
  const warnings: string[] = [];
  try {
    await options.db.backup(path.join(temporary, "cashier.db"));
    await copyTree(options.imageDir, path.join(temporary, "images"), warnings);
    await fs.rename(temporary, p.dir);
  } catch (error) {
    await fs.rm(temporary, { recursive: true, force: true }).catch(() => undefined);
    if (error instanceof AppError) throw error;
    throw Errors.backupFailed();
  }
  if (!options.skipRetention) await pruneBackups(root, options.keepDays ?? KEEP_DAYS, at);
  audit(options.db, {
    action: options.action ?? "backup.create",
    deviceName: options.deviceName,
    entity: "backup",
    after: { id, is_safety: SAFETY_ID.test(id), warnings },
  });
  return describe(root, id, at.toISOString()).then((info) => ({ ...info, warnings }));
}

export interface RestoreBackupOptions extends BackupDeps {
  db: Db;
  id: string;
  /** Closes the live connection, swaps the file, removes -wal/-shm, reopens. */
  reloadDatabase: (sourceFile: string) => void | Promise<void>;
  deviceName?: string;
}

export interface RestoreInfo {
  id: string;
  at: string;
  restored_database: true;
  restored_images: boolean;
  warnings: string[];
}

export async function restoreBackup(options: RestoreBackupOptions): Promise<RestoreInfo> {
  if (!ANY_ID.test(options.id)) throw Errors.backupInvalidId();
  const root = backupRoot(options.dataDir);
  const selected = pathsFor(root, options.id);
  if (!(await exists(selected.dbFile))) throw Errors.backupNotFound();

  // Read-only checks first; nothing has been written yet.
  validateBackup(selected.dbFile);

  // (أ) Full safety copy of the current database + images, outside auto-retention.
  const safety = await createBackup({
    db: options.db,
    dataDir: options.dataDir,
    imageDir: options.imageDir,
    id: `pre-restore-${options.id.replace(/^pre-restore-/, "")}`,
    skipRetention: true,
    action: "backup.pre_restore",
    deviceName: options.deviceName,
  });
  const safetyPaths = pathsFor(root, safety.id);
  const warnings: string[] = [];
  const hasImages = await exists(selected.imagesDir, true);
  const staged = `${options.imageDir}.restore-${options.id}`;
  const previous = `${options.imageDir}.old-${options.id}`;

  if (hasImages) {
    await fs.rm(staged, { recursive: true, force: true });
    await copyTree(selected.imagesDir, staged, warnings);
  }

  try {
    // (ج) Swap through SQLite: close + file replace + drop WAL/SHM + reopen.
    await options.reloadDatabase(selected.dbFile);
    if (hasImages) {
      await fs.rm(previous, { recursive: true, force: true });
      if (await exists(options.imageDir, true)) await fs.rename(options.imageDir, previous);
      await fs.rename(staged, options.imageDir);
    }
  } catch (error) {
    // (د) Any failure after the safety copy returns the previous state.
    await fs.rm(staged, { recursive: true, force: true }).catch(() => undefined);
    if (await exists(previous, true)) {
      await fs.rm(options.imageDir, { recursive: true, force: true }).catch(() => undefined);
      await fs.rename(previous, options.imageDir).catch(() => undefined);
    }
    try {
      await options.reloadDatabase(safetyPaths.dbFile);
      await fs.rm(options.imageDir, { recursive: true, force: true }).catch(() => undefined);
      await copyTree(safetyPaths.imagesDir, options.imageDir, warnings);
    } catch {
      // The safety copy is intact on disk; report the original failure.
    }
    throw Errors.backupRestoreFailed();
  }

  await fs.rm(previous, { recursive: true, force: true }).catch(() => undefined);
  if (!hasImages)
    warnings.push("هذه النسخة قديمة ولا تحتوي على الصور؛ تم استرجاع قاعدة البيانات فقط");
  audit(options.db, {
    action: "backup.restore",
    deviceName: options.deviceName,
    entity: "backup",
    after: { id: options.id, safety_id: safety.id, restored_images: hasImages, warnings },
  });
  return {
    id: options.id,
    at: atFromId(options.id),
    restored_database: true,
    restored_images: hasImages,
    warnings,
  };
}

export interface BackupSchedulerOptions extends BackupDeps {
  db: Db;
  keepDays?: number;
  /** First check after startup; production uses 60s, tests can shorten it. */
  firstCheckMs?: number;
  intervalMs?: number;
  now?: () => number;
  deviceName?: string;
  onError?: (error: unknown) => void;
}

/** One scheduled check: a daily backup only when the newest one is over 24h old. */
export async function runBackupCheck(options: BackupSchedulerOptions): Promise<void> {
  const now = options.now ?? Date.now;
  const items = await listBackups(options.dataDir);
  const newest = items.find((item) => !item.is_safety);
  const age = newest ? now() - Date.parse(newest.at) : Number.POSITIVE_INFINITY;
  if (age >= DAY_MS)
    await createBackup({
      db: options.db,
      dataDir: options.dataDir,
      imageDir: options.imageDir,
      keepDays: options.keepDays,
      deviceName: options.deviceName,
      action: "backup.auto",
      at: new Date(now()),
    });
}

/**
 * First check ~60s after startup, then hourly. Nothing runs at startup itself;
 * runBackupCheck creates a backup only when the newest one is >=24h old.
 */
export function startBackupScheduler(options: BackupSchedulerOptions): () => void {
  const interval = options.intervalMs ?? HOUR_MS;
  const first = options.firstCheckMs ?? FIRST_BACKUP_CHECK_MS;
  let busy = false;
  let stopped = false;
  let hourly: ReturnType<typeof setInterval> | undefined;
  const tick = async () => {
    if (busy || stopped) return;
    busy = true;
    try {
      await runBackupCheck(options);
    } catch (error) {
      options.onError?.(error);
    } finally {
      busy = false;
    }
  };
  const firstTimer = setTimeout(() => {
    if (stopped) return;
    void tick();
    hourly = setInterval(() => void tick(), interval);
    hourly.unref?.();
  }, first);
  firstTimer.unref?.();
  return () => {
    stopped = true;
    clearTimeout(firstTimer);
    if (hourly) clearInterval(hourly);
  };
}
