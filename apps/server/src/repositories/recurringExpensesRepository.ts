import type { RecurringPeriod } from "@cashier/shared";
import type { Db } from "../db/index.js";
import { currentActor } from "../services/actorContext.js";
import type { BusinessUnit } from "./accountsRepository.js";

export interface RecurringRow {
  id: number;
  name: string;
  category_id: number;
  amount: number;
  is_variable: number;
  period: RecurringPeriod;
  due_day: number;
  due_month: number | null;
  default_account: string | null;
  business_unit: BusinessUnit;
  remind_days_before: number;
  start_date: string;
  is_active: number;
  created_at: string;
  category_name: string;
}

export interface RecurringPaymentRow {
  id: number;
  recurring_id: number;
  period_key: string;
  transaction_id: number | null;
  skipped: number;
  amount: number;
  paid_at: string;
}

export interface RecurringInsert {
  name: string;
  categoryId: number;
  amount: number;
  isVariable: boolean;
  period: RecurringPeriod;
  dueDay: number;
  dueMonth: number | null;
  defaultAccount: string | null;
  businessUnit: BusinessUnit;
  remindDaysBefore: number;
  startDate: string;
}

const COLS =
  "r.id, r.name, r.category_id, r.amount, r.is_variable, r.period, r.due_day, r.due_month, r.default_account, r.business_unit, r.remind_days_before, r.start_date, r.is_active, r.created_at, c.name AS category_name";

export function listItems(db: Db, activeOnly = false): RecurringRow[] {
  return db
    .prepare(
      `SELECT ${COLS} FROM recurring_expenses r
       JOIN expense_categories c ON c.id = r.category_id
       ${activeOnly ? "WHERE r.is_active = 1" : ""} ORDER BY r.id`,
    )
    .all() as RecurringRow[];
}

export function findItem(db: Db, id: number): RecurringRow | undefined {
  return db.prepare(`SELECT ${COLS} FROM recurring_expenses r JOIN expense_categories c ON c.id = r.category_id WHERE r.id = ?`).get(id) as RecurringRow | undefined;
}

export function listHandled(db: Db, recurringId: number): Array<{ period_key: string }> {
  return db
    .prepare("SELECT period_key FROM recurring_expense_payments WHERE recurring_id = ?")
    .all(recurringId) as Array<{ period_key: string }>;
}

export function insertItem(db: Db, input: RecurringInsert): number {
  const result = db
    .prepare(
      `INSERT INTO recurring_expenses
       (name, category_id, amount, is_variable, period, due_day, due_month, default_account,
        business_unit, remind_days_before, start_date)
       VALUES (?,?,?,?,?,?,?,?,?,?,?)`,
    )
    .run(
      input.name,
      input.categoryId,
      input.amount,
      input.isVariable ? 1 : 0,
      input.period,
      input.dueDay,
      input.dueMonth,
      input.defaultAccount,
      input.businessUnit,
      input.remindDaysBefore,
      input.startDate,
    );
  return Number(result.lastInsertRowid);
}

export interface RecurringUpdate {
  name?: string | undefined;
  categoryId?: number | undefined;
  amount?: number | undefined;
  isVariable?: boolean | undefined;
  period?: RecurringPeriod | undefined;
  dueDay?: number | undefined;
  dueMonth?: number | null | undefined;
  defaultAccount?: string | null | undefined;
  businessUnit?: BusinessUnit | undefined;
  remindDaysBefore?: number | undefined;
  startDate?: string | undefined;
  isActive?: boolean | undefined;
}

export function updateItem(db: Db, id: number, patch: RecurringUpdate): void {
  const columns: Array<[string, unknown]> = [];
  const add = (column: string, value: unknown) => {
    if (value !== undefined) columns.push([column, value]);
  };
  add("name", patch.name);
  add("category_id", patch.categoryId);
  add("amount", patch.amount);
  if (patch.isVariable !== undefined) add("is_variable", patch.isVariable ? 1 : 0);
  add("period", patch.period);
  add("due_day", patch.dueDay);
  add("due_month", patch.dueMonth);
  add("default_account", patch.defaultAccount);
  add("business_unit", patch.businessUnit);
  add("remind_days_before", patch.remindDaysBefore);
  add("start_date", patch.startDate);
  if (patch.isActive !== undefined) add("is_active", patch.isActive ? 1 : 0);
  if (!columns.length) return;
  db.prepare(
    `UPDATE recurring_expenses SET ${columns.map(([c]) => `${c} = ?`).join(", ")} WHERE id = ?`,
  ).run(...columns.map(([, v]) => v), id);
}

export function insertPayment(
  db: Db,
  input: {
    recurringId: number;
    periodKey: string;
    transactionId: number | null;
    skipped: boolean;
    amount: number;
  },
): number {
  const result = db
    .prepare(
      `INSERT INTO recurring_expense_payments
       (recurring_id, period_key, transaction_id, skipped, amount, paid_by)
       VALUES (?,?,?,?,?,?)`,
    )
    .run(
      input.recurringId,
      input.periodKey,
      input.transactionId,
      input.skipped ? 1 : 0,
      input.amount,
      currentActor().userId,
    );
  return Number(result.lastInsertRowid);
}

export function findPayment(
  db: Db,
  recurringId: number,
  periodKey: string,
): RecurringPaymentRow | undefined {
  return db
    .prepare("SELECT * FROM recurring_expense_payments WHERE recurring_id = ? AND period_key = ?")
    .get(recurringId, periodKey) as RecurringPaymentRow | undefined;
}

export function listPayments(db: Db, recurringId: number): RecurringPaymentRow[] {
  return db
    .prepare("SELECT * FROM recurring_expense_payments WHERE recurring_id = ? ORDER BY id")
    .all(recurringId) as RecurringPaymentRow[];
}
