import type { Db } from "../db/index.js";
import { AppError } from "../errors.js";
import type { AccountRow } from "../repositories/accountsRepository.js";
import * as accountsRepo from "../repositories/accountsRepository.js";
import * as repo from "../repositories/cashRepository.js";

export interface PaymentSplit {
  account: string;
  amount: number;
}
export interface PostedPayment {
  id: number;
  account: string;
  amount: number;
}
/** A cash account would go negative on a posted out-payment; warning only, never a block. */
export type PaymentWarning = {
  code: "SAFE_LOW" | "DRAWER_LOW" | "WALLET_LOW";
  message_ar: string;
};
export interface PostCashResult {
  payments: PostedPayment[];
  warning?: PaymentWarning | undefined;
}

const E = {
  mismatch: () =>
    new AppError(400, "PAYMENT_MISMATCH", "مجموع طرق الدفع لا يساوي الإجمالي"),
  duplicate: () =>
    new AppError(400, "PAYMENT_DUPLICATE_ACCOUNT", "لا يمكن تكرار نفس وسيلة الدفع"),
  invalid: () =>
    new AppError(400, "PAYMENT_ACCOUNT_INVALID", "وسيلة الدفع غير صحيحة أو معطلة"),
};

/** Warn when the paying account would go negative; the wording follows the account kind. */
export function lowBalanceWarning(
  db: Db,
  acc: AccountRow,
  amount: number,
): PaymentWarning | undefined {
  if (accountsRepo.balanceOf(db, acc.id) >= amount) return undefined;
  if (acc.code === "main")
    return { code: "SAFE_LOW", message_ar: "رصيد الخزنة الرئيسية أقل من المبلغ" };
  if (acc.type === "cash")
    return {
      code: "DRAWER_LOW",
      message_ar: "مبلغ أكبر من الرصيد في الدرج. أكمل العملية بعد سداد الدرج أولاً.",
    };
  return { code: "WALLET_LOW", message_ar: "رصيد المحفظة أقل من المبلغ" };
}

/** Backwards-compatible name used by the existing call sites and tests. */
export const drawerShortWarning = lowBalanceWarning;

/**
 * Posts the cash side of a document. `payments` omitted = the whole amount goes to the activity's own
 * drawer. Allowed accounts: that drawer, or an active wallet / InstaPay account that is NOT part of the
 * wallet-service float. The main safe and the service boxes can never be used here; the main safe is
 * allowed for supplier payments only when `allowMainSafe` is set (owner unlocked).
 * Returns the posted splits plus a low-balance warning when an out-payment leaves the paying account short.
 * Must be called inside the caller's DB transaction.
 */
export function postCash(
  db: Db,
  input: {
    direction: "in" | "out";
    kind: repo.CashKind;
    unit: repo.CashUnit;
    defaultAccount: "shop" | "repair";
    refType: string;
    refId: number;
    description: string;
    total: number;
    payments?: PaymentSplit[] | undefined;
    allowMainSafe?: boolean | undefined;
  },
): PostCashResult {
  if (!Number.isSafeInteger(input.total) || input.total <= 0) throw E.mismatch();
  const splits: PaymentSplit[] = input.payments?.length
    ? input.payments
    : [{ account: input.defaultAccount, amount: input.total }];

  const seen = new Set<string>();
  let sum = 0;
  for (const split of splits) {
    if (!Number.isSafeInteger(split.amount) || split.amount <= 0) throw E.invalid();
    if (seen.has(split.account)) throw E.duplicate();
    seen.add(split.account);
    sum += split.amount;
  }
  if (sum !== input.total) throw E.mismatch();

  const payments: PostedPayment[] = [];
  let warning: PaymentWarning | undefined;
  for (const split of splits) {
    const acc = accountsRepo.findAccount(db, split.account);
    if (!acc || acc.is_active !== 1) throw E.invalid();
    const ownDrawer = acc.code === input.defaultAccount;
    const channel = acc.type !== "cash" && acc.is_service !== 1;
    const mainSafe = acc.code === "main" && input.allowMainSafe === true;
    if (!ownDrawer && !channel && !mainSafe) throw E.invalid();
    if (input.direction === "out" && !warning)
      warning = drawerShortWarning(db, acc, split.amount);
    const id = repo.insertCashTransaction(db, {
      accountId: acc.id,
      direction: input.direction,
      amount: split.amount,
      kind: input.kind,
      refType: input.refType,
      refId: input.refId,
      description:
        splits.length > 1 ? `${input.description} (${acc.name})` : input.description,
      businessUnit: input.unit,
    });
    payments.push({ id, account: acc.code, amount: split.amount });
  }
  return { payments, ...(warning ? { warning } : {}) };
}
