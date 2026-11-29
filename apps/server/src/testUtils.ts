import { openDb, migrate, type Db } from "./db/index.js";

/** Fresh in-memory DB with all migrations applied (0001..0014). */
export function freshDb(): Db {
  const db = openDb(":memory:");
  migrate(db);
  return db;
}

/** Historical migration tests must not be changed by later migrations. */
export const LATER_MIGRATIONS = [
  "0028_owner_identity.sql",
  "0029_sale_payment_allocations.sql",
] as const;

export function skipMigrations(db: Db, names: readonly string[] = LATER_MIGRATIONS): void {
  db.exec(
    "CREATE TABLE IF NOT EXISTS _migrations (name TEXT PRIMARY KEY, applied_at TEXT NOT NULL DEFAULT (datetime('now')))",
  );
  for (const name of names)
    db.prepare("INSERT OR IGNORE INTO _migrations(name) VALUES (?)").run(name);
}

/** Signed per-account balance from the transactions table (the same math as balanceOf). */
export function signedSum(db: Db, accountId: number): number {
  return (
    db
      .prepare(
        "SELECT COALESCE(SUM(CASE WHEN direction = 'in' THEN amount ELSE -amount END), 0) AS n FROM transactions WHERE account_id = ?",
      )
      .get(accountId) as { n: number }
  ).n;
}

export function nullBusinessUnitCount(db: Db): number {
  return (
    db
      .prepare("SELECT COUNT(*) AS n FROM transactions WHERE business_unit IS NULL")
      .get() as { n: number }
  ).n;
}
