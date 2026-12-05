import fs from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { migrate, openDb, type Db } from "../src/db/index.js";
import { skipMigrations } from "../src/testUtils.js";

const MIGRATION = "0037_repair_lock_type.sql";
const migrationFile = fileURLToPath(
  new URL("../src/db/migrations/0037_repair_lock_type.sql", import.meta.url),
);

/** Builds the schema just before 0037, so the ALTER runs on a real 0036 database. */
function migrateTo(db: Db, stopBefore: string): void {
  const dir = fileURLToPath(new URL("../src/db/migrations", import.meta.url));
  const files = fs.readdirSync(dir).filter((f) => f.endsWith(".sql")).sort();
  skipMigrations(db, files.filter((f) => f >= stopBefore));
  migrate(db);
}

const insertTicket = (db: Db, number: number, lockCode: string | null): void => {
  db.prepare(
    `INSERT INTO repair_tickets(number, customer_name, customer_phone, device_model, fault, lock_code)
     VALUES (?, 'أحمد', '01012345678', 'A15', 'شاشة مكسورة', ?)`,
  ).run(number, lockCode);
};

const lockRows = (db: Db) =>
  db
    .prepare("SELECT number, lock_code, lock_type FROM repair_tickets ORDER BY number")
    .all();

describe("0037 repair lock type", () => {
  it("adds lock_type: a code stays 'text' and a ticket without one becomes 'none'", () => {
    const db = openDb(":memory:");
    try {
      migrateTo(db, MIGRATION);
      insertTicket(db, 1, "1234");
      insertTicket(db, 2, null);
      const before = db
        .prepare(
          "SELECT id, number, customer_name, customer_phone, device_model, fault, status, received_at FROM repair_tickets ORDER BY number",
        )
        .all();
      const moneyBefore = db
        .prepare(
          "SELECT (SELECT COUNT(*) FROM transactions) tx, (SELECT COUNT(*) FROM repair_payments) rp, (SELECT COUNT(*) FROM stock_movements) sm",
        )
        .get();

      db.prepare("DELETE FROM _migrations WHERE name = ?").run(MIGRATION);
      expect(migrate(db)).toContain(MIGRATION);

      expect(lockRows(db)).toEqual([
        { number: 1, lock_code: "1234", lock_type: "text" },
        { number: 2, lock_code: null, lock_type: "none" },
      ]);
      // Old ticket data and money rows are untouched.
      expect(
        db
          .prepare(
            "SELECT id, number, customer_name, customer_phone, device_model, fault, status, received_at FROM repair_tickets ORDER BY number",
          )
          .all(),
      ).toEqual(before);
      expect(
        db
          .prepare(
            "SELECT (SELECT COUNT(*) FROM transactions) tx, (SELECT COUNT(*) FROM repair_payments) rp, (SELECT COUNT(*) FROM stock_movements) sm",
          )
          .get(),
      ).toEqual(moneyBefore);

      const column = db
        .prepare(
          'SELECT name, "notnull" AS nn, dflt_value FROM pragma_table_info(\'repair_tickets\') WHERE name=\'lock_type\'',
        )
        .get() as { name: string; nn: number; dflt_value: string };
      expect(column).toEqual({ name: "lock_type", nn: 1, dflt_value: "'text'" });

      expect(() =>
        db
          .prepare(
            "UPDATE repair_tickets SET lock_type = 'باطل' WHERE number = 1",
          )
          .run(),
      ).toThrow(/CHECK constraint failed/);
    } finally {
      db.close();
    }
  });

  it("aborts verification when a 'none' ticket keeps a code", () => {
    const db = openDb(":memory:");
    try {
      migrateTo(db, MIGRATION);
      insertTicket(db, 1, null);
      db.prepare("DELETE FROM _migrations WHERE name = ?").run(MIGRATION);
      migrate(db);
      db.prepare("UPDATE repair_tickets SET lock_code = '1598' WHERE number = 1").run();

      // The column already exists here: run only the checks, not the ALTER/UPDATE again.
      const sql = fs
        .readFileSync(migrationFile, "utf8")
        .replace(/ALTER TABLE repair_tickets ADD COLUMN lock_type[\s\S]*?lock_code IS NULL;\n/, "");
      expect(() => db.exec(sql)).toThrow(/0037: none lock carries a code/);
    } finally {
      db.close();
    }
  });
});
