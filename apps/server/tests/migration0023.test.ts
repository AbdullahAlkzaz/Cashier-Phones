import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { migrate, openDb } from "../src/db/index.js";
import { skipMigrations } from "../src/testUtils.js";

const backup = fileURLToPath(
  new URL("../../desktop/data/cashier.db.bak-before-0023", import.meta.url),
);
const newTables = ["users", "devices", "pairing_codes", "user_sessions"];
const actorColumns: Array<[string, string]> = [
  ["audit_log", "user_id"],
  ["audit_log", "device_id"],
  ["transactions", "user_id"],
  ["sales_invoices", "created_by"],
  ["purchase_invoices", "created_by"],
  ["sales_returns", "created_by"],
  ["purchase_returns", "created_by"],
  ["repair_tickets", "received_by"],
  ["repair_tickets", "technician_id"],
  ["repair_tickets", "delivered_by"],
  ["daily_closings", "closed_by"],
  ["service_closings", "closed_by"],
  ["cash_deposits", "created_by"],
  ["recurring_expense_payments", "paid_by"],
];

describe.skipIf(!fs.existsSync(backup))("0023 migration on a backup copy", () => {
  it("leaves old rows untouched and adds only NULL actor columns", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "cashier-0023-"));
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
        .filter((name) => !newTables.includes(name));
      // Later migrations add auth_enforced and auto_lock_minutes; every old row stays as-is.
      const counts = () =>
        Object.fromEntries(
          oldTables.map((table) => [
            table,
            table === "settings"
              ? (
                  db
                    .prepare(
                      "SELECT COUNT(*) n FROM settings WHERE key NOT IN ('auth_enforced','auto_lock_minutes')",
                    )
                    .get() as { n: number }
                ).n
              : table === "counters"
                ? (
                    db
                      .prepare(
                        "SELECT COUNT(*) n FROM counters WHERE name NOT IN ('purchase_order')",
                      )
                      .get() as { n: number }
                  ).n
              : (
                  db.prepare(`SELECT COUNT(*) n FROM "${table}"`).get() as {
                    n: number;
                  }
                ).n,
          ]),
        );
      const before = counts();

      const applied = migrate(db);
      expect(applied).toContain("0023_users_devices_actors.sql");
      expect(counts()).toEqual(before);

      for (const table of newTables) {
        expect(
          (
            db
              .prepare(
                "SELECT COUNT(*) n FROM sqlite_master WHERE type='table' AND name=?",
              )
              .get(table) as { n: number }
          ).n,
        ).toBe(1);
      }
      for (const [table, column] of actorColumns) {
        expect(
          (
            db
              .prepare(`SELECT COUNT(*) n FROM "${table}" WHERE "${column}" IS NOT NULL`)
              .get() as { n: number }
          ).n,
        ).toBe(0);
      }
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
