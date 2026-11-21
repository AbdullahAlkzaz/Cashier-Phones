import type {
  adjustmentCreateSchema,
  closingCreateSchema,
  closingListSchema,
  expenseCreateSchema,
  ledgerQuerySchema,
} from "@cashier/shared";
import type { z } from "zod";
import type { Db } from "../db/index.js";
import { AppError } from "../errors.js";
import * as repo from "../repositories/accountsRepository.js";
import { audit } from "./auditService.js";
import { cairoDate, cairoDayRange } from "./cairoTime.js";

type Input<T extends z.ZodType> = z.output<T>;
export interface Ctx {
  deviceName?: string | undefined;
}

const E = {
  accountMissing: () => new AppError(500, "ACCOUNT_MISSING", "الخزنة غير مهيأة"),
  categoryNotFound: () => new AppError(404, "EXPENSE_CATEGORY_NOT_FOUND", "تصنيف المصروف غير موجود"),
  closingDone: () => new AppError(409, "CLOSING_ALREADY_DONE", "تم تقفيل هذه الخزنة اليوم بالفعل"),
  reasonRequired: () => new AppError(400, "CLOSING_REASON_REQUIRED", "في عجز في الخزنة. اكتب سبب العجز قبل التقفيل"),
  closingNotFound: () => new AppError(404, "CLOSING_NOT_FOUND", "التقفيل غير موجود"),
};

/** Expenses in this category are posted as kind 'salary' (the schema has a separate kind for it). */
const SALARY_CATEGORY = "مرتبات";

function account(db: Db, code: string): repo.AccountRow {
  const row = repo.findAccount(db, code);
  if (!row) throw E.accountMissing();
  return row;
}

export interface ClosingView {
  id: number;
  account: string;
  account_name: string;
  closing_date: string;
  expected_cash: number;
  actual_cash: number;
  difference: number;
  result: "balanced" | "shortage" | "surplus";
  notes: string | null;
  closed_at: string;
  closed_by_owner: boolean;
  reviewed_at: string | null;
}

const toView = (c: repo.ClosingRow): ClosingView => ({
  id: c.id,
  account: c.account_code,
  account_name: c.account_name,
  closing_date: c.closing_date,
  expected_cash: c.expected_cash,
  actual_cash: c.actual_cash,
  difference: c.difference,
  result: c.difference === 0 ? "balanced" : c.difference < 0 ? "shortage" : "surplus",
  notes: c.notes,
  closed_at: c.closed_at,
  closed_by_owner: c.closed_by_owner === 1,
  reviewed_at: c.reviewed_at,
});

// ───────── balances & ledger (owner) ─────────
export function getAccounts(db: Db): Array<{ code: string; name: string; balance: number }> {
  return repo.listAccounts(db).map((a) => ({ code: a.code, name: a.name, balance: repo.balanceOf(db, a.id) }));
}

export function getLedger(db: Db, code: string, q: Input<typeof ledgerQuerySchema>) {
  const acc = account(db, code);
  const { items, total } = repo.listLedger(db, {
    accountId: acc.id,
    kind: q.kind,
    fromUtc: q.from ? cairoDayRange(q.from).from : undefined,
    toUtc: q.to ? cairoDayRange(q.to).to : undefined,
    limit: q.pageSize,
    offset: (q.page - 1) * q.pageSize,
  });
  return { items, total, page: q.page, pageSize: q.pageSize, balance: repo.balanceOf(db, acc.id) };
}

// ───────── expenses & manual adjustments (owner) ─────────
export function getExpenseCategories(db: Db) {
  return repo.listExpenseCategories(db);
}

export function addExpense(db: Db, input: Input<typeof expenseCreateSchema>, ctx: Ctx) {
  return db.transaction(() => {
    const acc = account(db, input.account);
    const category = repo.findExpenseCategory(db, input.category_id);
    if (!category) throw E.categoryNotFound();
    const description = input.description ?? category.name;
    const id = repo.insertTransaction(db, {
      accountId: acc.id,
      direction: "out",
      amount: input.amount,
      kind: category.name === SALARY_CATEGORY ? "salary" : "expense",
      expenseCategoryId: category.id,
      refType: "expense",
      description,
    });
    audit(db, {
      action: "expense.create",
      deviceName: ctx.deviceName,
      after: { transaction_id: id, account: acc.code, category: category.name, amount: input.amount, description },
    });
    return { id, balance: repo.balanceOf(db, acc.id) };
  })();
}

export function addAdjustment(db: Db, input: Input<typeof adjustmentCreateSchema>, ctx: Ctx) {
  return db.transaction(() => {
    const acc = account(db, input.account);
    const id = repo.insertTransaction(db, {
      accountId: acc.id,
      direction: input.direction,
      amount: input.amount,
      kind: "adjustment",
      refType: "manual",
      description: `تسوية يدوية: ${input.reason}`,
    });
    audit(db, {
      action: "account.adjustment",
      deviceName: ctx.deviceName,
      after: { transaction_id: id, account: acc.code, direction: input.direction, amount: input.amount, reason: input.reason },
    });
    return { id, balance: repo.balanceOf(db, acc.id) };
  })();
}

// ───────── daily closing ─────────
function daySummary(db: Db, acc: repo.AccountRow, date: string) {
  const range = cairoDayRange(date);
  const byKind = repo.sumByKind(db, acc.id, range.from, range.to);
  const sum = (dir: "in" | "out") => byKind.filter((r) => r.direction === dir).reduce((n, r) => n + r.total, 0);
  return {
    opening_balance: repo.balanceOf(db, acc.id, range.from),
    total_in: sum("in"),
    total_out: sum("out"),
    by_kind: byKind,
  };
}

/**
 * Staff see only whether each cashbox is closed (blind count): the expected amount stays hidden until
 * they have entered what is in the drawer. The owner also gets the expected amount and the day summary.
 */
export function getClosingStatus(db: Db, opts: { isOwner: boolean; now?: Date }) {
  const date = cairoDate(opts.now);
  return {
    date,
    accounts: repo.listAccounts(db).map((acc) => {
      const closing = repo.findClosing(db, acc.id, date);
      return {
        code: acc.code,
        name: acc.name,
        closed: closing !== undefined,
        closing: closing ? toView(closing) : null,
        ...(opts.isOwner && !closing
          ? { expected_cash: repo.balanceOf(db, acc.id), day: daySummary(db, acc, date) }
          : {}),
      };
    }),
  };
}

export function createClosing(
  db: Db,
  input: Input<typeof closingCreateSchema>,
  ctx: Ctx & { isOwner: boolean; now?: Date },
): ClosingView {
  return db.transaction(() => {
    const acc = account(db, input.account);
    const date = cairoDate(ctx.now);
    if (repo.findClosing(db, acc.id, date)) throw E.closingDone();

    const expected = repo.balanceOf(db, acc.id);
    const difference = input.actual_cash - expected;
    if (difference < 0 && !input.reason) throw E.reasonRequired();

    const closingId = repo.insertClosing(db, {
      accountId: acc.id,
      date,
      expected,
      actual: input.actual_cash,
      difference,
      notes: input.reason ?? null,
      closedByOwner: ctx.isOwner,
      reviewed: difference === 0 || ctx.isOwner,
    });
    if (difference !== 0) {
      // Keeps balance == sum(transactions) == what is really in the drawer.
      const txId = repo.insertTransaction(db, {
        accountId: acc.id,
        direction: difference < 0 ? "out" : "in",
        amount: Math.abs(difference),
        kind: "adjustment",
        refType: "daily_closing",
        refId: closingId,
        description: `${difference < 0 ? "عجز" : "زيادة"} تقفيل ${date}${input.reason ? `: ${input.reason}` : ""}`,
      });
      repo.setClosingAdjustment(db, closingId, txId);
    }
    audit(db, {
      action: difference === 0 ? "closing.create" : "closing.difference",
      deviceName: ctx.deviceName,
      after: {
        closing_id: closingId,
        account: acc.code,
        date,
        expected_cash: expected,
        actual_cash: input.actual_cash,
        difference,
        reason: input.reason ?? null,
        closed_by_owner: ctx.isOwner,
      },
    });
    return toView(repo.findClosingById(db, closingId)!);
  })();
}

export function listClosings(db: Db, q: Input<typeof closingListSchema>) {
  const { items, total } = repo.listClosings(db, q.pageSize, (q.page - 1) * q.pageSize);
  return { items: items.map(toView), total, page: q.page, pageSize: q.pageSize };
}

/** Closings with a difference that the owner has not looked at yet (closed by staff). */
export function getClosingAlerts(db: Db) {
  const items = repo.listUnreviewed(db).map(toView);
  return { count: items.length, items };
}

export function reviewClosing(db: Db, id: number, note: string | undefined, ctx: Ctx): ClosingView {
  return db.transaction(() => {
    const closing = repo.findClosingById(db, id);
    if (!closing) throw E.closingNotFound();
    if (repo.markReviewed(db, id)) {
      audit(db, {
        action: "closing.review",
        deviceName: ctx.deviceName,
        after: { closing_id: id, account: closing.account_code, date: closing.closing_date, difference: closing.difference, note: note ?? null },
      });
    }
    return toView(repo.findClosingById(db, id)!);
  })();
}
