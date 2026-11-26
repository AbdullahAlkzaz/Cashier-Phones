import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, test } from "vitest";
import { migrate, openDb } from "../db/index.js";
import * as accountsRepo from "../repositories/accountsRepository.js";
import { createClosing, getClosingAlerts, reopenClosing } from "./accountsService.js";
import { freshDb, nullBusinessUnitCount, signedSum } from "../testUtils.js";

const day1 = new Date("2026-11-25T10:00:00Z");
const day2 = new Date("2026-11-26T10:00:00Z");
const day3 = new Date("2026-11-27T10:00:00Z");

function codeOf(fn: () => unknown): string {
  try {
    fn();
  } catch (e) {
    return (e as { code?: string }).code ?? String(e);
  }
  return "NO_ERROR";
}

function lastAdjustment(db: ReturnType<typeof freshDb>, closingId: number) {
  return db
    .prepare(
      "SELECT id, account_id, direction, amount, kind, ref_type, business_unit FROM transactions WHERE ref_id = ? ORDER BY id DESC LIMIT 1",
    )
    .get(closingId) as {
    id: number;
    account_id: number;
    direction: "in" | "out";
    amount: number;
    kind: string;
    ref_type: string | null;
    business_unit: string | null;
  };
}

describe("closing basics", () => {
  test("migration 0019 preserves old closing rows and adds the two new columns", () => {
    const db = openDb(":memory:");
    const dir = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "db", "migrations");
    const old = fs
      .readdirSync(dir)
      .filter((f) => f.endsWith(".sql"))
      .sort()
      .filter((f) => f <= "0017_wallet_account_holder.sql");
    db.exec("CREATE TABLE _migrations (name TEXT PRIMARY KEY, applied_at TEXT NOT NULL DEFAULT (datetime('now')))");
    for (const file of old) {
      db.exec(fs.readFileSync(path.join(dir, file), "utf8"));
      db.prepare("INSERT INTO _migrations(name) VALUES (?)").run(file);
    }
    const shopId = accountsRepo.findAccount(db, "shop")!.id;
    db.prepare(
      "INSERT INTO daily_closings(account_id, closing_date, expected_cash, actual_cash, difference, closed_at, closed_by_owner, is_opening) VALUES (?, '2026-11-21', 1000, 1000, 0, '2026-11-21 18:00:00', 0, 0)",
    ).run(shopId);

    expect(migrate(db)).toContain("0019_closing_basics.sql");
    expect(
      db
        .prepare(
          "SELECT expected_cash, actual_cash, difference, denominations, voided_at FROM daily_closings WHERE account_id = ?",
        )
        .get(shopId),
    ).toEqual({ expected_cash: 1000, actual_cash: 1000, difference: 0, denominations: null, voided_at: null });
    db.close();
  });

  test("first closing is an opening balance: no reason, no alert", () => {
    const db = freshDb();
    const shopId = accountsRepo.findAccount(db, "shop")!.id;
    const closing = createClosing(
      db,
      { account: "shop", actual_cash: 3000 },
      { isOwner: false, now: day1 },
    );
    expect(closing.result).toBe("surplus");
    const tx = lastAdjustment(db, closing.id);
    expect(tx).toMatchObject({
      account_id: shopId,
      direction: "in",
      amount: 3000,
      kind: "adjustment",
      ref_type: "opening_balance",
      business_unit: "shop",
    });
    expect(signedSum(db, shopId)).toBe(3000);
    expect(getClosingAlerts(db).count).toBe(0);
    expect(nullBusinessUnitCount(db)).toBe(0);
  });

  test("later closings require a reason for a shortage and tag cash variance ref types", () => {
    const db = freshDb();
    createClosing(db, { account: "shop", actual_cash: 3000 }, { isOwner: false, now: day1 });
    expect(
      codeOf(() =>
        createClosing(db, { account: "shop", actual_cash: 0 }, { isOwner: false, now: day2 }),
      ),
    ).toBe("CLOSING_REASON_REQUIRED");

    const shortage = createClosing(
      db,
      { account: "shop", actual_cash: 0, reason: "عجز اليوم" },
      { isOwner: false, now: day2 },
    );
    expect(shortage.result).toBe("shortage");
    expect(lastAdjustment(db, shortage.id)).toMatchObject({
      direction: "out",
      amount: 3000,
      ref_type: "cash_shortage",
    });

    const surplus = createClosing(
      db,
      { account: "shop", actual_cash: 4000 },
      { isOwner: false, now: day3 },
    );
    expect(surplus.result).toBe("surplus");
    expect(lastAdjustment(db, surplus.id)).toMatchObject({
      direction: "in",
      amount: 4000,
      ref_type: "cash_surplus",
    });
    expect(nullBusinessUnitCount(db)).toBe(0);
  });

  test("owner reopen reverses the adjustment, allows the same day again, and refuses staff", () => {
    const db = freshDb();
    const shopId = accountsRepo.findAccount(db, "shop")!.id;
    createClosing(db, { account: "shop", actual_cash: 3000 }, { isOwner: false, now: day1 });
    const shortage = createClosing(
      db,
      { account: "shop", actual_cash: 0, reason: "عجز العد" },
      { isOwner: false, now: day2 },
    );
    const original = lastAdjustment(db, shortage.id);
    expect(signedSum(db, shopId)).toBe(0);

    expect(codeOf(() => reopenClosing(db, shortage.id, "خطأ في العد", { isOwner: false }))).toBe(
      "OWNER_REQUIRED",
    );

    const voided = reopenClosing(db, shortage.id, "خطأ في العد", {
      isOwner: true,
      deviceName: "cashier",
    });
    expect(voided.voided_at).toBeTruthy();
    const reversing = db
      .prepare("SELECT reverses_id, direction, amount, account_id, business_unit FROM transactions WHERE reverses_id = ?")
      .get(original.id) as { reverses_id: number; direction: string; amount: number; account_id: number; business_unit: string | null };
    expect(reversing).toMatchObject({
      reverses_id: original.id,
      direction: "in",
      amount: original.amount,
      account_id: shopId,
      business_unit: "shop",
    });
    expect(signedSum(db, shopId)).toBe(3000);

    const again = createClosing(
      db,
      { account: "shop", actual_cash: 1000, reason: "عجز بعد إعادة الفتح" },
      { isOwner: false, now: day2 },
    );
    expect(again.id).not.toBe(shortage.id);
    expect(signedSum(db, shopId)).toBe(1000);
    expect(
      db.prepare("SELECT COUNT(*) AS n FROM audit_log WHERE action = 'closing.reopen'").get(),
    ).toMatchObject({ n: 1 });
    expect(nullBusinessUnitCount(db)).toBe(0);
  });
});
