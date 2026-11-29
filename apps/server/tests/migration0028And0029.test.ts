import { existsSync, mkdtempSync, cpSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { migrate, openDb, type Db } from "../src/db/index.js";
import { skipMigrations } from "../src/testUtils.js";
import * as allocationsRepo from "../src/repositories/paymentAllocationsRepository.js";

const backup = fileURLToPath(
  new URL("../../desktop/data/cashier.db.bak-before-owner-alloc", import.meta.url),
);

type UserRow = {
  id: number;
  name: string;
  role: string;
  pin_hash: string;
  is_active: number;
  failed_attempts: number;
  locked_until: string | null;
  created_at: string;
};

function tempCopy(): string {
  const dir = mkdtempSync(path.join(tmpdir(), "cashier-owner-alloc-"));
  const file = path.join(dir, "cashier.db");
  cpSync(backup, file);
  return file;
}

function users(db: Db): UserRow[] {
  return db
    .prepare(
      "SELECT id, name, role, pin_hash, is_active, failed_attempts, locked_until, created_at FROM users ORDER BY id",
    )
    .all() as UserRow[];
}

function transactions(db: Db): unknown[] {
  return db.prepare("SELECT * FROM transactions ORDER BY id").all();
}

function ownerId(db: Db): number {
  return Number(
    (
      db.prepare("SELECT value FROM settings WHERE key='owner_user_id'").get() as {
        value: string;
      }
    ).value,
  );
}

describe.skipIf(!existsSync(backup))("0028/0029 on a copy of the real DB", () => {
  it("0028 adds one owner identity without changing any old user or money row", () => {
    const db = openDb(tempCopy());
    try {
      skipMigrations(db, ["0029_sale_payment_allocations.sql"]);
      const beforeUsers = users(db);
      const beforeTx = transactions(db);
      const oldIndexes = (
        db
          .prepare("SELECT type, name, tbl_name, sql FROM sqlite_master WHERE tbl_name='users' AND type='index'")
          .all() as Array<Record<string, unknown>>
      ).sort((a, b) => String(a.name).localeCompare(String(b.name)));

      expect(migrate(db)).toContain("0028_owner_identity.sql");
      const after = users(db);
      expect(after.slice(0, beforeUsers.length)).toEqual(beforeUsers);
      expect(after).toHaveLength(beforeUsers.length + 1);
      const owner = after[after.length - 1]!;
      expect(owner).toMatchObject({
        id: Math.max(...beforeUsers.map((u) => u.id)) + 1,
        name: "المالك",
        role: "owner",
      });
      const ownerSecrets = Object.values(
        (db.prepare("SELECT * FROM owner_auth LIMIT 1").get() ?? {}) as Record<string, unknown>,
      );
      expect(ownerSecrets).not.toContain(owner.pin_hash);
      expect(ownerId(db)).toBe(owner.id);
      expect(
        db.prepare("SELECT COUNT(*) AS n FROM users WHERE role='owner'").get(),
      ).toMatchObject({ n: 1 });
      expect(
        db.prepare("SELECT sql FROM sqlite_master WHERE type='table' AND name='users'").get(),
      ).toMatchObject({ sql: expect.stringContaining("'owner'") });
      const newIndexes = (
        db
          .prepare("SELECT type, name, tbl_name, sql FROM sqlite_master WHERE tbl_name='users' AND type='index'")
          .all() as Array<Record<string, unknown>>
      ).sort((a, b) => String(a.name).localeCompare(String(b.name)));
      expect(newIndexes).toEqual(oldIndexes);
      expect(db.prepare("SELECT * FROM pragma_foreign_key_check()").all()).toEqual([]);
      expect(transactions(db)).toEqual(beforeTx);
    } finally {
      db.close();
    }
  });

  it("0029 backfills invoices 14–22 exactly once and leaves old transactions untouched", () => {
    const db = openDb(tempCopy());
    try {
      skipMigrations(db, ["0028_owner_identity.sql"]);
      const beforeTx = transactions(db);
      const beforeAllocationIds = new Set(
        (
          db.prepare("SELECT id FROM payment_allocations").all() as Array<{ id: number }>
        ).map((r) => r.id),
      );
      expect(migrate(db)).toContain("0029_sale_payment_allocations.sql");
      expect(transactions(db)).toEqual(beforeTx);

      const added = db
        .prepare(
          `SELECT a.id, a.doc_id, a.amount FROM payment_allocations a
           JOIN transactions t ON t.id = a.transaction_id
           WHERE a.party_type='customer' AND a.doc_type='sales_invoice'
             AND t.ref_type='sales_invoice' AND t.reverses_id IS NULL
           ORDER BY a.doc_id`,
        )
        .all() as Array<{ id: number; doc_id: number; amount: number }>;
      const newRows = added.filter((r) => !beforeAllocationIds.has(r.id));
      expect(newRows.map((r) => r.doc_id)).toEqual([14, 15, 16, 17, 18, 19, 20, 21, 22]);
      expect(newRows.reduce((sum, r) => sum + r.amount, 0)).toBe(207000);

      for (const number of [14, 15, 16, 17, 18, 19, 20, 21, 22]) {
        const inv = db
          .prepare("SELECT id, total FROM sales_invoices WHERE number=?")
          .get(number) as { id: number; total: number };
        expect(allocationsRepo.invoiceRemaining(db, "sales_invoice", inv.id)).toBe(0);
        const allocations = allocationsRepo.allocationsOf(db, "sales_invoice", inv.id);
        expect(new Set(allocations.map((a) => a.transaction_id)).size).toBe(allocations.length);
      }
      expect(
        db
          .prepare(
            `SELECT COUNT(*) AS n FROM (
               SELECT doc_type, doc_id, transaction_id FROM payment_allocations
               GROUP BY doc_type, doc_id, transaction_id HAVING COUNT(*) > 1
             )`,
          )
          .get(),
      ).toMatchObject({ n: 0 });
      const bad = db
        .prepare(
          `SELECT si.id FROM sales_invoices si
           WHERE si.status <> 'void' AND (
             si.total - COALESCE((SELECT SUM(a.amount) FROM payment_allocations a
                WHERE a.doc_type='sales_invoice' AND a.doc_id=si.id), 0)
               - COALESCE((SELECT SUM(r.debt_reduction) FROM sales_returns r
                WHERE r.sales_invoice_id=si.id), 0)) < 0`,
        )
        .all();
      expect(bad).toEqual([]);
    } finally {
      db.close();
    }
  });
});
