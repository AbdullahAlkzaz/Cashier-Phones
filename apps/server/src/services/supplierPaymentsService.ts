import type { Db } from "../db/index.js";
import { AppError, Errors } from "../errors.js";
import * as allocationsRepo from "../repositories/paymentAllocationsRepository.js";
import * as repo from "../repositories/suppliersRepository.js";
import { audit } from "./auditService.js";
import {
  assertPaymentSchedule,
  linkPaymentToSchedule,
} from "./supplierPaymentScheduleService.js";
import { postCash, type PaymentSplit, type PaymentWarning } from "./paymentsService.js";

export interface SupplierPaymentInput {
  amount: number;
  payments?: PaymentSplit[] | undefined;
  note?: string | null | undefined;
  dry_run?: boolean;
  schedule_id?: number | undefined;
}

export interface SupplierPaymentResult {
  dry_run: boolean;
  allocations: Array<{ doc_id: number; invoice_number: number; amount: number }>;
  transaction_id?: number;
  schedule_id?: number;
  /** Only present on commit; dry_run never warns. Warning only, never a block. */
  warning?: PaymentWarning;
}

const E = {
  amountInvalid: () =>
    new AppError(400, "SUPPLIER_PAYMENT_AMOUNT", "المبلغ يجب أن يكون أكبر من صفر"),
};

function nullable(value: string | null | undefined): string | null {
  return typeof value === "string" && value.trim() ? value.trim() : null;
}

/** One planned allocation: document id, invoice number, piasters to apply. */
type PlanRow = { doc_id: number; invoice_number: number; amount: number };

/** Oldest-first allocation plan for `amount` over the supplier's open invoices; `left` is the unpaid remainder. */
function allocationPlan(db: Db, supplierId: number, amount: number): { plan: PlanRow[]; left: number } {
  const plan: PlanRow[] = [];
  let left = amount;
  for (const inv of allocationsRepo.openInvoicesBySupplier(db, supplierId)) {
    if (left <= 0) break;
    const take = Math.min(left, inv.remaining);
    if (take > 0) {
      plan.push({ doc_id: inv.id, invoice_number: inv.number, amount: take });
      left -= take;
    }
  }
  return { plan, left };
}

function sameAllocations(a: PlanRow[], b: PlanRow[]): boolean {
  return (
    a.length === b.length &&
    a.every((row, i) => row.doc_id === b[i]!.doc_id && row.invoice_number === b[i]!.invoice_number && row.amount === b[i]!.amount)
  );
}

/**
 * Pays a supplier from the shop drawer (or wallets): allocates the amount to the supplier's open
 * invoices, oldest first. `dry_run: true` returns the allocation plan without writing anything;
 * the client calls again without dry_run to commit. At commit the distribution is recomputed
 * inside the same transaction — if it differs from the last dry_run plan, the payment is
 * rejected with an Arabic error. Owner-only route (see suppliersRoutes).
 */
export function paySupplier(
  db: Db,
  supplierId: number,
  input: SupplierPaymentInput,
): SupplierPaymentResult {
  return db.transaction(() => {
    const supplier = repo.findSupplier(db, supplierId);
    if (!supplier) throw Errors.supplierNotFound();
    if (supplier.is_active !== 1) throw Errors.supplierInactive();
    if (!Number.isSafeInteger(input.amount) || input.amount <= 0) throw E.amountInvalid();
    // Validated before dry_run too, so the confirmation screen cannot suggest a closed row.
    if (input.schedule_id !== undefined)
      assertPaymentSchedule(db, supplierId, input.schedule_id);
    const totalRemaining = allocationsRepo.supplierRemaining(db, supplierId);
    if (input.amount > totalRemaining) throw Errors.supplierDebtExceeded();

    // Allocate to the oldest open invoices first (the plan the client saw in the dry_run).
    const { plan, left } = allocationPlan(db, supplierId, input.amount);
    if (left !== 0) throw Errors.supplierDebtExceeded();

    if (input.dry_run) return { dry_run: true, allocations: plan };

    // Commit: recompute the distribution inside the same transaction and reject with an Arabic
    // error if it differs from the plan the client got in the last dry_run.
    const recomputed = allocationPlan(db, supplierId, input.amount).plan;
    if (!sameAllocations(plan, recomputed))
      throw new AppError(409, "SUPPLIER_PAYMENT_PLAN_MISMATCH", "تغيّرت توزيعات الدفع أثناء الدفع — أعد المحاولة");

    const posted = postCash(db, {
      direction: "out",
      kind: "purchase",
      unit: "shop",
      defaultAccount: "shop",
      refType: "supplier_payment",
      refId: supplierId,
      description: `دفع دين المورد ${supplier.name}`,
      total: input.amount,
      payments: input.payments,
      allowMainSafe: true,
    });
    const transactionId = posted.payments[0]!.id;
    for (const row of plan)
      allocationsRepo.insertAllocation(db, {
        partyType: "supplier",
        docType: "purchase_invoice",
        docId: row.doc_id,
        transactionId,
        amount: row.amount,
      });
    if (input.schedule_id !== undefined)
      linkPaymentToSchedule(db, input.schedule_id, transactionId, input.amount);
    audit(db, {
      action: "supplier.payment",
      entity: "supplier",
      entityId: supplierId,
      after: {
        amount: input.amount,
        allocations: plan,
        note: nullable(input.note),
        ...(input.schedule_id === undefined ? {} : { schedule_id: input.schedule_id }),
      },
    });
    return {
      dry_run: false,
      allocations: plan,
      transaction_id: transactionId,
      ...(input.schedule_id === undefined ? {} : { schedule_id: input.schedule_id }),
      ...(posted.warning ? { warning: posted.warning } : {}),
    };
  })();
}

/** Supplier statement: invoices, payments, returns, running remaining per invoice. */
export function getSupplierStatement(db: Db, supplierId: number) {
  assertSupplier(db, supplierId);
  return allocationsRepo.supplierStatement(db, supplierId);
}

/** Suppliers with debt, largest first, with the oldest open invoice date. */
export function getSupplierDebts(db: Db) {
  return allocationsRepo.supplierDebts(db);
}

function assertSupplier(db: Db, id: number): void {
  if (!repo.findSupplier(db, id)) throw Errors.supplierNotFound();
}
