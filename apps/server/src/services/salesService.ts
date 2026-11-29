import { computeInvoiceTotals } from "@cashier/shared";
import type { Db } from "../db/index.js";
import { AppError, Errors } from "../errors.js";
import * as repo from "../repositories/salesRepository.js";
import * as dashboardRepo from "../repositories/salesDashboardRepository.js";
import * as allocationsRepo from "../repositories/paymentAllocationsRepository.js";
import { audit } from "./auditService.js";
import { consumeFifo, lastInsertRowid, recordSaleLots } from "./fifoService.js";
import { postCash, type PaymentSplit } from "./paymentsService.js";
import { getSetting } from "./settingsService.js";

type ProductItem = {
  kind: "product";
  product_id: number;
  qty: number;
  unit_price: number;
};
type PhoneItem = { kind: "phone"; phone_id: number; unit_price: number };
type SaleInput = {
  request_id?: string;
  kind: "products" | "phones";
  invoice_date: string;
  items: Array<ProductItem | PhoneItem>;
  payments?: PaymentSplit[] | undefined;
};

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

export function createSale(db: Db, input: SaleInput): Record<string, unknown> {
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

  try {
    return db.transaction(() => {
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

      const number = repo.nextSaleNumber(db);
      const invoiceId = repo.insertInvoice(db, {
        number,
        request_id: input.request_id ?? null,
        kind: input.kind,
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
      const posted = postCash(db, {
        direction: "in",
        kind: "sale",
        unit: "shop",
        defaultAccount: "shop",
        refType: "sales_invoice",
        refId: invoiceId,
        description: `بيع فاتورة رقم ${number}`,
        total: totals.total,
        payments: input.payments,
      });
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
          total: totals.total,
          item_count: input.items.length,
          payments: posted.payments.map((p) => ({ account: p.account, amount: p.amount })),
        },
      });
      return detail(db, invoiceId);
    })();
  } catch (error) {
    constraintError(error);
  }
}
