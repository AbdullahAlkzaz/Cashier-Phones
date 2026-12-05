import Database from "better-sqlite3";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { assertNotAppDataPath } from "./pathGuard.js";

export type Db = Database.Database;

export function openDb(file: string): Db {
  assertNotAppDataPath(file, "قاعدة البيانات");
  if (file !== ":memory:")
    fs.mkdirSync(path.dirname(file), { recursive: true });
  const db = new Database(file);
  db.pragma("journal_mode = WAL");
  db.pragma("foreign_keys = ON");
  db.pragma("busy_timeout = 5000");
  db.pragma("synchronous = NORMAL");
  return db;
}

/**
 * Directory of numbered SQL migrations. Resolved relative to this module so it
 * works from TypeScript source and from the bundled Electron main process.
 */
export function migrationsDir(): string {
  return path.join(path.dirname(fileURLToPath(import.meta.url)), "migrations");
}

/** Applies src/db/migrations/*.sql in name order, each in its own transaction, once. */
/** A migration that rebuilds a parent table must switch FKs outside its transaction. */
const FOREIGN_KEY_OFF = /^\s*--\s*cashier:foreign_keys=off\s*$/m;

export function migrate(db: Db): string[] {
  const dir = migrationsDir();
  db.exec(
    "CREATE TABLE IF NOT EXISTS _migrations (name TEXT PRIMARY KEY, applied_at TEXT NOT NULL DEFAULT (datetime('now')))",
  );
  const done = new Set(
    db
      .prepare("SELECT name FROM _migrations")
      .all()
      .map((r) => (r as { name: string }).name),
  );
  const pending = fs
    .readdirSync(dir)
    .filter((f) => f.endsWith(".sql"))
    .sort()
    .filter((f) => !done.has(f));
  // AGENTS.md: back up the live database before applying pending migrations.
  if (pending.length && db.name && db.name !== ":memory:") {
    try {
      db.pragma("wal_checkpoint(TRUNCATE)");
    } catch {
      /* best effort */
    }
    const backupPath = path.join(path.dirname(db.name), `cashier.db.bak-before-${pending[0]}`);
    if (fs.existsSync(db.name)) fs.copyFileSync(db.name, backupPath);
  }
  const applied: string[] = [];
  for (const file of pending) {
    const sql = fs.readFileSync(path.join(dir, file), "utf8");
    const disableForeignKeys = FOREIGN_KEY_OFF.test(sql);
    if (disableForeignKeys) db.pragma("foreign_keys = OFF");
    try {
      db.transaction(() => {
        db.exec(sql);
        db.prepare("INSERT INTO _migrations(name) VALUES (?)").run(file);
      })();
    } finally {
      if (disableForeignKeys) db.pragma("foreign_keys = ON");
    }
    applied.push(file);
  }
  return applied;
}
