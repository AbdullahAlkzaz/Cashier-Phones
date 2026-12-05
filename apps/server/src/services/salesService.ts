import { createHash } from "node:crypto";
import { computeInvoiceTotals } from "@cashier/shared";
import type { Db } from "../db/index.js";
import { AppError, Errors } from "../errors.js";
import * as repo from "../repositories/salesRepository.js";
import * as dashboardRepo from "../repositories/salesDashboardRepository.js";
import * as allocationsRepo from "../repositories/paymentAllocationsRepository.js";
import * as idempotencyRepo from "../repositories/idempotencyRepository.js";
import { audit } from "./auditService.js";
import { consumeFifo, lastInsertRowid, recordSaleLots } from "./fifoService.js";
import { postCash, type PaymentSplit } from "./paymentsService.js";
import { getSetting } from "./settingsService.js";
import {
  assertActiveCustomer,
  customerRemaining,
} from "./customersService.js";

type ProductItem = {
  kind: "product";
  product_id: number;
  qty: number;
  unit_price: number;
};
type PhoneItem = { kind: "phone"; phone_id: number; unit_price: number };
type SaleInput = {
  request_id?: string;
  idempotency_key?: string;
  kind: "products" | "phones";
  customer_id?: number;
  invoice_date: string;
  items: Array<ProductItem | PhoneItem>;
  payments?: PaymentSplit[] | undefined;
};

export interface IdempotencyContext {
  scope: string;
  route: string;
}

function stableJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(stableJson).join(",")}]`;
  if (value && typeof value === "object") {
    const obj = value as Record<string, unknown>;
    const keys = Object.keys(obj).sort();
    return `{${keys.map((k) => `${JSON.stringify(k)}:${stableJson(obj[k])}`).join(",")}}`;
  }
  return JSON.stringify(value);
}

function hashPayload(input: unknown): string {
  return createHash("sha256").update(stableJson(input)).digest("hex");
}

function requestHash(input: SaleInput): string {
  const { idempotency_key: _ignored, ...rest } = input;
  return hashPayload(rest);
}

function legacyRequestHash(input: unknown): string {
  return hashPayload(input);
}

function idempotencyConflict(): AppError {
  return new AppError(
    409,
    "IDEMPOTENCY_CONFLICT",
    "تم إرسال نفس مفتاح منع التكرار مع بيانات مختلفة",
  );
}

export function pruneIdempotencyKeys(db: Db, olderThanDays = 7): number {
  const cutoff = new Date(Date.now() - olderThanDays * 24 * 60 * 60 * 1000).toISOString();
  const info = db
    .prepare("DELETE FROM idempotency_keys WHERE created_at < ?")
    .run(cutoff);
  return Number(info.changes);
}

function constraintError(error: unknown): never {
  const message = error instanceof Error ? error.message : "";
  if (message.includes("sales_invoices.request_id"))
    throw new AppError(
      409,
      "DUPLICATE_SALE_REQUEST",
      "تم تسجيل طلب البيع من قبل",
    );
  throw error;
}

function detail(db: Db, id: number): Record<string, unknown> {
  const invoice = repo.getSale(db, id);
  const row = dashboardRepo.saleDetailRow(db, id);
  if (!invoice || !row) throw Errors.saleNotFound();
  const paid = Number(row.paid ?? 0);
  const returnedDebt = Number(row.returned_debt ?? 0);
  const total = Number(row.total ?? 0);
  const remaining = Math.max(0, total - paid - returnedDebt);
  const cost = Number(row.product_cost ?? 0) + Number(row.phone_cost ?? 0);
  const profit = Math.round(
    total - Number(row.returned_total ?? 0) - (cost - Number(row.returned_cost ?? 0)),
  );
  return {
    ...invoice,
    ...row,
    paid,
    remaining,
    payment_status: remaining <= 0 ? "paid" : paid > 0 ? "partial" : "unpaid",
    profit,
    returns: dashboardRepo.saleReturnsForInvoice(db, id),
    items: repo.getSaleItems(db, id),
    payments: repo.getSalePayments(db, id),
  };
}

export function getSales(
  db: Db,
  input: {
    search: string;
    date_from?: string;
    date_to?: string;
    return_filter?: "all" | "none" | "has_return";
    page: number;
    page_size: number;
  },
) {
  return repo.listSales(db, {
    search: input.search,
    dateFrom: input.date_from,
    dateTo: input.date_to,
    returnFilter: input.return_filter,
    page: input.page,
    pageSize: input.page_size,
  });
}

export function getSaleById(db: Db, id: number) {
  return detail(db, id);
}

export function createSale(
  db: Db,
  input: SaleInput,
  idem?: IdempotencyContext,
): Record<string, unknown> {
  if (
    input.items.some((item) =>
      input.kind === "products"
        ? item.kind !== "product"
        : item.kind !== "phone",
    )
  )
    throw Errors.saleItemsKindMismatch();
  const keys = input.items.map((item) =>
    item.kind === "product" ? `p:${item.product_id}` : `h:${item.phone_id}`,
  );
  if (new Set(keys).size !== keys.length) throw Errors.duplicateSaleItem();

  const idempotencyKey = input.idempotency_key;
  const hash = idempotencyKey ? requestHash(input) : null;
  const idemCtx = idempotencyKey
    ? (idem ?? { scope: "anon", route: "/api/v1/sales" })
    : undefined;

  try {
    return db.transaction(() => {
      if (idempotencyKey && idemCtx) {
        const existingKey = idempotencyRepo.findIdempotency(db, idemCtx.scope, idempotencyKey);
        if (existingKey) {
          const legacyHash = legacyRequestHash(input);
          if (existingKey.request_hash !== hash && existingKey.request_hash !== legacyHash) {
            throw idempotencyConflict();
          }
          return JSON.parse(existingKey.response_json) as Record<string, unknown>;
        }
      }

      if (input.request_id) {
        const existing = repo.findSaleByRequestId(db, input.request_id);
        if (existing) return detail(db, existing.id);
      }

      const lineTotals: number[] = [];
      const productItems = input.items.filter(
        (item): item is ProductItem => item.kind === "product",
      );
      for (const item of productItems) {
        const product = repo.findProductForSale(db, item.product_id);
        if (!product || product.is_active !== 1)
          throw Errors.saleProductNotAvailable();
        const available = repo.currentProductQty(db, item.product_id);
        if (!Number.isSafeInteger(available) || available < item.qty)
          throw Errors.insufficientStock();
        if (item.unit_price !== product.sale_price || item.unit_price <= 0)
          throw Errors.salePriceChanged();
        const lineTotal = item.qty * item.unit_price;
        if (!Number.isSafeInteger(lineTotal) || lineTotal <= 0)
          throw Errors.saleTotalInvalid();
        lineTotals.push(lineTotal);
      }
      const phoneItems = input.items.filter(
        (item): item is PhoneItem => item.kind === "phone",
      );
      for (const item of phoneItems) {
        const phone = repo.findPhoneForSale(db, item.phone_id);
        if (!phone || phone.status !== "in_stock")
          throw Errors.phoneNotAvailable();
        if (item.unit_price !== phone.sale_price || item.unit_price <= 0)
          throw Errors.salePriceChanged();
        lineTotals.push(item.unit_price);
      }

      const enabled = getSetting(db, "tax_enabled") === "1";
      const rateBp = Number(getSetting(db, "tax_rate_bp") ?? "0");
      if (!Number.isSafeInteger(rateBp) || rateBp < 0)
        throw Errors.saleTotalInvalid();
      const totals = computeInvoiceTotals(lineTotals, 0, { enabled, rateBp });
      if (!Number.isSafeInteger(totals.total) || totals.total <= 0)
        throw Errors.saleTotalInvalid();

      // Omitted payments = full cash; an explicit [] = fully on credit.
      const paidNow =
        input.payments === undefined
          ? totals.total
          : input.payments.reduce((sum, payment) => sum + payment.amount, 0);
      if (!Number.isSafeInteger(paidNow) || paidNow < 0)
        throw Errors.paidNowInvalid();
      // Overpayment keeps the legacy error code; a smaller sum is now a deliberate credit sale.
      if (paidNow > totals.total)
        throw new AppError(
          400,
          "PAYMENT_MISMATCH",
          "مجموع طرق الدفع لا يساوي إجمالي الفاتورة",
        );
      const isCredit = paidNow < totals.total;
      if (isCredit && input.customer_id === undefined)
        throw Errors.saleCreditRequiresCustomer();
      if (input.customer_id !== undefined) {
        const customer = assertActiveCustomer(db, input.customer_id);
        // NULL means no limit; 0 forbids every credit sale.
        const limit = customer.credit_limit;
        if (
          isCredit &&
          limit !== null &&
          customerRemaining(db, input.customer_id) + (totals.total - paidNow) > limit
        )
          throw Errors.customerCreditLimitExceeded();
      }

      const number = repo.nextSaleNumber(db);
      const invoiceId = repo.insertInvoice(db, {
        number,
        request_id: input.request_id ?? null,
        kind: input.kind,
        customer_id: input.customer_id ?? null,
        invoice_date: input.invoice_date,
        subtotal: totals.subtotal,
        tax_rate_bp: totals.taxRateBp,
        tax: totals.tax,
        total: totals.total,
      });
      let productIndex = 0;
      let phoneIndex = 0;
      for (const item of input.items) {
        if (item.kind === "product") {
          const product = repo.findProductForSale(db, item.product_id)!;
          const lineTotal = lineTotals[productIndex++]!;
          // FIFO: oldest lots first; must run before this sale's stock movement.
          const fifo = consumeFifo(
            db,
            item.product_id,
            item.qty,
            product.cost_price,
          );
          repo.insertProductItem(db, {
            invoice_id: invoiceId,
            product_id: item.product_id,
            qty: item.qty,
            unit_price: item.unit_price,
            unit_cost: fifo.unitCost,
            line_total: lineTotal,
          });
          recordSaleLots(db, lastInsertRowid(db), fifo);
          repo.insertStockMovement(db, {
            product_id: item.product_id,
            qty_change: -item.qty,
            unit_cost: fifo.unitCost,
            invoice_id: invoiceId,
          });
          repo.decrementProductQty(db, item.product_id, item.qty);
        } else {
          const phone = repo.findPhoneForSale(db, item.phone_id)!;
          const lineTotal = lineTotals[productItems.length + phoneIndex++]!;
          repo.insertPhoneItem(db, {
            invoice_id: invoiceId,
            phone_id: item.phone_id,
            unit_price: item.unit_price,
            unit_cost: phone.cost_price,
            line_total: lineTotal,
          });
          if (!repo.markPhoneSold(db, item.phone_id))
            throw Errors.phoneNotAvailable();
        }
      }
      const accountId = repo.findShopAccountId(db);
      if (accountId === undefined) throw Errors.shopAccountMissing();
      // A fully-credit sale has no cash movement at all; postCash rejects a zero total.
      const posted = paidNow > 0
        ? postCash(db, {
            direction: "in",
            kind: "sale",
            unit: "shop",
            defaultAccount: "shop",
            refType: "sales_invoice",
            refId: invoiceId,
            description: `بيع فاتورة رقم ${number}${isCredit ? " — آجل" : ""}`,
            total: paidNow,
            payments: input.payments,
          })
        : { payments: [] as Array<{ id: number; account: string; amount: number }> };
      // Same-transaction allocation as purchases; mixed payments give one row per split.
      for (const p of posted.payments)
        allocationsRepo.insertAllocation(db, {
          partyType: "customer",
          docType: "sales_invoice",
          docId: invoiceId,
          transactionId: p.id,
          amount: p.amount,
        });
      audit(db, {
        action: "sale.create",
        entity: "sales_invoice",
        entityId: invoiceId,
        after: {
          number,
          kind: input.kind,
          customer_id: input.customer_id ?? null,
          total: totals.total,
          paid_now: paidNow,
          remaining: totals.total - paidNow,
          item_count: input.items.length,
          payments: posted.payments.map((p) => ({ account: p.account, amount: p.amount })),
        },
      });
      const result = detail(db, invoiceId);
      if (idempotencyKey && idemCtx && hash) {
        idempotencyRepo.insertIdempotency(db, {
          scope: idemCtx.scope,
          key: idempotencyKey,
          route: idemCtx.route,
          requestHash: hash,
          responseJson: JSON.stringify(result),
        });
      }
      return result;
    })();
  } catch (error) {
    constraintError(error);
  }
}

/**
 * Owner-only sale cancellation. A void is a new reversing entry set: no invoice row is edited
 * except its status, allocations stay in history, and stock/cash are reversed in one transaction.
 * A sale with later collections or a return cannot be voided until those are reversed separately.
 */
export function voidSale(db: Db, id: number): Record<string, unknown> {
  return db.transaction(() => {
    const invoice = repo.getSale(db, id);
    if (!invoice) throw Errors.saleNotFound();
    if (invoice.status !== "posted") throw Errors.saleVoided();
    if (repo.saleReturnCount(db, id) > 0) throw Errors.saleHasReturns();
    if (allocationsRepo.hasLaterAllocations(db, "sales_invoice", id))
      throw Errors.saleHasPayments();

    const phoneIds = repo.salePhoneIdsForVoid(db, id);
    for (const phoneId of phoneIds)
      if (!repo.isLatestSaleForPhone(db, phoneId, id))
        throw Errors.salePhoneNotVoidable();

    for (const tx of repo.originalSaleTxs(db, id))
      repo.insertSaleReversal(db, {
        accountId: tx.account_id,
        amount: tx.amount,
        invoiceId: id,
        reversesId: tx.id,
        description: `عكس بيع فاتورة رقم ${invoice.number}`,
      });
    for (const item of repo.saleStockItemsForVoid(db, id)) {
      repo.insertVoidStockMovement(db, {
        productId: item.product_id,
        qty: item.qty,
        unitCost: item.unit_cost,
        invoiceId: id,
      });
      repo.incrementProductQty(db, item.product_id, item.qty);
    }
    for (const phoneId of phoneIds) repo.restorePhoneToStock(db, phoneId);
    repo.markSaleVoid(db, id);
    audit(db, {
      action: "sale.void",
      entity: "sales_invoice",
      entityId: id,
      before: { status: invoice.status, total: invoice.total },
      after: { status: "void" },
    });
    return repo.getSale(db, id)!;
  })();
}
