import { computeInvoiceTotals } from "@cashier/shared";
import type { Db } from "../db/index.js";
import { AppError, Errors } from "../errors.js";
import * as repo from "../repositories/returnsRepository.js";
import { audit } from "./auditService.js";
import { restoreSaleLots } from "./fifoService.js";
import { postCash, type PaymentSplit } from "./paymentsService.js";
import * as allocationsRepo from "../repositories/paymentAllocationsRepository.js";

type ListQuery = {
  search: string;
  date_from?: string;
  date_to?: string;
  page: number;
  page_size: number;
};
type SaleReturnInput = {
  request_id?: string;
  sales_invoice_id: number;
  return_date: string;
  reason?: string | null | undefined;
  items: Array<{ sales_item_id: number; qty: number; restock: boolean }>;
  payments?: PaymentSplit[] | undefined;
};
type PurchaseReturnInput = {
  request_id?: string;
  purchase_invoice_id: number;
  return_date: string;
  reason?: string | null | undefined;
  items: Array<{ purchase_item_id: number; qty: number }>;
};

function constraintError(error: unknown): never {
  const message = error instanceof Error ? error.message : "";
  if (
    message.includes("sales_returns.request_id") ||
    message.includes("purchase_returns.request_id")
  )
    throw new AppError(
      409,
      "DUPLICATE_RETURN_REQUEST",
      "تم تسجيل طلب المرتجع من قبل",
    );
  throw error;
}

const cleanReason = (reason: string | null | undefined): string | null =>
  reason?.trim() ? reason.trim() : null;

// ───────── Sales returns ─────────
function saleReturnDetail(db: Db, id: number): Record<string, unknown> {
  const header = repo.getSaleReturn(db, id);
  if (!header) throw Errors.returnNotFound();
  return { ...header, items: repo.getSaleReturnItems(db, id) };
}

export function getSaleReturns(db: Db, input: ListQuery) {
  return repo.listSaleReturns(db, {
    search: input.search,
    dateFrom: input.date_from,
    dateTo: input.date_to,
    page: input.page,
    pageSize: input.page_size,
  });
}

export function getSaleReturnById(db: Db, id: number) {
  return saleReturnDetail(db, id);
}

export function getReturnableSaleItems(db: Db, invoiceId: number) {
  const invoice = repo.getSaleInvoice(db, invoiceId);
  if (!invoice) throw Errors.saleNotFound();
  const items = repo.listReturnableSaleItems(db, invoiceId).map((row) => {
    const remaining = Number(row.qty) - Number(row.returned_qty);
    const returnable =
      row.phone_id !== null
        ? row.phone_status === "sold"
          ? remaining
          : 0
        : remaining;
    return { ...row, returnable_qty: Math.max(0, returnable) };
  });
  return { invoice, items };
}

export function createSaleReturn(
  db: Db,
  input: SaleReturnInput,
): Record<string, unknown> {
  if (!Number.isSafeInteger(input.sales_invoice_id) || input.sales_invoice_id <= 0)
    throw Errors.saleReturnRequiresInvoice();
  const keys = input.items.map((item) => item.sales_item_id);
  if (new Set(keys).size !== keys.length) throw Errors.duplicateReturnItem();

  try {
    return db.transaction(() => {
      if (input.request_id) {
        const existing = repo.findSaleReturnByRequestId(db, input.request_id);
        if (existing) return saleReturnDetail(db, existing.id);
      }
      const invoice = repo.getSaleInvoice(db, input.sales_invoice_id);
      if (!invoice) throw Errors.saleNotFound();
      if (invoice.status !== "posted") throw Errors.returnInvoiceVoided();

      const lines = input.items.map((item) => {
        const line = repo.getSaleItem(db, item.sales_item_id);
        if (!line || line.invoice_id !== invoice.id)
          throw Errors.returnItemInvalid();
        if (line.phone_id !== null && item.qty !== 1)
          throw Errors.returnQtyExceeded();
        const already = repo.returnedQtyForSaleItem(db, line.id);
        if (already + item.qty > line.qty) throw Errors.returnQtyExceeded();
        if (
          line.phone_id !== null &&
          repo.findPhoneStatus(db, line.phone_id) !== "sold"
        )
          throw Errors.returnPhoneNotReturnable();
        return {
          line,
          already,
          qty: item.qty,
          restock: item.restock,
          lineTotal: item.qty * line.unit_price,
        };
      });

      const totals = computeInvoiceTotals(
        lines.map((l) => l.lineTotal),
        0,
        { enabled: invoice.tax_rate_bp > 0, rateBp: invoice.tax_rate_bp },
      );
      if (!Number.isSafeInteger(totals.total) || totals.total <= 0)
        throw Errors.returnTotalInvalid();
      const accountId = repo.findShopAccountId(db);
      if (accountId === undefined) throw Errors.shopAccountMissing();

      // A return first clears what the customer still owes. Only the excess is refunded in cash.
      const debtReduction = Math.max(
        0,
        Math.min(totals.total, allocationsRepo.invoiceRemaining(db, "sales_invoice", invoice.id)),
      );
      const cashRefund = totals.total - debtReduction;
      if (cashRefund === 0 && input.payments?.length)
        throw new AppError(
          400,
          "SALE_RETURN_NO_CASH_REFUND",
          "قيمة المرتجع تُخصم من الدين بالكامل، لا يوجد مبلغ نقدي مستحق",
        );

      const number = repo.nextReturnNumber(db, "sale_return");
      const returnId = repo.insertSaleReturn(db, {
        number,
        request_id: input.request_id ?? null,
        sales_invoice_id: invoice.id,
        customer_id: invoice.customer_id,
        return_date: input.return_date,
        subtotal: totals.subtotal,
        tax: totals.tax,
        total_refund: totals.total,
        debt_reduction: debtReduction,
        reason: cleanReason(input.reason),
      });

      for (const { line, already, qty, restock, lineTotal } of lines) {
        repo.insertSaleReturnItem(db, {
          return_id: returnId,
          sales_item_id: line.id,
          product_id: line.product_id,
          phone_id: line.phone_id,
          qty,
          unit_refund: line.unit_price,
          unit_cost: line.unit_cost,
          line_total: lineTotal,
          restock: restock ? 1 : 0,
        });
        if (line.phone_id !== null) {
          const target = restock ? "in_stock" : "damaged";
          if (!repo.transitionPhone(db, line.phone_id, "sold", target))
            throw Errors.returnPhoneNotReturnable();
        } else if (line.product_id !== null && restock) {
          // Give the pieces back to the FIFO lots they were taken from.
          restoreSaleLots(db, line.id, already, qty);
          repo.insertStockMovement(db, {
            product_id: line.product_id,
            qty_change: qty,
            reason: "sale_return",
            ref_type: "sales_return",
            ref_id: returnId,
            unit_cost: line.unit_cost,
          });
          repo.adjustProductQty(db, line.product_id, qty);
        }
      }

      if (cashRefund > 0)
        postCash(db, {
          direction: "out",
          kind: "sale_return",
          unit: "shop",
          defaultAccount: "shop",
          refType: "sales_return",
          refId: returnId,
          description: `مرتجع بيع رقم ${number} (فاتورة ${invoice.number})`,
          total: cashRefund,
          payments: input.payments,
        });
      audit(db, {
        action: "sale_return.create",
        entity: "sales_return",
        entityId: returnId,
        after: {
          number,
          sales_invoice_id: invoice.id,
          total_refund: totals.total,
          debt_reduction: debtReduction,
          cash_refund: cashRefund,
          item_count: lines.length,
        },
      });
      return saleReturnDetail(db, returnId);
    })();
  } catch (error) {
    constraintError(error);
  }
}

// ───────── Purchase returns ─────────
function purchaseReturnDetail(db: Db, id: number): Record<string, unknown> {
  const header = repo.getPurchaseReturn(db, id);
  if (!header) throw Errors.returnNotFound();
  return { ...header, items: repo.getPurchaseReturnItems(db, id) };
}

export function getPurchaseReturns(db: Db, input: ListQuery) {
  return repo.listPurchaseReturns(db, {
    search: input.search,
    dateFrom: input.date_from,
    dateTo: input.date_to,
    page: input.page,
    pageSize: input.page_size,
  });
}

export function getPurchaseReturnById(db: Db, id: number) {
  return purchaseReturnDetail(db, id);
}

export function getReturnablePurchaseItems(db: Db, invoiceId: number) {
  const invoice = repo.getPurchaseInvoice(db, invoiceId);
  if (!invoice) throw Errors.purchaseNotFound();
  const items = repo.listReturnablePurchaseItems(db, invoiceId).map((row) => {
    const remaining = Number(row.qty) - Number(row.returned_qty);
    const returnable =
      row.phone_id !== null
        ? row.phone_status === "in_stock"
          ? remaining
          : 0
        : Math.min(remaining, Number(row.lot_remaining ?? 0));
    return { ...row, returnable_qty: Math.max(0, returnable) };
  });
  return { invoice, items };
}

export function createPurchaseReturn(
  db: Db,
  input: PurchaseReturnInput,
  ctx?: { isOwner?: boolean },
): Record<string, unknown> {
  const keys = input.items.map((item) => item.purchase_item_id);
  if (new Set(keys).size !== keys.length) throw Errors.duplicateReturnItem();

  try {
    return db.transaction(() => {
      if (input.request_id) {
        const existing = repo.findPurchaseReturnByRequestId(db, input.request_id);
        if (existing) return purchaseReturnDetail(db, existing.id);
      }
      const invoice = repo.getPurchaseInvoice(db, input.purchase_invoice_id);
      if (!invoice) throw Errors.purchaseNotFound();
      if (invoice.status !== "posted") throw Errors.returnInvoiceVoided();

      const lines = input.items.map((item) => {
        const line = repo.getPurchaseItem(db, item.purchase_item_id);
        if (!line || line.invoice_id !== invoice.id)
          throw Errors.returnItemInvalid();
        if (line.phone_id !== null && item.qty !== 1)
          throw Errors.returnQtyExceeded();
        const already = repo.returnedQtyForPurchaseItem(db, line.id);
        if (already + item.qty > line.qty) throw Errors.returnQtyExceeded();
        if (line.phone_id !== null) {
          if (repo.findPhoneStatus(db, line.phone_id) !== "in_stock")
            throw Errors.returnPhoneNotInStock();
        } else {
          const lot = repo.findLotForPurchaseItem(db, line.id);
          if (!lot || lot.qty_remaining < item.qty) throw Errors.returnLotShort();
        }
        return {
          line,
          qty: item.qty,
          lineTotal: item.qty * line.unit_cost,
        };
      });

      const totals = computeInvoiceTotals(
        lines.map((l) => l.lineTotal),
        0,
        { enabled: invoice.tax_rate_bp > 0, rateBp: invoice.tax_rate_bp },
      );
      if (!Number.isSafeInteger(totals.total) || totals.total <= 0)
        throw Errors.returnTotalInvalid();
      const number = repo.nextReturnNumber(db, "purchase_return");
      const returnId = repo.insertPurchaseReturn(db, {
        number,
        request_id: input.request_id ?? null,
        purchase_invoice_id: invoice.id,
        supplier_id: invoice.supplier_id,
        return_date: input.return_date,
        subtotal: totals.subtotal,
        tax: totals.tax,
        total_refund: totals.total,
        reason: cleanReason(input.reason),
      });

      for (const { line, qty, lineTotal } of lines) {
        repo.insertPurchaseReturnItem(db, {
          return_id: returnId,
          purchase_item_id: line.id,
          product_id: line.product_id,
          phone_id: line.phone_id,
          qty,
          unit_cost: line.unit_cost,
          line_total: lineTotal,
        });
        if (line.phone_id !== null) {
          if (
            !repo.transitionPhone(
              db,
              line.phone_id,
              "in_stock",
              "returned_to_supplier",
            )
          )
            throw Errors.returnPhoneNotInStock();
        } else if (line.product_id !== null) {
          const lot = repo.findLotForPurchaseItem(db, line.id);
          if (!lot || !repo.takeFromLot(db, lot.id, qty))
            throw Errors.returnLotShort();
          repo.insertStockMovement(db, {
            product_id: line.product_id,
            qty_change: -qty,
            reason: "purchase_return",
            ref_type: "purchase_return",
            ref_id: returnId,
            unit_cost: line.unit_cost,
          });
          repo.adjustProductQty(db, line.product_id, -qty);
        }
      }

      // Part B: the return first reduces the invoice's remaining debt (debt_reduction);
      // only the rest is paid/received in cash. If the cash refund is 0, post no cash row.
      const allocations = allocationsRepo.allocationsOf(db, "purchase_invoice", invoice.id);
      const alreadyReduced = (
        db
          .prepare(
            "SELECT COALESCE(SUM(debt_reduction), 0) AS n FROM purchase_returns WHERE purchase_invoice_id = ?",
          )
          .get(invoice.id) as { n: number }
      ).n;
      const invoiceRemaining =
        invoice.total - allocations.reduce((sum, a) => sum + a.amount, 0) - alreadyReduced;
      const debtReduction = Math.max(0, Math.min(totals.total, invoiceRemaining));
      const cashRefund = totals.total - debtReduction;
      if (cashRefund > 0) {
        postCash(db, {
          direction: "in",
          kind: "purchase_return",
          unit: "shop",
          defaultAccount: "shop",
          refType: "purchase_return",
          refId: returnId,
          description: `مرتجع شراء رقم ${number} (فاتورة ${invoice.number})`,
          total: cashRefund,
          allowMainSafe: ctx?.isOwner === true,
        });
      }
      db.prepare("UPDATE purchase_returns SET debt_reduction = ? WHERE id = ?").run(
        debtReduction,
        returnId,
      );
      audit(db, {
        action: "purchase_return.create",
        entity: "purchase_return",
        entityId: returnId,
        after: {
          number,
          purchase_invoice_id: invoice.id,
          total_refund: totals.total,
          item_count: lines.length,
        },
      });
      return purchaseReturnDetail(db, returnId);
    })();
  } catch (error) {
    constraintError(error);
  }
}
