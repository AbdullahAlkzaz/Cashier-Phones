import type { Db } from "../db/index.js";
import { Errors } from "../errors.js";
import * as repo from "../repositories/customersRepository.js";
import type { CustomerRow } from "../repositories/customersRepository.js";
import * as allocationsRepo from "../repositories/paymentAllocationsRepository.js";
import { audit } from "./auditService.js";
import { currentActor } from "./actorContext.js";
import { cairoDayAt } from "./supplierPaymentScheduleService.js";
import { postCash, type PaymentSplit, type PostedPayment } from "./paymentsService.js";

export interface CustomerPaymentInput {
  amount: number;
  payments?: PaymentSplit[] | undefined;
  note?: string | null | undefined;
  dry_run?: boolean;
}

export interface CustomerPaymentResult {
  dry_run: boolean;
  allocations: Array<{
    doc_id: number;
    doc_type: "sales_invoice" | "customer_opening";
    number: number;
    date: string;
    amount: number;
  }>;
  transaction_id?: number;
}

type PlanRow = {
  docId: number;
  docType: "sales_invoice" | "customer_opening";
  number: number;
  date: string;
  amount: number;
};

function nullable(value: unknown): string | null {
  return typeof value === "string" && value.trim() ? value.trim() : null;
}

function assertCustomer(db: Db, id: number): CustomerRow {
  const customer = repo.findCustomer(db, id);
  if (!customer) throw Errors.customerNotFound();
  return customer;
}

function editable(row: CustomerRow) {
  return {
    name: row.name,
    phone: row.phone,
    notes: row.notes,
    creditLimit: row.credit_limit,
  };
}

export function getCustomers(
  db: Db,
  input: {
    search: string;
    status: "active" | "inactive" | "all";
    dueOnly: boolean;
  },
) {
  return repo.listCustomers(db, input);
}

export function createCustomer(
  db: Db,
  input: {
    name: string;
    phone?: string;
    notes?: string;
    credit_limit?: number | null;
  },
): CustomerRow {
  return db.transaction(() => {
    if (repo.findCustomerByName(db, input.name)) throw Errors.duplicateCustomer();
    const id = repo.insertCustomer(db, {
      name: input.name,
      phone: nullable(input.phone),
      notes: nullable(input.notes),
      creditLimit: input.credit_limit === undefined ? null : input.credit_limit,
    });
    audit(db, {
      action: "customer.create",
      entity: "customer",
      entityId: id,
      after: {
        name: input.name,
        credit_limit: input.credit_limit === undefined ? null : input.credit_limit,
      },
    });
    return repo.findCustomer(db, id)!;
  })();
}

export function updateCustomer(
  db: Db,
  id: number,
  input: {
    name?: string;
    phone?: string;
    notes?: string;
    credit_limit?: number | null;
  },
): CustomerRow {
  return db.transaction(() => {
    const current = assertCustomer(db, id);
    const before = editable(current);
    const after = {
      name: input.name ?? current.name,
      phone: input.phone === undefined ? current.phone : nullable(input.phone),
      notes: input.notes === undefined ? current.notes : nullable(input.notes),
      creditLimit:
        input.credit_limit === undefined ? current.credit_limit : input.credit_limit,
    };
    if (JSON.stringify(before) === JSON.stringify(after))
      throw Errors.customerNoChange();
    if (
      after.name !== before.name &&
      repo.findCustomerByName(db, after.name, id)
    )
      throw Errors.duplicateCustomer();
    repo.updateCustomer(db, id, after);
    audit(db, {
      action: "customer.update",
      entity: "customer",
      entityId: id,
      before,
      after,
    });
    return repo.findCustomer(db, id)!;
  })();
}

export function setCustomerStatus(
  db: Db,
  id: number,
  input: { is_active: boolean; reason?: string },
): CustomerRow {
  return db.transaction(() => {
    const current = assertCustomer(db, id);
    if ((current.is_active === 1) === input.is_active)
      throw Errors.customerNoChange();
    repo.setCustomerActive(db, id, input.is_active);
    const reason = nullable(input.reason);
    audit(db, {
      action: input.is_active ? "customer.activate" : "customer.deactivate",
      entity: "customer",
      entityId: id,
      before: { is_active: current.is_active === 1 },
      after: { is_active: input.is_active, ...(reason ? { reason } : {}) },
    });
    return repo.findCustomer(db, id)!;
  })();
}

/** Opening balance is a debt document only: no transaction row, no stock and no cash. */
export function createCustomerOpening(
  db: Db,
  id: number,
  input: { opening_date: string; total: number; notes?: string },
): { id: number; customer_id: number; opening_date: string; total: number } {
  return db.transaction(() => {
    const customer = assertCustomer(db, id);
    if (customer.is_active !== 1) throw Errors.customerInactive();
    if (!Number.isSafeInteger(input.total) || input.total <= 0)
      throw Errors.customerOpeningInvalid();
    if (repo.hasOpening(db, id)) throw Errors.customerOpeningExists();
    const openingId = repo.insertOpening(db, {
      customerId: id,
      openingDate: input.opening_date,
      total: input.total,
      notes: nullable(input.notes),
      createdBy: currentActor().userId,
    });
    audit(db, {
      action: "customer.opening.create",
      entity: "customer_opening",
      entityId: openingId,
      after: {
        customer_id: id,
        opening_date: input.opening_date,
        total: input.total,
      },
    });
    return {
      id: openingId,
      customer_id: id,
      opening_date: input.opening_date,
      total: input.total,
    };
  })();
}

export function getCustomerSummary(db: Db, id: number) {
  const customer = assertCustomer(db, id);
  const sale = db
    .prepare(
      `SELECT COUNT(*) AS count, COALESCE(SUM(total), 0) AS total
         FROM sales_invoices WHERE customer_id = ? AND status <> 'void'`,
    )
    .get(id) as { count: number; total: number };
  const opening = db
    .prepare(
      `SELECT COUNT(*) AS count, COALESCE(SUM(total), 0) AS total
         FROM customer_openings WHERE customer_id = ?`,
    )
    .get(id) as { count: number; total: number };
  const collected = (
    db
      .prepare(
        `SELECT COALESCE((SELECT SUM(a.amount) FROM payment_allocations a
                            JOIN sales_invoices si ON si.id = a.doc_id
                            WHERE a.party_type = 'customer' AND a.doc_type = 'sales_invoice'
                              AND si.customer_id = ?), 0)
              + COALESCE((SELECT SUM(a.amount) FROM payment_allocations a
                            JOIN customer_openings co ON co.id = a.doc_id
                            WHERE a.party_type = 'customer' AND a.doc_type = 'customer_opening'
                              AND co.customer_id = ?), 0) AS n`,
      )
      .get(id, id) as { n: number }
  ).n;
  const returned = (
    db
      .prepare(
        `SELECT COALESCE(SUM(sr.debt_reduction), 0) AS n FROM sales_returns sr
          WHERE sr.customer_id = ?
             OR sr.sales_invoice_id IN (SELECT id FROM sales_invoices WHERE customer_id = ?)`,
      )
      .get(id, id) as { n: number }
  ).n;
  return {
    customer: { id: customer.id, name: customer.name, phone: customer.phone },
    stats: {
      invoice_count: sale.count,
      opening_count: opening.count,
      sales_total: sale.total,
      openings_total: opening.total,
      collected,
      returned,
      remaining: allocationsRepo.customerRemaining(db, id),
      credit_limit: customer.credit_limit,
    },
  };
}

function allocationPlan(db: Db, customerId: number, amount: number): PlanRow[] {
  const plan: PlanRow[] = [];
  let left = amount;
  for (const doc of allocationsRepo.openDocumentsByCustomer(db, customerId)) {
    if (left <= 0) break;
    const take = Math.min(left, doc.remaining);
    if (take <= 0) continue;
    plan.push({
      docId: doc.id,
      docType: doc.docType,
      number: doc.number,
      date: doc.date,
      amount: take,
    });
    left -= take;
  }
  return plan;
}

function sameAllocations(a: PlanRow[], b: PlanRow[]): boolean {
  return (
    a.length === b.length &&
    a.every(
      (row, i) =>
        row.docId === b[i]!.docId &&
        row.docType === b[i]!.docType &&
        row.amount === b[i]!.amount,
    )
  );
}

/** One transaction per method; a split may cross an invoice/opening boundary. */
function allocationsForPayments(
  plan: PlanRow[],
  payments: PostedPayment[],
): Array<{ row: PlanRow; transactionId: number; amount: number }> {
  const remaining = plan.map((row) => ({ ...row, left: row.amount }));
  const result: Array<{ row: PlanRow; transactionId: number; amount: number }> = [];
  let index = 0;
  for (const payment of payments) {
    let left = payment.amount;
    while (left > 0) {
      const row = remaining[index];
      if (!row) throw Errors.customerDebtExceeded();
      const take = Math.min(left, row.left);
      result.push({ row, transactionId: payment.id, amount: take });
      row.left -= take;
      left -= take;
      if (row.left === 0) index += 1;
    }
  }
  if (index !== remaining.length) throw Errors.customerDebtExceeded();
  return result;
}

/**
 * Collects a customer debt into the shop drawer (or a wallet). Dry run returns the oldest-first
 * distribution without writing; commit recomputes it in the same transaction and rejects a stale
 * preview. Overpayment is always rejected.
 */
export function collectCustomer(
  db: Db,
  id: number,
  input: CustomerPaymentInput,
): CustomerPaymentResult {
  return db.transaction(() => {
    const customer = assertCustomer(db, id);
    if (!Number.isSafeInteger(input.amount) || input.amount <= 0)
      throw Errors.customerOpeningInvalid();
    const remaining = allocationsRepo.customerRemaining(db, id);
    if (input.amount > remaining) throw Errors.customerDebtExceeded();
    const plan = allocationPlan(db, id, input.amount);
    if (plan.reduce((sum, row) => sum + row.amount, 0) !== input.amount)
      throw Errors.customerDebtExceeded();
    if (input.dry_run)
      return { dry_run: true, allocations: plan.map(({ docId, docType, number, date, amount }) => ({ doc_id: docId, doc_type: docType, number, date, amount })) };

    const recomputed = allocationPlan(db, id, input.amount);
    if (!sameAllocations(plan, recomputed))
      throw Errors.customerPaymentPlanMismatch();
    const note = nullable(input.note);
    const posted = postCash(db, {
      direction: "in",
      kind: "sale",
      unit: "shop",
      defaultAccount: "shop",
      refType: "customer_payment",
      refId: id,
      description: `تحصيل دين العميل ${customer.name}${note ? ` — ${note}` : ""}`,
      total: input.amount,
      payments: input.payments,
    });
    for (const item of allocationsForPayments(plan, posted.payments))
      allocationsRepo.insertAllocation(db, {
        partyType: "customer",
        docType: item.row.docType,
        docId: item.row.docId,
        transactionId: item.transactionId,
        amount: item.amount,
      });
    audit(db, {
      action: "customer.collect",
      entity: "customer",
      entityId: id,
      after: {
        amount: input.amount,
        note,
        allocations: plan.map((row) => ({
          doc_type: row.docType,
          doc_id: row.docId,
          amount: row.amount,
        })),
      },
    });
    return {
      dry_run: false,
      allocations: plan.map(({ docId, docType, number, date, amount }) => ({ doc_id: docId, doc_type: docType, number, date, amount })),
      transaction_id: posted.payments[0]!.id,
    };
  })();
}

export type CustomerStatementQuery = {
  status?: "all" | "paid" | "unpaid";
  date_from?: string;
  date_to?: string;
};

export function getCustomerStatement(
  db: Db,
  id: number,
  query: CustomerStatementQuery = {},
) {
  const customer = assertCustomer(db, id);
  const documents = allocationsRepo.openDocumentsByCustomer(db, id).map((doc) => ({
    id: doc.id,
    doc_type: doc.docType,
    number: doc.number,
    date: doc.date,
    total: doc.total,
    paid: doc.paid,
    returned: doc.returned,
    remaining: doc.remaining,
  }));
  let balance = 0;
  const sales: number[] = [];
  const openings: number[] = [];
  const returns: number[] = [];
  const collected: number[] = [];
  const lines = allocationsRepo.customerStatementEvents(db, id).map((event) => {
    if (event.type === "sale") sales.push(event.amount);
    if (event.type === "opening") openings.push(event.amount);
    if (event.type === "return") returns.push(-event.amount);
    if (event.type === "payment") collected.push(-event.amount);
    balance += event.amount;
    return {
      key: event.key,
      date: cairoDayAt(event.at),
      type: event.type,
      number: event.number,
      doc_type: event.doc_type,
      doc_id: event.doc_id,
      amount: event.amount,
      balance_after: balance,
      at: event.at,
      created_at: event.created_at,
      refund_amount: event.refund_amount ?? undefined,
      debt_reduction: event.debt_reduction ?? undefined,
      origin: event.origin,
      method: event.account_name,
      method_code: event.account_code,
      status:
        event.type === "payment" ||
        event.type === "return" ||
        (event.doc_remaining ?? 0) <= 0
          ? ("paid" as const)
          : ("unpaid" as const),
      recorder: event.recorder,
      note: event.notes,
    };
  });
  const filtered = lines.filter((line) => {
    if (query.date_from && line.date < query.date_from) return false;
    if (query.date_to && line.date > query.date_to) return false;
    if (!query.status || query.status === "all") return true;
    return line.status === query.status;
  });
  const sum = (values: number[]) => values.reduce((total, n) => total + n, 0);
  return {
    customer: {
      id: customer.id,
      name: customer.name,
      phone: customer.phone,
      is_active: customer.is_active,
      credit_limit: customer.credit_limit,
    },
    documents,
    total_remaining: documents.reduce((total, doc) => total + doc.remaining, 0),
    lines: filtered,
    cards: {
      sales: sum(sales),
      openings: sum(openings),
      returns: sum(returns),
      collected: sum(collected),
      remaining: Math.max(0, balance),
    },
  };
}

export function getCustomerDebts(db: Db) {
  return allocationsRepo.customerDebts(db);
}

export function customerRemaining(db: Db, id: number): number {
  return allocationsRepo.customerRemaining(db, id);
}

/** Used by sale creation; never thrown for an unknown customer without the caller's check. */
export function assertActiveCustomer(db: Db, id: number): CustomerRow {
  const customer = assertCustomer(db, id);
  if (customer.is_active !== 1) throw Errors.customerInactive();
  return customer;
}

export function creditLimitOf(db: Db, id: number): number | null {
  return assertCustomer(db, id).credit_limit;
}
