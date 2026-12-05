import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { migrate, openDb, type Db } from "../src/db/index.js";

const backup = fileURLToPath(
  new URL("../../desktop/data/cashier.db.bak-before-0025", import.meta.url),
);
const migrationFile = fileURLToPath(
  new URL("../src/db/migrations/0026_expense_receipt_image.sql", import.meta.url),
);
const MIGRATION = "0026_expense_receipt_image.sql";

function tempCopy(): { dir: string; target: string } {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "cashier-0026-"));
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
  )
    .map((row) => row.name)
    // 0027 adds supplier_payment_schedule to the same backup copy; this test is about 0026 only.
    .filter(
      (name) =>
        name !== "settings" &&
        name !== "user_permissions" &&
        name !== "supplier_payment_schedule" &&
        name !== "idempotency_keys",
    );
  return Object.fromEntries(
    tables.map((name) => [
      name,
      (db.prepare(`SELECT COUNT(*) n FROM "${name}"`).get() as { n: number }).n,
    ]),
  );
}

describe.skipIf(!fs.existsSync(backup))("0026 migration on a backup copy", () => {
  it("adds one nullable image column without changing any old money row", () => {
    const { dir, target } = tempCopy();
    try {
      const db = openDb(target);
      const before = counts(db);
      const moneyBefore = db
        .prepare(
          "SELECT (SELECT COUNT(*) FROM transactions) tx, (SELECT COALESCE(SUM(amount),0) FROM transactions) total, (SELECT COUNT(*) FROM stock_movements) sm",
        )
        .get();

      expect(migrate(db)).toContain(MIGRATION);
      expect(counts(db)).toEqual(before);
      expect(
        db
          .prepare(
            "SELECT (SELECT COUNT(*) FROM transactions) tx, (SELECT COALESCE(SUM(amount),0) FROM transactions) total, (SELECT COUNT(*) FROM stock_movements) sm",
          )
          .get(),
      ).toEqual(moneyBefore);

      const column = db
        .prepare(
          'SELECT name, "notnull" AS nn, dflt_value FROM pragma_table_info(\'transactions\') WHERE name=\'expense_image_path\'',
        )
        .get() as { name: string; nn: number; dflt_value: string | null };
      expect(column).toEqual({ name: "expense_image_path", nn: 0, dflt_value: null });
      expect(
        db
          .prepare("SELECT COUNT(*) n FROM transactions WHERE expense_image_path IS NOT NULL")
          .get(),
      ).toEqual({ n: 0 });
      expect(
        (db.prepare("SELECT value FROM settings WHERE key='auth_enforced'").get() as { value: string }).value,
      ).toBe("0");
      db.close();
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe("0026 verification", () => {
  it("aborts when the new column is missing", () => {
    const sql = fs.readFileSync(migrationFile, "utf8");
    const checks = sql.slice(sql.indexOf("CREATE TEMP TABLE z26_check"));
    expect(checks.length).toBeGreaterThan(0);
    const db = openDb(":memory:");
    try {
      db.exec("CREATE TABLE transactions(id INTEGER PRIMARY KEY)");
      expect(() => db.exec(checks)).toThrow(/0026: transactions\.expense_image_path missing/);
    } finally {
      db.close();
    }
  });
});
