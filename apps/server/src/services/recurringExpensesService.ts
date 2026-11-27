import type {
  recurringExpenseCreateSchema,
  recurringExpensePaySchema,
  recurringExpenseSkipSchema,
  recurringExpenseUpdateSchema,
} from "@cashier/shared";
import { recurringPeriods, type RecurringRule } from "@cashier/shared";
import type { z } from "zod";
import type { Db } from "../db/index.js";
import { AppError } from "../errors.js";
import * as accountsRepo from "../repositories/accountsRepository.js";
import * as repo from "../repositories/recurringExpensesRepository.js";
import type { RecurringRow } from "../repositories/recurringExpensesRepository.js";
import { addExpense } from "./accountsService.js";
import { audit } from "./auditService.js";

type Input<T extends z.ZodType> = z.output<T>;
export interface Ctx {
  deviceName?: string | undefined;
  isOwner: boolean;
  now?: Date | undefined;
}

const E = {
  ownerRequired: () => new AppError(403, "OWNER_REQUIRED", "هذا الإجراء للمالك فقط"),
  notFound: () => new AppError(404, "RECURRING_NOT_FOUND", "البند الدوري غير موجود"),
  categoryNotFound: () => new AppError(404, "EXPENSE_CATEGORY_NOT_FOUND", "تصنيف المصروف غير موجود"),
  accountMissing: () => new AppError(400, "ACCOUNT_MISSING", "الخزنة غير صحيحة"),
  accountInactive: () => new AppError(409, "ACCOUNT_INACTIVE", "هذا الحساب معطل"),
  periodInvalid: () =>
    new AppError(409, "RECURRING_PERIOD_INVALID", "هذه الفترة غير مستحقة أو تمت تسويتها"),
  alreadyHandled: () =>
    new AppError(409, "RECURRING_ALREADY_HANDLED", "هذه الفترة دُفعت أو تخطيت من قبل"),
  monthRequired: () => new AppError(400, "RECURRING_MONTH_REQUIRED", "اختر شهر الاستحقاق للدورة السنوية"),
};

function requireOwner(ctx: Ctx): void {
  if (!ctx.isOwner) throw E.ownerRequired();
}

const ruleOf = (row: RecurringRow): RecurringRule => ({
  period: row.period,
  due_day: row.due_day,
  due_month: row.due_month,
  remind_days_before: row.remind_days_before,
  start_date: row.start_date,
});

function getRow(db: Db, id: number, activeOnly = false): RecurringRow {
  const row = repo.findItem(db, id);
  if (!row || (activeOnly && row.is_active !== 1)) throw E.notFound();
  return row;
}

function checkCategory(db: Db, categoryId: number): void {
  if (!accountsRepo.findExpenseCategory(db, categoryId)) throw E.categoryNotFound();
}

function checkAccount(db: Db, code: string | null | undefined): void {
  if (!code) return;
  const acc = accountsRepo.findAccount(db, code);
  if (!acc) throw E.accountMissing();
  if (acc.is_active !== 1) throw E.accountInactive();
}

/** Unique violations are reported in plain Arabic; every other error keeps its original message. */
function insertPayment(
  db: Db,
  input: {
    recurringId: number;
    periodKey: string;
    transactionId: number | null;
    skipped: boolean;
    amount: number;
  },
): number {
  try {
    return repo.insertPayment(db, input);
  } catch (error) {
    const message = error instanceof Error ? error.message : "";
    if (message.includes("recurring_expense_payments") && message.includes("UNIQUE"))
      throw E.alreadyHandled();
    throw error;
  }
}

function view(db: Db, row: RecurringRow, ctx: Ctx) {
  const handled = repo.listHandled(db, row.id);
  return {
    id: row.id,
    name: row.name,
    category_id: row.category_id,
    category_name: row.category_name,
    amount: row.amount,
    is_variable: row.is_variable === 1,
    period: row.period,
    due_day: row.due_day,
    due_month: row.due_month,
    default_account: row.default_account,
    business_unit: row.business_unit,
    remind_days_before: row.remind_days_before,
    start_date: row.start_date,
    is_active: row.is_active === 1,
    handled_periods: handled.map((h) => h.period_key),
    periods: recurringPeriods(ruleOf(row), { now: ctx.now, handled }),
  };
}

export function listRecurring(db: Db, ctx: Ctx) {
  requireOwner(ctx);
  return { items: repo.listItems(db).map((row) => view(db, row, ctx)) };
}

/** Only active items, with unresolved periods (overdue, due and coming). */
export function listDueRecurring(db: Db, ctx: Ctx) {
  requireOwner(ctx);
  return { items: repo.listItems(db, true).map((row) => view(db, row, ctx)).filter((item) => item.periods.length > 0) };
}

export function getRecurring(db: Db, id: number, ctx: Ctx) {
  requireOwner(ctx);
  return view(db, getRow(db, id), ctx);
}

export function createRecurring(
  db: Db,
  input: Input<typeof recurringExpenseCreateSchema>,
  ctx: Ctx,
) {
  requireOwner(ctx);
  checkCategory(db, input.category_id);
  checkAccount(db, input.default_account);
  return db.transaction(() => {
    const id = repo.insertItem(db, {
      name: input.name,
      categoryId: input.category_id,
      amount: input.amount,
      isVariable: input.is_variable,
      period: input.period,
      dueDay: input.due_day,
      dueMonth: input.due_month ?? null,
      defaultAccount: input.default_account ?? null,
      businessUnit: input.business_unit,
      remindDaysBefore: input.remind_days_before,
      startDate: input.start_date,
    });
    audit(db, {
      action: "recurring_expense.create",
      deviceName: ctx.deviceName,
      entity: "recurring_expense",
      entityId: id,
      after: { ...input },
    });
    return view(db, getRow(db, id), ctx);
  })();
}

export function updateRecurring(
  db: Db,
  id: number,
  input: Input<typeof recurringExpenseUpdateSchema>,
  ctx: Ctx,
) {
  requireOwner(ctx);
  const row = getRow(db, id);
  if (input.category_id !== undefined) checkCategory(db, input.category_id);
  if ("default_account" in input) checkAccount(db, input.default_account);
  const period = input.period ?? row.period;
  const dueMonth = "due_month" in input ? input.due_month : row.due_month;
  if (period === "yearly" && !dueMonth) throw E.monthRequired();
  return db.transaction(() => {
    repo.updateItem(db, id, {
      name: input.name,
      categoryId: input.category_id,
      amount: input.amount,
      isVariable: input.is_variable,
      period: input.period,
      dueDay: input.due_day,
      dueMonth: input.due_month,
      defaultAccount: input.default_account,
      businessUnit: input.business_unit,
      remindDaysBefore: input.remind_days_before,
      startDate: input.start_date,
    });
    audit(db, {
      action: "recurring_expense.update",
      deviceName: ctx.deviceName,
      entity: "recurring_expense",
      entityId: id,
      before: { name: row.name, amount: row.amount, due_day: row.due_day },
      after: { ...input },
    });
    return view(db, getRow(db, id), ctx);
  })();
}

/** Deactivation keeps every past payment; it only stops new periods from appearing. */
export function deactivateRecurring(db: Db, id: number, ctx: Ctx) {
  requireOwner(ctx);
  const row = getRow(db, id);
  return db.transaction(() => {
    repo.updateItem(db, id, { isActive: false });
    audit(db, {
      action: "recurring_expense.deactivate",
      deviceName: ctx.deviceName,
      entity: "recurring_expense",
      entityId: id,
      before: { name: row.name, is_active: 1 },
      after: { name: row.name, is_active: 0 },
    });
    return view(db, getRow(db, id), ctx);
  })();
}

/** The expense row and the payment marker are written in ONE transaction. */
export function payRecurring(
  db: Db,
  id: number,
  input: Input<typeof recurringExpensePaySchema>,
  ctx: Ctx,
) {
  requireOwner(ctx);
  return db.transaction(() => {
    const row = getRow(db, id, true);
    // An already handled period is reported as a duplicate before the "not due" check.
    if (repo.findPayment(db, id, input.period_key)) throw E.alreadyHandled();
    const open = recurringPeriods(ruleOf(row), {
      now: ctx.now,
      handled: repo.listHandled(db, id),
    });
    if (!open.some((p) => p.period_key === input.period_key)) throw E.periodInvalid();

    const expense = addExpense(
      db,
      {
        account: input.account,
        category_id: row.category_id,
        // The expense schema accepts shop/repair; a service item gets its unit from the paying account.
        business_unit: row.business_unit === "service" ? undefined : row.business_unit,
        amount: input.amount,
        description: `${row.name} — ${input.period_key}`,
      },
      { deviceName: ctx.deviceName, isOwner: true },
      { type: "recurring_expense", id },
    );
    const paymentId = insertPayment(db, {
      recurringId: id,
      periodKey: input.period_key,
      transactionId: expense.id,
      skipped: false,
      amount: input.amount,
    });
    audit(db, {
      action: "recurring_expense.pay",
      deviceName: ctx.deviceName,
      entity: "recurring_expense",
      entityId: id,
      after: {
        payment_id: paymentId,
        period_key: input.period_key,
        transaction_id: expense.id,
        account: input.account,
        amount: input.amount,
      },
    });
    return {
      id: paymentId,
      period_key: input.period_key,
      transaction_id: expense.id,
      balance: expense.balance,
      warning: expense.warning,
    };
  })();
}

export function skipRecurring(
  db: Db,
  id: number,
  input: Input<typeof recurringExpenseSkipSchema>,
  ctx: Ctx,
) {
  requireOwner(ctx);
  return db.transaction(() => {
    const row = getRow(db, id, true);
    if (repo.findPayment(db, id, input.period_key)) throw E.alreadyHandled();
    const open = recurringPeriods(ruleOf(row), {
      now: ctx.now,
      handled: repo.listHandled(db, id),
    });
    if (!open.some((p) => p.period_key === input.period_key)) throw E.periodInvalid();
    const paymentId = insertPayment(db, {
      recurringId: id,
      periodKey: input.period_key,
      transactionId: null,
      skipped: true,
      amount: 0,
    });
    audit(db, {
      action: "recurring_expense.skip",
      deviceName: ctx.deviceName,
      entity: "recurring_expense",
      entityId: id,
      after: { payment_id: paymentId, period_key: input.period_key, reason: input.reason },
    });
    return { id: paymentId, period_key: input.period_key };
  })();
}
