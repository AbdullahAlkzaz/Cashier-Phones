import { computeInvoiceTotals } from "@cashier/shared";
import type { Db } from "../db/index.js";
import { AppError, Errors } from "../errors.js";
import * as inventoryRepo from "../repositories/inventoryRepository.js";
import * as repo from "../repositories/purchasesRepository.js";
import * as suppliersRepo from "../repositories/suppliersRepository.js";
import * as allocationsRepo from "../repositories/paymentAllocationsRepository.js";
import { audit } from "./auditService.js";
import { insertStockLot, lastInsertRowid } from "./fifoService.js";
import { getSetting } from "./settingsService.js";
import { postCash, type PaymentSplit } from "./paymentsService.js";
import { cairoDay } from "./supplierPaymentScheduleService.js";

type ProductItem = {
  kind: "product";
  product_id: number;
  qty: number;
  unit_cost: number;
};
type NewProductItem = {
  kind: "new_product";
  qty: number;
  unit_cost: number;
  product: {
    name: string;
    sku?: string;
    barcode?: string;
    type: "accessory" | "spare_part";
    category_id?: number | null;
    sale_price: number;
    min_qty: number;
  };
};
type PhoneItem = {
  kind: "phone";
  unit_cost: number;
  phone: Record<string, unknown>;
};
type PurchaseInput = {
  request_id?: string;
  kind: "products" | "phones";
  supplier_id?: number | null;
  new_supplier?: {
    name: string;
    phone?: string;
    address?: string;
    business?: string;
    notes?: string;
  };
  seller?: { name: string; phone: string; national_id: string };
  invoice_date: string;
  notes?: string;
  items: Array<ProductItem | NewProductItem | PhoneItem>;
  payments?: PaymentSplit[] | undefined;
  // Part B: how much of the purchase is paid in cash now (0..total); the rest becomes supplier debt.
  paid_now?: number | undefined;
};

function nullable(value: unknown): string | null {
  return typeof value === "string" && value.trim() ? value.trim() : null;
}
export function normalizePhone(value: string): string {
  return value.replace(/[^\d+]/g, "");
}
function constraintError(error: unknown): never {
  const message = error instanceof Error ? error.message : "";
  if (message.includes("phones.imei"))
    throw new AppError(409, "DUPLICATE_IMEI", "رقم IMEI مسجل من قبل");
  if (message.includes("products.sku") || message.includes("products.barcode"))
    throw Errors.duplicateProductCode();
  if (message.includes("purchase_invoices.request_id"))
    throw new AppError(
      409,
      "DUPLICATE_PURCHASE_REQUEST",
      "تم تسجيل طلب الشراء من قبل",
    );
  throw error;
}

// Runs inside the purchase transaction: no nested transaction, and any later
// failure of the invoice rolls this product back with it.
function createProductForPurchase(
  db: Db,
  p: NewProductItem["product"],
): number {
  if (p.category_id !== undefined && p.category_id !== null) {
    if (!inventoryRepo.findCategory(db, p.category_id))
      throw Errors.categoryNotFound();
  }
  const sku = nullable(p.sku);
  const id = inventoryRepo.insertProduct(db, {
    name: p.name,
    sku,
    barcode: nullable(p.barcode),
    type: p.type,
    category_id: p.category_id ?? null,
    cost_price: 0,
    sale_price: p.sale_price,
    min_qty: p.min_qty,
  });
  if (!sku)
    inventoryRepo.setProductSku(db, id, `PRD-${String(id).padStart(6, "0")}`);
  audit(db, {
    action: "product.create",
    entity: "product",
    entityId: id,
    after: { name: p.name, source: "purchase" },
  });
  if (p.sale_price > 0)
    audit(db, {
      action: "product.price_set",
      entity: "product",
      entityId: id,
      after: { cost_price: 0, sale_price: p.sale_price },
    });
  return id;
}

function detail(db: Db, id: number): Record<string, unknown> {
  const invoice = repo.getPurchase(db, id);
  if (!invoice) throw Errors.purchaseNotFound();
  return { ...invoice, items: repo.getPurchaseItems(db, id) };
}

/**
 * Read-only money view shared by the purchases and individual-purchases lists.
 * A cash refund lowers `returned` but not `remaining` — only debt reduction does.
 */
export function withPurchaseMoney<T extends Record<string, unknown>>(row: T) {
  const total = Number(row.total ?? 0);
  const paid = Number(row.paid ?? 0);
  const returned = Number(row.returned ?? 0);
  const returnedDebt = Number(row.returned_debt ?? 0);
  const remaining = Math.max(0, total - paid - returnedDebt);
  return {
    ...row,
    paid,
    returned,
    remaining,
    payment_status: remaining <= 0 ? "paid" : paid > 0 ? "partial" : "unpaid",
  };
}

export function getPurchases(
  db: Db,
  input: {
    search: string;
    date_from?: string;
    date_to?: string;
    supplier_id?: number;
    kind?: "products" | "phones";
    payment_status?: "paid" | "partial" | "unpaid";
    page: number;
    page_size: number;
  },
) {
  const result = repo.listPurchases(db, {
    search: input.search,
    dateFrom: input.date_from,
    dateTo: input.date_to,
    supplierId: input.supplier_id,
    kind: input.kind,
    paymentStatus: input.payment_status,
    page: input.page,
    pageSize: input.page_size,
  });
  return { ...result, items: result.items.map(withPurchaseMoney) };
}

/** Cards above the purchases tabs: current Cairo month, payable and overdue plans. */
export function getPurchaseOverview(db: Db, now: number = Date.now()) {
  const today = cairoDay(now);
  const [year, month] = today.split("-").map(Number);
  const from = `${year}-${String(month).padStart(2, "0")}-01`;
  const lastDay = new Date(Date.UTC(year!, month!, 0)).getUTCDate();
  const to = `${year}-${String(month).padStart(2, "0")}-${String(lastDay).padStart(2, "0")}`;
  return repo.purchaseOverview(db, from, to, today);
}

export function getPurchaseById(db: Db, id: number) {
  return detail(db, id);
}

function createPurchaseCore(
  db: Db,
  input: PurchaseInput,
  ctx?: { isOwner?: boolean },
): Record<string, unknown> {
  if (
    input.items.some((item) =>
      input.kind === "products"
        ? item.kind !== "product" && item.kind !== "new_product"
        : item.kind !== "phone",
    )
  )
    throw Errors.purchaseItemsKindMismatch();
  if (
    input.kind === "phones" &&
    input.items.some(
      (item) =>
        item.kind === "phone" &&
        item.phone.condition !== "new" &&
        item.phone.condition !== "used",
    )
  )
    throw Errors.purchaseItemsKindMismatch();

  if (input.seller) {
    if (input.kind !== "phones")
      throw new AppError(
        400,
        "SELLER_PHONES_ONLY",
        "الشراء من فرد متاح لفواتير الهواتف فقط",
      );
    if (input.supplier_id != null || input.new_supplier)
      throw new AppError(
        400,
        "SELLER_OR_SUPPLIER",
        "اختر مورد أو فرد، وليس الاثنين معًا",
      );
    if (normalizePhone(input.seller.phone).replace(/\D/g, "").length < 7)
      throw new AppError(
        400,
        "SELLER_PHONE_INVALID",
        "رقم تليفون البائع غير صحيح",
      );
  }

  return (() => {
      if (input.request_id) {
        const existing = repo.findPurchaseByRequestId(db, input.request_id);
        if (existing) return detail(db, existing.id);
      }

      const items: Array<ProductItem | PhoneItem> = input.items.map(
        (item): ProductItem | PhoneItem => {
          if (item.kind !== "new_product") return item;
          return {
            kind: "product",
            product_id: createProductForPurchase(db, item.product),
            qty: item.qty,
            unit_cost: item.unit_cost,
          };
        },
      );
      const productItems = items.filter(
        (item): item is ProductItem => item.kind === "product",
      );
      for (const item of productItems) {
        const product = repo.findProductForPurchase(db, item.product_id);
        if (!product || product.is_active !== 1)
          throw Errors.productNotPurchasable();
      }
      const lineTotals = items.map((item) =>
        item.kind === "product" ? item.qty * item.unit_cost : item.unit_cost,
      );
      if (
        lineTotals.some((value) => !Number.isSafeInteger(value) || value <= 0)
      )
        throw Errors.purchaseTotalInvalid();
      const enabled = getSetting(db, "tax_enabled") === "1";
      const rateBp = Number(getSetting(db, "tax_rate_bp") ?? "0");
      if (!Number.isSafeInteger(rateBp) || rateBp < 0)
        throw Errors.purchaseTotalInvalid();
      const totals = computeInvoiceTotals(lineTotals, 0, { enabled, rateBp });
      if (!Number.isSafeInteger(totals.total) || totals.total <= 0)
        throw Errors.purchaseTotalInvalid();

      let supplierId = input.supplier_id ?? null;
      if (supplierId !== null) {
        const found = suppliersRepo.findSupplier(db, supplierId);
        if (!found) throw Errors.supplierNotFound();
        if (found.is_active !== 1) throw Errors.supplierInactive();
      }
      if (input.new_supplier) {
        if (suppliersRepo.findSupplierByName(db, input.new_supplier.name))
          throw Errors.duplicateSupplier();
        const created = suppliersRepo.insertSupplier(db, {
          name: input.new_supplier.name,
          phone: nullable(input.new_supplier.phone),
          address: nullable(input.new_supplier.address),
          business: nullable(input.new_supplier.business),
          notes: nullable(input.new_supplier.notes),
        });
        audit(db, {
          action: "supplier.create",
          entity: "supplier",
          entityId: created,
          after: { name: input.new_supplier.name, source: "purchase" },
        });
        supplierId = created;
      }
      if (supplierId === null && !input.seller)
        throw Errors.supplierRequired();

      const number = repo.nextPurchaseNumber(db);
      const invoiceId = repo.insertInvoice(db, {
        number,
        request_id: input.request_id ?? null,
        kind: input.kind,
        supplier_id: supplierId,
        invoice_date: input.invoice_date,
        subtotal: totals.subtotal,
        tax_rate_bp: totals.taxRateBp,
        tax: totals.tax,
        total: totals.total,
        notes: nullable(input.notes),
      });
      if (input.seller)
        repo.setInvoiceSeller(db, invoiceId, {
          name: input.seller.name.trim(),
          phone: normalizePhone(input.seller.phone),
          national_id: input.seller.national_id.trim(),
        });

      for (const [index, item] of items.entries()) {
        const lineTotal = lineTotals[index]!;
        if (item.kind === "product") {
          const product = repo.findProductForPurchase(db, item.product_id)!;
          const oldCost = product.cost_price;
          repo.insertProductItem(db, {
            invoice_id: invoiceId,
            product_id: item.product_id,
            qty: item.qty,
            unit_cost: item.unit_cost,
            line_total: lineTotal,
          });
          const purchaseItemId = lastInsertRowid(db);
          repo.insertStockMovement(db, {
            product_id: item.product_id,
            qty_change: item.qty,
            unit_cost: item.unit_cost,
            invoice_id: invoiceId,
          });
          repo.incrementProductQty(db, item.product_id, item.qty);
          // FIFO: every purchase line is its own cost lot. products.cost_price only
          // shows the latest purchase price; profit comes from the lots a sale consumed.
          insertStockLot(db, {
            product_id: item.product_id,
            purchase_item_id: purchaseItemId,
            received_at: input.invoice_date,
            qty: item.qty,
            unit_cost: item.unit_cost,
          });
          const newCost = item.unit_cost;
          repo.updateProductCostPrice(db, item.product_id, newCost);
          if (newCost !== oldCost)
            audit(db, {
              action: "purchase.cost_updated",
              entity: "purchase_invoice",
              entityId: invoiceId,
              before: { cost_price: oldCost },
              after: { cost_price: newCost },
            });
        } else {
          const phone = item.phone;
          if (Number(phone.min_sale_price ?? 0) > Number(phone.sale_price ?? 0))
      throw new AppError(400, "MIN_PRICE_ABOVE_SALE", "الحد الأدنى للبيع يجب ألا يزيد عن سعر البيع", undefined, `items.${index}.phone.minSalePrice`);
          let phoneId: number;
          try {
            phoneId = inventoryRepo.insertPhone(db, {
            brand: phone.brand,
            model: phone.model,
            storage: nullable(phone.storage),
            color: nullable(phone.color),
            serial: nullable(phone.serial),
            imei: phone.imei,
            imei2: nullable(phone.imei2),
            condition: phone.condition,
            condition_notes: nullable(phone.condition_notes),
            cost_price: item.unit_cost,
            sale_price: phone.sale_price ?? 0,
            min_sale_price: phone.min_sale_price ?? 0,
            });
          } catch (error) {
            if (error instanceof AppError && error.code === "DUPLICATE_IMEI")
              throw new AppError(409, "DUPLICATE_IMEI", "رقم IMEI مسجل من قبل", undefined, `items.${index}.phone.imei`);
            throw error;
          }
          const purchaseItemId = repo.insertPhoneItem(db, {
            invoice_id: invoiceId,
            phone_id: phoneId,
            unit_cost: item.unit_cost,
            line_total: lineTotal,
          });
          repo.updatePhonePurchaseItem(db, phoneId, purchaseItemId);
        }
      }

      // Part B: paid_now = cash posted now (0..total); the rest becomes supplier debt.
      let paidNow = totals.total;
      if (input.paid_now !== undefined) {
        if (
          !Number.isSafeInteger(input.paid_now) ||
          input.paid_now < 0 ||
          input.paid_now > totals.total
        )
          throw Errors.paidNowInvalid();
        if (supplierId === null && input.paid_now !== totals.total)
          throw Errors.paidNowIndividual();
        paidNow = input.paid_now;
      }

      const posted =
        paidNow > 0
          ? postCash(db, {
              direction: "out",
              kind: "purchase",
              unit: "shop",
              defaultAccount: "shop",
              refType: "purchase_invoice",
              refId: invoiceId,
              description: `شراء فاتورة رقم ${number}`,
              total: paidNow,
              allowMainSafe: ctx?.isOwner === true,
              payments: input.payments,
            })
          : null;
      for (const p of posted?.payments ?? [])
        allocationsRepo.insertAllocation(db, {
          partyType: "supplier",
          docType: "purchase_invoice",
          docId: invoiceId,
          transactionId: p.id,
          amount: p.amount,
        });
      audit(db, {
        action: "purchase.create",
        entity: "purchase_invoice",
        entityId: invoiceId,
        after: {
          number,
          kind: input.kind,
          total: totals.total,
          paid_now: paidNow,
          item_count: items.length,
          individual: Boolean(input.seller),
          payments: (posted?.payments ?? []).map((p) => ({
            account: p.account,
            amount: p.amount,
          })),
        },
      });
      const invoice = detail(db, invoiceId);
      return posted?.warning ? { ...invoice, warning: posted.warning } : invoice;
    })();
}

export function createPurchase(
  db: Db,
  input: PurchaseInput,
  ctx?: { isOwner?: boolean },
): Record<string, unknown> {
  try {
    return db.transaction(() => createPurchaseCore(db, input, ctx))();
  } catch (error) {
    constraintError(error);
  }
}

/** Runs the purchase creation inside the caller's transaction (used by PO convert). */
export function createPurchaseInTx(
  db: Db,
  input: PurchaseInput,
  ctx?: { isOwner?: boolean },
): Record<string, unknown> {
  try {
    return createPurchaseCore(db, input, ctx);
  } catch (error) {
    constraintError(error);
  }
}

export function voidPurchase(db: Db, id: number): Record<string, unknown> {
  return db.transaction(() => {
    const invoice = repo.getPurchase(db, id);
    if (!invoice) throw Errors.purchaseNotFound();
    const invId = Number(invoice.id);
    if (invoice.status !== "posted") throw Errors.purchaseVoided();
    // A purchase return keeps counting after a void (reports and supplier debt), so a
    // returned invoice must stay posted. Same rule as voidSale.
    if (repo.purchaseReturnCount(db, invId) > 0)
      throw new AppError(
        409,
        "PURCHASE_HAS_RETURNS",
        "الفاتورة لها مرتجع — لا يمكن إلغاؤها",
      );
    // Blocked while allocations exist beyond the first payment (e.g., supplier payments).
    if (allocationsRepo.hasLaterAllocations(db, "purchase_invoice", invId))
      throw Errors.purchasePaymentsExist();
    // Reverse the original cash rows.
    for (const tx of repo.originalPurchaseTxs(db, invId))
      repo.insertPurchaseReversal(db, {
        accountId: tx.account_id,
        direction: tx.direction === "in" ? "out" : "in",
        amount: tx.amount,
        invoiceId: id,
        reversesId: tx.id,
        description: `عكس شراء فاتورة رقم ${invoice.number}`,
      });
    // Allocations stay: voiding must not rewrite history. The debt computations
    // (supplierRemaining / openInvoicesBySupplier / supplierStatement / supplierDebts
    // and invoiceRemaining) already exclude void invoices, so they stop counting here.
    repo.markPurchaseVoid(db, id);
    audit(db, {
      action: "purchase.void",
      entity: "purchase_invoice",
      entityId: id,
      before: { status: invoice.status },
      after: { status: "void" },
    });
    return repo.getPurchase(db, id)!;
  })();
}

export function updatePurchase(
  db: Db,
  id: number,
  input: { supplier_id?: number; notes?: string; reason: string },
): Record<string, unknown> {
  return db.transaction(() => {
    const current = repo.getPurchase(db, id);
    if (!current) throw Errors.purchaseNotFound();
    if (current.status === "void") throw Errors.purchaseVoided();
    const isIndividual = Number(current.is_individual) === 1;
    if (isIndividual && input.supplier_id !== undefined)
      throw new AppError(
        409,
        "INDIVIDUAL_PURCHASE",
        "فاتورة شراء من فرد: لا يمكن ربطها بمورد",
      );
    const supplierId = isIndividual
      ? null
      : (input.supplier_id ?? (current.supplier_id as number | null));
    if (!isIndividual) {
      if (supplierId === null) throw Errors.supplierRequired();
      const supplier = suppliersRepo.findSupplier(db, supplierId);
      if (!supplier) throw Errors.supplierNotFound();
      if (supplier.is_active !== 1 && supplierId !== current.supplier_id)
        throw Errors.supplierInactive();
    }
    const notes =
      input.notes === undefined
        ? ((current.notes as string | null) ?? null)
        : nullable(input.notes);
    const before = {
      supplier_id: current.supplier_id ?? null,
      notes: (current.notes as string | null) ?? null,
    };
    const after = { supplier_id: supplierId, notes };
    if (JSON.stringify(before) === JSON.stringify(after))
      throw Errors.purchaseNoChange();
    repo.updatePurchaseHeader(db, id, after);
    audit(db, {
      action: "purchase.update",
      entity: "purchase_invoice",
      entityId: id,
      before,
      after: { ...after, reason: input.reason },
    });
    return detail(db, id);
  })();
}
