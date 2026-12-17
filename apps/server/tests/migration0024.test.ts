import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { PERMISSION_CATALOG, OWNER_ONLY } from "@cashier/shared";
import { migrate, openDb, type Db } from "../src/db/index.js";
import { skipMigrations } from "../src/testUtils.js";

const backup = fileURLToPath(
  new URL("../../desktop/data/cashier.db.bak-before-0023", import.meta.url),
);
const MIGRATION = "0024_user_permissions.sql";

function resetMigration(db: Db): void {
  db.exec(`DELETE FROM _migrations WHERE name='${MIGRATION}'`);
  db.exec("DELETE FROM user_permissions");
}

function addUser(db: Db, id: number, name: string, role: "cashier" | "technician"): void {
  db.prepare(
    "INSERT INTO users(id,name,role,pin_hash,is_active,failed_attempts,created_at) VALUES (?,?,?,'hash',1,0,datetime('now'))",
  ).run(id, name, role);
}

describe.skipIf(!fs.existsSync(backup))("0024 migration on a backup copy", () => {
  it("adds permissions without touching old rows and seeds users from role templates", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "cashier-0024-"));
    try {
      const target = path.join(dir, "cashier.db");
      fs.copyFileSync(backup, target);
      const db = openDb(target);
      skipMigrations(db);
      const oldTables = (
        db
          .prepare(
            "SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE '\\_%' ESCAPE '\\' AND name NOT LIKE 'sqlite_%'",
          )
          .all() as { name: string }[]
      )
        .map((row) => row.name)
        .filter((name) => name !== "settings");
      const counts = () =>
        Object.fromEntries(
          oldTables.map((table) => [
            table,
            table === "counters"
              ? (db.prepare("SELECT COUNT(*) n FROM counters WHERE name NOT IN ('purchase_order')").get() as { n: number }).n
              : (db.prepare(`SELECT COUNT(*) n FROM \"${table}\"`).get() as { n: number }).n,
          ]),
        );
      const before = counts();

      expect(migrate(db)).toContain(MIGRATION);
      expect(counts()).toEqual(before);
      expect(
        (db.prepare("SELECT value FROM settings WHERE key='auto_lock_minutes'").get() as { value: string }).value,
      ).toBe("10");
      expect(
        (db.prepare("SELECT value FROM settings WHERE key='auth_enforced'").get() as { value: string }).value,
      ).toBe("0");

      // Simulate staff who existed before 0024 and re-run only 0024.
      resetMigration(db);
      addUser(db, 1, "كاشير قديم", "cashier");
      addUser(db, 2, "فني قديم", "technician");
      expect(migrate(db)).toEqual([MIGRATION]);
      const rows = db
        .prepare("SELECT user_id, permission FROM user_permissions ORDER BY user_id, permission")
        .all() as { user_id: number; permission: string }[];
      expect(rows.length).toBeGreaterThan(10);
      expect(rows.some((row) => row.user_id === 1 && row.permission === "view.repairs.all")).toBe(true);
      expect(rows.some((row) => row.user_id === 2 && row.permission === "action.repair.work")).toBe(true);
      // Old migrations may seed retired permissions; new catalog/templates must not.
      const retired = new Set(["action.self.changePin"]);
      for (const row of rows) {
        expect(
          (PERMISSION_CATALOG as readonly string[]).includes(row.permission) ||
            retired.has(row.permission),
        ).toBe(true);
        expect((OWNER_ONLY as readonly string[]).includes(row.permission)).toBe(false);
      }
      db.close();
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it("aborts when an unknown or owner-only permission is present", () => {
    for (const badPermission of ["made.up.permission", ...OWNER_ONLY]) {
      const dir = fs.mkdtempSync(path.join(os.tmpdir(), "cashier-0024-bad-"));
      try {
        const target = path.join(dir, "cashier.db");
        fs.copyFileSync(backup, target);
        const db = openDb(target);
        skipMigrations(db);
        migrate(db);
        resetMigration(db);
        addUser(db, 1, "كاشير", "cashier");
        db.prepare("INSERT INTO user_permissions(user_id,permission) VALUES (?,?)").run(1, badPermission);
        expect(() => migrate(db)).toThrow(/0024: (unknown permission name|owner-only permission granted to staff)/);
        db.close();
      } finally {
        fs.rmSync(dir, { recursive: true, force: true });
      }
    }
  });
});
