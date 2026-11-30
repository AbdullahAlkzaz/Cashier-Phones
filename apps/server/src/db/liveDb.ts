import fs from "node:fs";
import { randomUUID } from "node:crypto";
import { openDb, type Db } from "./index.js";
import { assertNotAppDataPath } from "./pathGuard.js";

export interface LiveDb {
  /** Stable proxy: callers keep using it even after a restore replaces the file. */
  db: Db;
  /** Closes the connection, replaces the file safely, then opens a fresh connection. */
  replaceFromFile(sourceFile: string): void;
}

/**
 * better-sqlite3 cannot reopen a closed handle, so all server code talks to a proxy
 * that forwards to the currently open connection. Restore can then close, swap, reopen.
 */
export function createLiveDb(file: string): LiveDb {
  assertNotAppDataPath(file, "قاعدة البيانات الحية");
  let current = openDb(file);
  const db = new Proxy({} as Db, {
    get(_target, prop) {
      const value = (current as unknown as Record<string | symbol, unknown>)[prop];
      return typeof value === "function" ? value.bind(current) : value;
    },
    set(_target, prop, value) {
      (current as unknown as Record<string | symbol, unknown>)[prop] = value;
      return true;
    },
    has(_target, prop) {
      return prop in (current as object);
    },
    ownKeys() {
      return Reflect.ownKeys(current);
    },
    getOwnPropertyDescriptor(_target, prop) {
      return Reflect.getOwnPropertyDescriptor(current, prop);
    },
  });

  return {
    db,
    replaceFromFile(sourceFile: string) {
      assertNotAppDataPath(sourceFile, "ملف النسخة المسترجعة");
      assertNotAppDataPath(file, "قاعدة البيانات الحية");
      const suffix = `${process.pid}-${randomUUID()}`;
      const staged = `${file}.restore-${suffix}`;
      const original = `${file}.restore-original-${suffix}`;
      let closed = false;
      let reopenedOriginal = false;

      try {
        fs.copyFileSync(sourceFile, staged);
        if (fs.statSync(staged).size <= 0) throw new Error("ملف النسخة فارغ");

        current.close();
        closed = true;

        try {
          // The live file is consistent after close; keep an exact copy for rollback.
          fs.copyFileSync(file, original);
          fs.rmSync(`${file}-wal`, { force: true });
          fs.rmSync(`${file}-shm`, { force: true });
          // Atomic on the same filesystem: readers see either the old or new file.
          fs.renameSync(staged, file);
          current = openDb(file);
        } catch (error) {
          // Anything after close must leave the previous database open again.
          try {
            if (fs.existsSync(original)) fs.copyFileSync(original, file);
            fs.rmSync(`${file}-wal`, { force: true });
            fs.rmSync(`${file}-shm`, { force: true });
            current = openDb(file);
            reopenedOriginal = true;
          } catch {
            // Keep the original copy on disk for manual recovery.
          }
          throw error;
        }
      } finally {
        fs.rmSync(staged, { force: true });
        if (reopenedOriginal || !closed || current.open) fs.rmSync(original, { force: true });
      }
    },
  };
}
