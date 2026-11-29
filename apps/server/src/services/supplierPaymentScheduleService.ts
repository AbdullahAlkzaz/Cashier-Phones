import type { Db } from "../db/index.js";
import { AppError, Errors } from "../errors.js";
import * as suppliersRepo from "../repositories/suppliersRepository.js";
import * as allocationsRepo from "../repositories/paymentAllocationsRepository.js";
import * as repo from "../repositories/supplierPaymentScheduleRepository.js";
import type {
  SupplierScheduleRow,
} from "../repositories/supplierPaymentScheduleRepository.js";
import { currentActor } from "./actorContext.js";
import { audit } from "./auditService.js";

/** Piasters -> plain Arabic-readable EGP text, same whole-amount style as the UI. */
function egp(piasters: number): string {
  return (piasters / 100).toLocaleString("en-US", { maximumFractionDigits: 2 });
}

export type ScheduleBudget = {
  remaining: number;
  scheduled: number;
  available: number;
  overage: number;
};

/**
 * Read-only budget for a supplier's plans. Always called inside the caller's transaction
 * so the remaining debt and the other scheduled rows are read from one consistent snapshot.
 * `excludeId` is the row being edited (its own amount must not count against itself).
 */
export function scheduleBudget(
  db: Db,
  supplierId: number,
  excludeId?: number,
): ScheduleBudget {
  const remaining = Math.max(0, allocationsRepo.supplierRemaining(db, supplierId));
  const scheduled = repo.scheduledTotal(db, supplierId, excludeId);
  return {
    remaining,
    scheduled,
    available: Math.max(0, remaining - scheduled),
    overage: Math.max(0, scheduled - remaining),
  };
}

const E = {
  invalidDate: () =>
    new AppError(400, "SUPPLIER_SCHEDULE_DATE", "التاريخ غير صحيح", undefined, "due_date"),
  invalidAmount: () =>
    new AppError(400, "SUPPLIER_SCHEDULE_AMOUNT", "المبلغ يجب أن يكون أكبر من صفر", undefined, "amount"),
  overAvailable: (b: ScheduleBudget) =>
    new AppError(
      400,
      "SUPPLIER_SCHEDULE_OVER_AVAILABLE",
      `المتاح للجدولة ${egp(b.available)} ج.م فقط (الباقي ${egp(b.remaining)}، المجدول ${egp(b.scheduled)})`,
      undefined,
      "amount",
    ),
};

function assertWithinAvailable(amount: number, budget: ScheduleBudget): void {
  if (amount > budget.available) throw E.overAvailable(budget);
}

function nullable(value: string | null | undefined): string | null {
  return typeof value === "string" && value.trim() ? value.trim() : null;
}

function isCalendarDate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

function assertSupplier(db: Db, supplierId: number): void {
  if (!suppliersRepo.findSupplier(db, supplierId)) throw Errors.supplierNotFound();
}

function assertAmount(amount: number): void {
  if (!Number.isSafeInteger(amount) || amount <= 0) throw E.invalidAmount();
}

/** Shared Cairo calendar day for read-only overdue checks; injectable for tests. */
export function cairoDay(now: number = Date.now()): string {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: "Africa/Cairo",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(new Date(now));
  const part = (type: Intl.DateTimeFormatPartTypes) =>
    parts.find((item) => item.type === type)?.value ?? "";
  return `${part("year")}-${part("month")}-${part("day")}`;
}

/** Stored UTC timestamp (ISO or SQLite datetime) -> Cairo calendar day for display. */
export function cairoDayAt(at: string): string {
  const hasZone = /(Z|[+-]\d{2}:\d{2})$/i.test(at);
  const ms = new Date(hasZone ? at : `${at.replace(" ", "T")}Z`).getTime();
  return Number.isNaN(ms) ? at.slice(0, 10) : cairoDay(ms);
}

/** Called by the payment service inside its transaction, before any cash row is posted. */
export function assertPaymentSchedule(
  db: Db,
  supplierId: number,
  scheduleId: number,
): SupplierScheduleRow {
  const row = repo.findForSupplier(db, scheduleId, supplierId);
  if (!row) throw Errors.supplierScheduleNotFound();
  if (row.status !== "scheduled") throw Errors.supplierScheduleClosed();
  return row;
}

/** Marks a scheduled payment as paid and links it to the real cash transaction. */
export function linkPaymentToSchedule(
  db: Db,
  scheduleId: number,
  transactionId: number,
  amount: number,
): void {
  repo.markPaid(db, scheduleId, transactionId);
  audit(db, {
    action: "supplier.schedule.paid",
    entity: "supplier_payment_schedule",
    entityId: scheduleId,
    after: { payment_transaction_id: transactionId, amount },
  });
}

export class SupplierPaymentScheduleService {
  /** `now` is injectable so Cairo-day overdue/postpone rules can be tested deterministically. */
  constructor(
    private readonly db: Db,
    private readonly now: () => number = Date.now,
  ) {}

  private cairoToday(): string {
    return cairoDay(this.now());
  }

  list(supplierId: number) {
    assertSupplier(this.db, supplierId);
    const today = this.cairoToday();
    return repo.listBySupplier(this.db, supplierId).map((row) => ({
      ...row,
      // Derived on read only: future postpones clear the flag, no row is rewritten.
      overdue: row.status === "scheduled" && row.due_date < today,
    }));
  }

  create(
    supplierId: number,
    input: { due_date: string; amount: number; note?: string | null },
  ) {
    assertSupplier(this.db, supplierId);
    if (!isCalendarDate(input.due_date)) throw E.invalidDate();
    assertAmount(input.amount);
    return this.db.transaction(() => {
      assertWithinAvailable(input.amount, scheduleBudget(this.db, supplierId));
      const id = repo.insert(this.db, {
        supplierId,
        dueDate: input.due_date,
        amount: input.amount,
        note: nullable(input.note),
        createdBy: currentActor().userId,
      });
      audit(this.db, {
        action: "supplier.schedule.create",
        entity: "supplier_payment_schedule",
        entityId: id,
        after: {
          supplier_id: supplierId,
          due_date: input.due_date,
          amount: input.amount,
          note: nullable(input.note),
        },
      });
      return repo.find(this.db, id)!;
    })();
  }

  update(
    supplierId: number,
    scheduleId: number,
    input: { due_date?: string; amount?: number; note?: string | null },
  ) {
    assertSupplier(this.db, supplierId);
    return this.db.transaction(() => {
      const before = this.openRow(supplierId, scheduleId);
      if (input.due_date !== undefined && !isCalendarDate(input.due_date))
        throw E.invalidDate();
      if (input.amount !== undefined) assertAmount(input.amount);
      const after = {
        due_date: input.due_date ?? before.due_date,
        amount: input.amount ?? before.amount,
        note: input.note === undefined ? before.note : nullable(input.note),
      };
      // Editing an amount excludes the row itself from "already scheduled".
      if (input.amount !== undefined && input.amount !== before.amount)
        assertWithinAvailable(
          input.amount,
          scheduleBudget(this.db, supplierId, scheduleId),
        );
      if (
        after.due_date === before.due_date &&
        after.amount === before.amount &&
        after.note === before.note
      )
        throw Errors.supplierScheduleNoChange();
      repo.update(this.db, scheduleId, {
        dueDate: after.due_date,
        amount: after.amount,
        note: after.note,
      });
      audit(this.db, {
        action: "supplier.schedule.update",
        entity: "supplier_payment_schedule",
        entityId: scheduleId,
        before: {
          due_date: before.due_date,
          amount: before.amount,
          note: before.note,
        },
        after,
      });
      return repo.find(this.db, scheduleId)!;
    })();
  }

  cancel(
    supplierId: number,
    scheduleId: number,
    input: { reason?: string | null } = {},
  ) {
    assertSupplier(this.db, supplierId);
    return this.db.transaction(() => {
      const before = this.openRow(supplierId, scheduleId);
      repo.setStatus(this.db, scheduleId, "cancelled");
      audit(this.db, {
        action: "supplier.schedule.cancel",
        entity: "supplier_payment_schedule",
        entityId: scheduleId,
        before: { status: before.status, due_date: before.due_date },
        after: {
          status: "cancelled",
          reason: nullable(input.reason),
        },
      });
      return repo.find(this.db, scheduleId)!;
    })();
  }

  postpone(
    supplierId: number,
    scheduleId: number,
    input: { due_date: string; reason?: string | null },
  ) {
    assertSupplier(this.db, supplierId);
    if (!isCalendarDate(input.due_date)) throw E.invalidDate();
    return this.db.transaction(() => {
      const before = this.openRow(supplierId, scheduleId);
      // Cairo calendar day, compared as YYYY-MM-DD. Postponing to today is not allowed.
      if (input.due_date <= this.cairoToday())
        throw Errors.supplierSchedulePastDate();
      repo.postpone(this.db, scheduleId, input.due_date);
      audit(this.db, {
        action: "supplier.schedule.postpone",
        entity: "supplier_payment_schedule",
        entityId: scheduleId,
        before: {
          due_date: before.due_date,
          postpone_count: before.postpone_count,
        },
        after: {
          due_date: input.due_date,
          postpone_count: before.postpone_count + 1,
          reason: nullable(input.reason),
        },
      });
      return repo.find(this.db, scheduleId)!;
    })();
  }

  overdueAlert() {
    const items = repo.overdue(this.db, this.cairoToday());
    return {
      count: items.length,
      total: items.reduce((sum, row) => sum + row.amount, 0),
      items,
    };
  }

  private openRow(supplierId: number, scheduleId: number): SupplierScheduleRow {
    const row = repo.findForSupplier(this.db, scheduleId, supplierId);
    if (!row) throw Errors.supplierScheduleNotFound();
    if (row.status !== "scheduled") throw Errors.supplierScheduleClosed();
    return row;
  }
}
