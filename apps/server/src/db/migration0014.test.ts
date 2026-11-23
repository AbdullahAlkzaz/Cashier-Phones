import { existsSync, mkdtempSync, cpSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, test } from "vitest";
import type { Db } from "../db/index.js";
import { openDb, migrate } from "../db/index.js";
import { freshDb, signedSum } from "../testUtils.js";
import * as accountsRepo from "../repositories/accountsRepository.js";

const backup = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "../../../../apps/desktop/data/cashier.db.bak-before-0014",
);
const backupExists = existsSync(backup);

type TxRow = {
  id: number;
  account_id: number;
  direction: string;
  amount: number;
  kind: string;
  ref_type: string | null;
  ref_id: number | null;
  description: string | null;
  reverses_id: number | null;
  business_unit: string | null;
};

function snapshot(db: Db): TxRow[] {
  return db
    .prepare(
      "SELECT id, account_id, direction, amount, kind, ref_type, ref_id, description, reverses_id, business_unit FROM transactions ORDER BY id",
    )
    .all() as TxRow[];
}

/** Signed net of one repair_part original + all its reversals. */
function repairPartNet(db: Db, originalId: number): number {
  return (
    db
      .prepare(
        `SELECT (CASE WHEN t.direction = 'in' THEN t.amount ELSE -t.amount END)
                + COALESCE((SELECT SUM(CASE WHEN r.direction = 'in' THEN r.amount ELSE -r.amount END)
                            FROM transactions r WHERE r.reverses_id = t.id), 0) AS net
         FROM transactions t WHERE t.id = ?`,
      )
      .get(originalId) as { net: number }
  ).net;
}

function accountId(db: Db, code: string): number {
  return (db.prepare("SELECT id FROM accounts WHERE code = ?").get(code) as { id: number }).id;
}

function copyBackupToTemp(): string {
  const dir = mkdtempSync(path.join(tmpdir(), "cashier-0014-"));
  const file = path.join(dir, "cashier.db");
  cpSync(backup, file);
  return file;
}

describe.skipIf(!backupExists)("0014 on a copy of the real DB (backup present)", () => {
  test("reversals net zero, business_unit filled, old rows unchanged, invariants (a)/(b) hold", () => {
    const file = copyBackupToTemp();
    const db = openDb(file);
    try {
      const before = snapshot(db);
      const applied = migrate(db);
      expect(applied).toContain("0014_cashbox_fixes.sql");

      // A1: every repair_part original nets to zero with its reversals.
      const originals = db
        .prepare("SELECT id FROM transactions WHERE ref_type = 'repair_part'")
        .all() as Array<{ id: number }>;
      expect(originals.length).toBeGreaterThan(0);
      for (const original of originals) expect(repairPartNet(db, original.id)).toBe(0);

      // A1: fix rows pair the unvoided originals — same account, opposite direction, same amount.
      const fixRows = db
        .prepare(
          "SELECT id, account_id, direction, amount, reverses_id FROM transactions WHERE ref_type = 'repair_part_fix' ORDER BY id",
        )
        .all() as Array<{ id: number; account_id: number; direction: string; amount: number; reverses_id: number }>;
      expect(fixRows.length).toBeGreaterThan(0);
      const byId = new Map(before.map((row) => [row.id, row]));
      for (const fix of fixRows) {
        const orig = byId.get(fix.reverses_id);
        expect(orig).toBeDefined();
        expect(orig!.kind).toBe("transfer");
        expect(orig!.ref_type).toBe("repair_part");
        expect(fix.account_id).toBe(orig!.account_id);
        expect(fix.direction).toBe(orig!.direction === "in" ? "out" : "in");
        expect(fix.amount).toBe(orig!.amount);
      }

      // A2: no NULL business_unit anywhere.
      expect(
        db.prepare("SELECT COUNT(*) AS n FROM transactions WHERE business_unit IS NULL").get(),
      ).toMatchObject({ n: 0 });

      // Old rows unchanged, except the intentional A2 updates of NULL repair rows.
      const after = snapshot(db);
      const afterById = new Map(after.map((row) => [row.id, row]));
      expect(after.length).toBeGreaterThanOrEqual(before.length);
      for (const old of before) {
        const row = afterById.get(old.id);
        expect(row).toBeDefined();
        expect(row!.account_id).toBe(old.account_id);
        expect(row!.direction).toBe(old.direction);
        expect(row!.amount).toBe(old.amount);
        expect(row!.kind).toBe(old.kind);
        expect(row!.ref_type).toBe(old.ref_type);
        expect(row!.ref_id).toBe(old.ref_id);
        expect(row!.description).toBe(old.description);
        expect(row!.reverses_id).toBe(old.reverses_id);
        if (old.business_unit !== null) expect(row!.business_unit).toBe(old.business_unit);
      }

      // Invariant (a): balance == sum(transactions) per account; (b) no NULL business_unit.
      for (const acc of accountsRepo.listAccounts(db)) {
        expect(accountsRepo.balanceOf(db, acc.id)).toBe(signedSum(db, acc.id));
      }
    } finally {
      db.close();
    }
  });
});

describe.skipIf(!backupExists)("0014 verification aborts on bad data (backup present)", () => {
  test("aborts when a repair_part original is not net-zero", () => {
    const file = copyBackupToTemp();
    const db = openDb(file);
    try {
      const shop = accountId(db, "shop");
      const orig = db
        .prepare(
          "INSERT INTO transactions(account_id, direction, amount, kind, ref_type, ref_id, description, business_unit) VALUES (?, 'out', 100, 'transfer', 'repair_part', 99999, 'planted', 'repair')",
        )
        .run(shop).lastInsertRowid as number;
      db.prepare(
        "INSERT INTO transactions(account_id, direction, amount, kind, ref_type, ref_id, description, reverses_id, business_unit) VALUES (?, 'in', 50, 'transfer', 'repair_part_void', 99999, 'planted rev', ?, 'repair')",
      ).run(shop, orig);
      expect(() => migrate(db)).toThrow();
    } finally {
      db.close();
    }
  });

  test("aborts when an unexpected NULL business_unit remains", () => {
    const file = copyBackupToTemp();
    const db = openDb(file);
    try {
      const shop = accountId(db, "shop");
      db.prepare(
        "INSERT INTO transactions(account_id, direction, amount, kind, ref_type, ref_id, description) VALUES (?, 'out', 100, 'expense', 'planted', 99999, 'planted')",
      ).run(shop);
      expect(() => migrate(db)).toThrow();
    } finally {
      db.close();
    }
  });
});

test("freshDb applies 0014 on an empty database (verifications pass)", () => {
  const db = freshDb();
  expect(
    db
      .prepare("SELECT COUNT(*) AS n FROM transactions WHERE business_unit IS NULL")
      .get(),
  ).toMatchObject({ n: 0 });
  db.close();
});
