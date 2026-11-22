import { openDb, migrate, type Db } from "./db/index.js";

/** Fresh in-memory DB with all migrations applied (0001..0014). */
export function freshDb(): Db {
  const db = openDb(":memory:");
  migrate(db);
  return db;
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
