import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { migrate, openDb, type Db } from "../src/db/index.js";
import { skipMigrations } from "../src/testUtils.js";

const backup = fileURLToPath(
  new URL("../../desktop/data/cashier.db.bak-before-0024", import.meta.url),
);
const migrationFile = fileURLToPath(
  new URL("../src/db/migrations/0025_repair_part_source.sql", import.meta.url),
);
const MIGRATION = "0025_repair_part_source.sql";

function tempCopy(): { dir: string; target: string } {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "cashier-0025-"));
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
    // Later migrations add these tables to the same backup copy; this test is about 0025 only.
    .filter(
      (name) =>
        name !== "settings" &&
        name !== "user_permissions" &&
        name !== "supplier_payment_schedule" &&
        name !== "import_batches" &&
        name !== "import_batch_items" &&
        name !== "customer_openings" &&
        name !== "stock_count_unknowns" &&
        name !== "idempotency_keys" &&
        name !== "device_brands" &&
        name !== "device_models" &&
        name !== "shortage_items" &&
        name !== "purchase_orders" &&
        name !== "purchase_order_items" &&
        name !== "search_fts" &&
        !name.startsWith("search_fts_"),
    );
  return Object.fromEntries(
    tables.map((name) => [
      name,
      name === "counters"
        ? (db.prepare("SELECT COUNT(*) n FROM counters WHERE name NOT IN ('purchase_order')").get() as { n: number }).n
        : (db.prepare(`SELECT COUNT(*) n FROM "${name}"`).get() as { n: number }).n,
    ]),
  );
}

describe.skipIf(!fs.existsSync(backup))("0025 migration on a backup copy", () => {
  it("backfills the source without touching money rows or stock movements", () => {
    const { dir, target } = tempCopy();
    try {
      const db = openDb(target);
      skipMigrations(db);
      const ticketId = (
        db.prepare("SELECT id FROM repair_tickets ORDER BY id LIMIT 1").get() as { id: number }
      ).id;
      // A legacy non-stock part (product_id NULL) proves the backfill to 'external'.
      db.prepare(
        "INSERT INTO repair_parts(ticket_id, product_id, description, qty, unit_cost, cost_total, unit_price, non_returnable) VALUES (?, NULL, 'لحام قديم', 1, 0, 0, 0, 0)",
      ).run(ticketId);
      const before = counts(db);
      const moneyBefore = db
        .prepare(
          "SELECT (SELECT COUNT(*) FROM transactions) tx, (SELECT COUNT(*) FROM stock_movements) sm, (SELECT COALESCE(SUM(amount),0) FROM transactions) total",
        )
        .get() as { tx: number; sm: number; total: number };

      expect(migrate(db)).toContain(MIGRATION);
      expect(counts(db)).toEqual(before);
      expect(
        db
          .prepare("SELECT (SELECT COUNT(*) FROM transactions) tx, (SELECT COUNT(*) FROM stock_movements) sm, (SELECT COALESCE(SUM(amount),0) FROM transactions) total")
          .get(),
      ).toEqual(moneyBefore);

      const column = db
        .prepare('SELECT name, "notnull" AS nn, dflt_value FROM pragma_table_info(\'repair_parts\') WHERE name=\'source\'')
        .get() as { name: string; nn: number; dflt_value: string };
      expect(column).toEqual({ name: "source", nn: 1, dflt_value: "'stock'" });
      expect(
        db
          .prepare(
            "SELECT COUNT(*) n FROM repair_parts WHERE (product_id IS NOT NULL AND source <> 'stock') OR (product_id IS NULL AND source <> 'external')",
          )
          .get(),
      ).toEqual({ n: 0 });
      expect(
        (db.prepare("SELECT value FROM settings WHERE key='auth_enforced'").get() as { value: string }).value,
      ).toBe("0");

      expect(() =>
        db.prepare(
          "INSERT INTO repair_parts(ticket_id, product_id, source, description, qty, unit_cost, cost_total, unit_price, non_returnable) VALUES (?, NULL, 'باطل', 'قطعة', 1, 0, 0, 0, 0)",
        ).run(ticketId),
      ).toThrow(/CHECK constraint failed/);
      db.close();
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it("aborts verification when a customer part carries a cost", () => {
    const { dir, target } = tempCopy();
    try {
      const db = openDb(target);
      migrate(db);
      const rowId = (
        db.prepare("SELECT id FROM repair_parts WHERE product_id IS NOT NULL ORDER BY id LIMIT 1").get() as { id: number }
      ).id;
      db.prepare(
        "UPDATE repair_parts SET source='customer', unit_cost=500, cost_total=500 WHERE id=?",
      ).run(rowId);

      // The column already exists here: run only the checks, not the ADD COLUMN again.
      const sql = fs
        .readFileSync(migrationFile, "utf8")
        .replace(/ALTER TABLE repair_parts ADD COLUMN source[\s\S]*?;\n/, "");
      expect(() => db.exec(sql)).toThrow(/0025: customer part carries stock or cost/);
      db.close();
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});
