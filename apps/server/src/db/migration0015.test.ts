import { existsSync, mkdtempSync, cpSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, test } from "vitest";
import type { Db } from "../db/index.js";
import { openDb, migrate } from "../db/index.js";
import { freshDb, signedSum } from "../testUtils.js";
import * as accountsRepo from "../repositories/accountsRepository.js";
import * as allocationsRepo from "../repositories/paymentAllocationsRepository.js";

const backup = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "../../../../apps/desktop/data/cashier.db.bak-before-0015",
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
  reverses_id: number | null;
  description: string | null;
};

function snapshot(db: Db): TxRow[] {
  return db
    .prepare(
      "SELECT id, account_id, direction, amount, kind, ref_type, ref_id, reverses_id, description FROM transactions ORDER BY id",
    )
    .all() as TxRow[];
}

function copyBackupToTemp(): string {
  const dir = mkdtempSync(path.join(tmpdir(), "cashier-0015-"));
  const file = path.join(dir, "cashier.db");
  cpSync(backup, file);
  return file;
}

describe.skipIf(!backupExists)("0015 on a copy of the real DB (backup present)", () => {
  test("applies 0015; every old invoice is settled; no old row changed", () => {
    const file = copyBackupToTemp();
    const db = openDb(file);
    try {
      const before = snapshot(db);
      const applied = migrate(db);
      expect(applied).toContain("0015_supplier_debts.sql");

      // Every non-void purchase invoice: remaining = 0 (total − allocations − return reductions).
      const purchases = db
        .prepare("SELECT id, total FROM purchase_invoices WHERE status <> 'void'")
        .all() as Array<{ id: number; total: number }>;
      expect(purchases.length).toBeGreaterThan(0);
      for (const inv of purchases) {
        expect(allocationsRepo.invoiceRemaining(db, "purchase_invoice", inv.id)).toBe(0);
        const paid = (
          db
            .prepare(
              "SELECT COALESCE(SUM(amount), 0) AS n FROM payment_allocations WHERE doc_type = 'purchase_invoice' AND doc_id = ?",
            )
            .get(inv.id) as { n: number }
        ).n;
        expect(paid).toBe(inv.total);
      }
      // Every non-void sales invoice: remaining = 0.
      const sales = db
        .prepare("SELECT id, total FROM sales_invoices WHERE status <> 'void'")
        .all() as Array<{ id: number; total: number }>;
      for (const inv of sales) {
        expect(allocationsRepo.invoiceRemaining(db, "sales_invoice", inv.id)).toBe(0);
      }

      // Invariants (a)/(b) on the migrated copy.
      for (const acc of accountsRepo.listAccounts(db)) {
        expect(accountsRepo.balanceOf(db, acc.id)).toBe(signedSum(db, acc.id));
      }
      expect(
        db.prepare("SELECT COUNT(*) AS n FROM transactions WHERE business_unit IS NULL").get(),
      ).toMatchObject({ n: 0 });
      expect(
        (db.prepare("SELECT COUNT(*) AS n FROM payment_allocations").get() as { n: number }).n,
      ).toBeGreaterThan(0);

      // No old row changed (only allocations were added).
      const after = snapshot(db);
      const afterById = new Map(after.map((r) => [r.id, r]));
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
        expect(row!.reverses_id).toBe(old.reverses_id);
        expect(row!.description).toBe(old.description);
      }
    } finally {
      db.close();
    }
  });
});

test("freshDb applies 0015 on an empty database (verifications pass)", () => {
  const db = freshDb();
  expect(
    (db.prepare("SELECT COUNT(*) AS n FROM payment_allocations").get() as { n: number }).n,
  ).toBe(0);
  db.close();
});
