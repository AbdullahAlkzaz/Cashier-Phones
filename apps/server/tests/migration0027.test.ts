import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { migrate, openDb, type Db } from "../src/db/index.js";

const backup = fileURLToPath(
  new URL("../../desktop/data/cashier.db.bak-before-0026", import.meta.url),
);
const migrationFile = fileURLToPath(
  new URL("../src/db/migrations/0027_supplier_payment_schedule.sql", import.meta.url),
);
const MIGRATION = "0027_supplier_payment_schedule.sql";

function tempCopy(): { dir: string; target: string } {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "cashier-0027-"));
  const target = path.join(dir, "cashier.db");
  fs.copyFileSync(backup, target);
  return { dir, target };
}

function counts(db: Db): Record<string, number> {
  const tables = (
    db
      .prepare(
        "SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE '\\_%' ESCAPE '\\' AND name NOT LIKE 'sqlite_%'",
      )
      .all() as { name: string }[]
  ).map((row) => row.name);
  const result: Record<string, number> = {};
  for (const name of tables) {
    result[name] = (
      db.prepare(`SELECT COUNT(*) c FROM "${name}"`).get() as { c: number }
    ).c;
  }
  return result;
}

const moneyQuery =
  "SELECT (SELECT COUNT(*) FROM transactions) tx, (SELECT COALESCE(SUM(amount),0) FROM transactions) total, (SELECT COUNT(*) FROM suppliers) suppliers, (SELECT COUNT(*) FROM purchase_invoices) purchases";

describe.skipIf(!fs.existsSync(backup))("0027 migration on a backup copy", () => {
  it("adds schedule planning rows without changing any old money row", () => {
    const { dir, target } = tempCopy();
    try {
      const db = openDb(target);
      const before = counts(db);
      const moneyBefore = db.prepare(moneyQuery).get();

      expect(migrate(db)).toContain(MIGRATION);
      const after = counts(db);
      expect(after).toEqual({ ...before, supplier_payment_schedule: 0 });
      expect(db.prepare(moneyQuery).get()).toEqual(moneyBefore);
      expect(
        db
          .prepare(
            'SELECT COUNT(*) c FROM pragma_table_info(\'suppliers\') WHERE name=\'categories\' AND "notnull" = 0 AND dflt_value IS NULL',
          )
          .get(),
      ).toEqual({ c: 1 });
      expect(
        (
          db
            .prepare("SELECT value FROM settings WHERE key='auth_enforced'")
            .get() as { value: string }
        ).value,
      ).toBe("0");
      db.close();
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe("0027 verification", () => {
  it("aborts when the new schema is missing", () => {
    const sql = fs.readFileSync(migrationFile, "utf8");
    const checks = sql.slice(sql.indexOf("CREATE TEMP TABLE z27_check"));
    expect(checks.length).toBeGreaterThan(0);
    const db = openDb(":memory:");
    try {
      expect(() => db.exec(checks)).toThrow(/0027:/);
    } finally {
      db.close();
    }
  });
});
