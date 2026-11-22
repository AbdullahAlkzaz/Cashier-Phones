import { describe, expect, test } from "vitest";
import * as accountsRepo from "../repositories/accountsRepository.js";
import { freshDb } from "../testUtils.js";
import * as accountsService from "./accountsService.js";

type Db = ReturnType<typeof freshDb>;

function seedExpenseCategory(db: Db): number {
  db.prepare("INSERT INTO expense_categories(name, is_recurring) VALUES ('تجربة', 0)").run();
  return (db.prepare("SELECT id FROM expense_categories WHERE name = 'تجربة'").get() as { id: number }).id;
}

function seedWallet(db: Db): void {
  db.prepare(
    "INSERT INTO accounts(code, name, type, is_active, is_service) VALUES ('w2', 'واليت2', 'wallet', 1, 0)",
  ).run();
}

describe("A4: addExpense returns a DRAWER_LOW warning when the drawer is short (warn, do not block)", () => {
  test("warns when amount > drawer balance, posts anyway", () => {
    const db = freshDb();
    const categoryId = seedExpenseCategory(db);
    const res = accountsService.addExpense(
      db,
      { account: "shop", category_id: categoryId, amount: 1000 },
      {},
    );
    expect(res.warning).toMatchObject({ code: "DRAWER_LOW" });
    expect(typeof (res.warning as { message_ar?: string })?.message_ar).toBe("string");
    expect(res.balance).toBe(-1000);
  });

  test("no warning when the drawer covers the amount", () => {
    const db = freshDb();
    db.prepare(
      "INSERT INTO transactions(account_id, direction, amount, kind, ref_type, ref_id, description, business_unit) VALUES ((SELECT id FROM accounts WHERE code = 'shop'), 'in', 5000, 'expense', 'x', 1, 'seed', 'shop')",
    ).run();
    const categoryId = seedExpenseCategory(db);
    const res = accountsService.addExpense(
      db,
      { account: "shop", category_id: categoryId, amount: 100 },
      {},
    );
    expect(res.warning).toBeUndefined();
    expect(res.balance).toBe(4900);
  });

  test("no warning for wallets (only drawers warn)", () => {
    const db = freshDb();
    seedWallet(db);
    const categoryId = seedExpenseCategory(db);
    const res = accountsService.addExpense(
      db,
      { account: "w2", category_id: categoryId, amount: 100 },
      {},
    );
    expect(res.warning).toBeUndefined();
  });
});
