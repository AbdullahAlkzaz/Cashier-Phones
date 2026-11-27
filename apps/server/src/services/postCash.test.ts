import { describe, expect, test } from "vitest";
import { AppError } from "../errors.js";
import * as accountsRepo from "../repositories/accountsRepository.js";
import { freshDb } from "../testUtils.js";
import { postCash } from "./paymentsService.js";
import type { CashKind, CashUnit } from "../repositories/cashRepository.js";

type Base = {
  direction: "in" | "out";
  kind: CashKind;
  unit: CashUnit;
  defaultAccount: "shop" | "repair";
  refType: string;
  refId: number;
  description: string;
};

const base: Base = {
  direction: "out",
  kind: "purchase",
  unit: "shop",
  defaultAccount: "shop",
  refType: "t",
  refId: 1,
  description: "x",
};

function balanceOf(db: ReturnType<typeof freshDb>, code: string): number {
  return accountsRepo.balanceOf(db, accountsRepo.findAccount(db, code)!.id);
}

describe("postCash allowed accounts (A3)", () => {
  test("staff cannot pay from the main safe", () => {
    const db = freshDb();
    expect(() =>
      postCash(db, {
        ...base,
        total: 100,
        payments: [{ account: "main", amount: 100 }],
        allowMainSafe: false,
      }),
    ).toThrow(AppError);
  });

  test("owner can pay from the main safe when unlocked (allowMainSafe)", () => {
    const db = freshDb();
    const res = postCash(db, {
      ...base,
      total: 100,
      payments: [{ account: "main", amount: 100 }],
      allowMainSafe: true,
    });
    expect(res.payments.map((p) => p.account)).toEqual(["main"]);
    expect(balanceOf(db, "main")).toBe(-100); // direction is 'out' (purchase)
  });

  test("the services box is still forbidden, even for the owner", () => {
    const db = freshDb();
    expect(() =>
      postCash(db, {
        ...base,
        total: 100,
        payments: [{ account: "services", amount: 100 }],
      }),
    ).toThrow(AppError);
    expect(() =>
      postCash(db, {
        ...base,
        total: 100,
        payments: [{ account: "services", amount: 100 }],
        allowMainSafe: true,
      }),
    ).toThrow(AppError);
  });

  test("the shop drawer and non-service wallets stay allowed for staff", () => {
    const db = freshDb();
    db.prepare(
      "INSERT INTO accounts(code, name, type, is_active, is_service) VALUES ('w1', 'واليت', 'wallet', 1, 0)",
    ).run();
    const res = postCash(db, {
      ...base,
      total: 100,
      payments: [{ account: "shop", amount: 100 }],
      allowMainSafe: false,
    });
    expect(res.payments.map((p) => p.account)).toEqual(["shop"]);
    const res2 = postCash(db, {
      ...base,
      total: 40,
      payments: [{ account: "w1", amount: 40 }],
      allowMainSafe: false,
    });
    expect(res2.payments.map((p) => p.account)).toEqual(["w1"]);
  });
});

describe("postCash low-balance warnings (step 5)", () => {
  test("drawer warning warns but never blocks", () => {
    const db = freshDb();
    const res = postCash(db, { ...base, total: 9999 });
    expect(res.warning?.code).toBe("DRAWER_LOW");
    expect(typeof res.warning?.message_ar).toBe("string");
    expect(balanceOf(db, "shop")).toBe(-9999);
  });

  test("main safe uses SAFE_LOW and its own message", () => {
    const db = freshDb();
    const res = postCash(db, {
      ...base,
      total: 100,
      payments: [{ account: "main", amount: 100 }],
      allowMainSafe: true,
    });
    expect(res.warning).toEqual({
      code: "SAFE_LOW",
      message_ar: "رصيد الخزنة الرئيسية أقل من المبلغ",
    });
    expect(balanceOf(db, "main")).toBe(-100);
  });

  test("a wallet uses its own message", () => {
    const db = freshDb();
    db.prepare(
      "INSERT INTO accounts(code, name, type, is_active, is_service) VALUES ('w1', 'واليت', 'wallet', 1, 0)",
    ).run();
    const res = postCash(db, {
      ...base,
      total: 100,
      payments: [{ account: "w1", amount: 100 }],
    });
    expect(res.warning).toEqual({
      code: "WALLET_LOW",
      message_ar: "رصيد المحفظة أقل من المبلغ",
    });
    expect(balanceOf(db, "w1")).toBe(-100);
  });

  test("no warning when the drawer covers the amount", () => {
    const db = freshDb();
    postCash(db, {
      direction: "in",
      kind: "sale",
      unit: "shop",
      defaultAccount: "shop",
      refType: "sales_invoice",
      refId: 1,
      description: "محطز",
      total: 5000,
    });
    const res = postCash(db, { ...base, total: 3000 });
    expect(res.warning).toBeUndefined();
    expect(balanceOf(db, "shop")).toBe(2000);
  });
});
