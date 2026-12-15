import type { Db } from "../db/index.js";
import { LOCK_TEXT_MAX, lockPatternError, type LockType } from "@cashier/shared";
import { AppError, Errors } from "../errors.js";
import * as repo from "../repositories/repairsRepository.js";
import * as sales from "../repositories/salesRepository.js";
import { audit } from "./auditService.js";
import { consumeFifo } from "./fifoService.js";
import { postCash, type PaymentSplit } from "./paymentsService.js";
import {
  ALLOW_ALL_REPAIR_VIEWER,
  canRepairAction,
  repairActions,
  type RepairViewer,
} from "./repairsAccess.js";

const E = {
  notFound: () => new AppError(404, "REPAIR_NOT_FOUND", "تذكرة الصيانة غير موجودة"),
  relatedNotFound: () =>
    new AppError(404, "REPAIR_RELATED_NOT_FOUND", "التذكرة المرتبطة غير موجودة"),
  closed: () =>
    new AppError(409, "REPAIR_CLOSED", "التذكرة مغلقة (مسلّمة أو ملغاة) ولا يمكن تعديلها"),
  badTransition: () =>
    new AppError(409, "REPAIR_BAD_TRANSITION", "لا يمكن نقل التذكرة لهذه الحالة"),
  partsLocked: () =>
    new AppError(409, "REPAIR_PARTS_LOCKED", "لا يمكن تعديل القطع بعد أن أصبحت التذكرة جاهزة"),
  partNotFound: () =>
    new AppError(404, "REPAIR_PART_NOT_FOUND", "القطعة غير موجودة في هذه التذكرة"),
  productNotAvailable: () =>
    new AppError(409, "REPAIR_PRODUCT_NOT_AVAILABLE", "المنتج غير موجود أو غير نشط"),
  notReady: () =>
    new AppError(409, "REPAIR_NOT_READY", "التذكرة لازم تكون جاهزة قبل التسليم"),
  depositExceedsPrice: () =>
    new AppError(
      409,
      "REPAIR_DEPOSIT_EXCEEDS_PRICE",
      "العربون أكبر من السعر المتفق عليه. اطلب تعديل السعر بموافقة العميل أولًا",
    ),
  finalRequired: () =>
    new AppError(400, "REPAIR_FINAL_PRICE_REQUIRED", "حدد السعر النهائي قبل التسليم"),
  depositExceeds: () =>
    new AppError(
      409,
      "REPAIR_DEPOSIT_EXCEEDS_FINAL",
      "العربون أكبر من السعر النهائي. عدّل السعر أو ألغِ التذكرة مع إرجاع",
    ),
  refundTooHigh: () =>
    new AppError(409, "REPAIR_REFUND_TOO_HIGH", "مبلغ الإرجاع أكبر من العربون المدفوع"),
  duplicateRequest: () =>
    new AppError(409, "DUPLICATE_REPAIR_REQUEST", "رقم الطلب مستخدم في تذكرة أخرى"),
  accountMissing: () =>
    new AppError(500, "REPAIR_ACCOUNT_MISSING", "خزنة الصيانة أو المحل غير مهيأة"),
  pricePending: () =>
    new AppError(409, "REPAIR_PRICE_PENDING", "في طلب تعديل سعر بانتظار موافقة العميل"),
  priceNeedsApproval: () =>
    new AppError(409, "REPAIR_PRICE_NEEDS_APPROVAL", "زيادة السعر لازم بموافقة العميل. استخدم «تعديل السعر بموافقة العميل»"),
  priceBelowPaid: () =>
    new AppError(409, "REPAIR_PRICE_BELOW_PAID", "السعر أقل من المبلغ المدفوع"),
  priceUnchanged: () =>
    new AppError(400, "REPAIR_PRICE_UNCHANGED", "السعر الجديد مطابق للسعر الحالي"),
  priceRequestNotFound: () =>
    new AppError(404, "REPAIR_PRICE_REQUEST_NOT_FOUND", "طلب تعديل السعر غير موجود"),
  priceRequestDecided: () =>
    new AppError(409, "REPAIR_PRICE_REQUEST_DECIDED", "تم الرد على هذا الطلب من قبل"),
  partNonReturnable: () =>
    new AppError(409, "REPAIR_PART_NON_RETURNABLE", "هذه القطعة غير قابلة للإرجاع للمخزون"),
  badPartSource: () =>
    new AppError(400, "REPAIR_BAD_PART_SOURCE", "مصدر القطعة لا يطابق المنتج المختار"),
  lockCodeWithNone: () =>
    new AppError(400, "REPAIR_LOCK_CODE_WITH_NONE", "اختر نوع القفل قبل حفظ الكود، أو امسح الكود"),
  lockCodeTooLong: () =>
    new AppError(400, "REPAIR_LOCK_CODE_TOO_LONG", `كود القفل أطول من ${LOCK_TEXT_MAX} حرف`),
  lockPatternInvalid: () =>
    new AppError(400, "REPAIR_LOCK_PATTERN_INVALID", "نقش القفل لازم من 4 إلى 9 نقط بدون تكرار"),
  catalogModelNotFound: () =>
    new AppError(400, "REPAIR_CATALOG_MODEL_NOT_FOUND", "موديل الجهاز المختار من الكتالوج غير موجود"),
};

const clean = (value: string | null | undefined): string | null =>
  value?.trim() ? value.trim() : null;

/** The two lock fields as they must be stored: `none` carries no code, `pattern` is checked. */
function lockValues(
  type: LockType,
  codeInput: string | null | undefined,
): { lock_type: LockType; lock_code: string | null } {
  const code = clean(codeInput);
  if (type === "none") {
    if (code) throw E.lockCodeWithNone();
    return { lock_type: "none", lock_code: null };
  }
  if (code === null) {
    if (type === "pattern") throw E.lockPatternInvalid();
    return { lock_type: type, lock_code: null };
  }
  if (code.length > LOCK_TEXT_MAX) throw E.lockCodeTooLong();
  if (type === "pattern" && lockPatternError(code) !== undefined) throw E.lockPatternInvalid();
  return { lock_type: type, lock_code: code };
}

function detail(db: Db, id: number, viewer: RepairViewer = ALLOW_ALL_REPAIR_VIEWER): Record<string, unknown> {
  const ticket = repo.getTicketSummary(db, id);
  if (!ticket) throw E.notFound();
  const finalPrice = ticket.final_price as number | null;
  const status = ticket.status;
  const technician_id = (ticket.technician_id as number | null | undefined) ?? null;
  const priceRequests = repo.listPriceRequests(db, id);
  const hasPending = priceRequests.some((r) => (r as Record<string, unknown>).status === "pending");
  return {
    ...ticket,
    technician_id,
    technician_name: (ticket as Record<string, unknown>).technician_name ?? null,
    parts: repo.listParts(db, id, true),
    payments: repo.listPayments(db, id),
    price_requests: priceRequests,
    profit: finalPrice === null ? null : finalPrice - Number(ticket.parts_cost),
    actions: repairActions({ status, technician_id, has_pending_price_request: hasPending }, viewer),
  };
}

function needTicket(db: Db, id: number): repo.TicketRow {
  const ticket = repo.getTicket(db, id);
  if (!ticket) throw E.notFound();
  return ticket;
}
function needOpen(db: Db, id: number): repo.TicketRow {
  const ticket = needTicket(db, id);
  if (ticket.status === "delivered" || ticket.status === "cancelled") throw E.closed();
  return ticket;
}

function accounts(db: Db): { repair: number; shop: number } {
  const repair = repo.findAccountId(db, "repair");
  const shop = repo.findAccountId(db, "shop");
  if (repair === undefined || shop === undefined) throw E.accountMissing();
  return { repair, shop };
}

type ListQuery = {
  search: string;
  status: string;
  date_from?: string | undefined;
  date_to?: string | undefined;
  page: number;
  page_size: number;
};
export function getRepairs(
  db: Db,
  input: ListQuery,
  technicianScope?: { userId: number | null },
  viewer: RepairViewer = ALLOW_ALL_REPAIR_VIEWER,
) {
  const result = repo.listTickets(db, {
    search: input.search,
    status: input.status,
    dateFrom: input.date_from,
    dateTo: input.date_to,
    page: input.page,
    pageSize: input.page_size,
    technicianScope,
  });
  return {
    ...result,
    items: result.items.map((item) => {
      const row = item as Record<string, unknown>;
      return {
        ...row,
        actions: repairActions(
          {
            status: row.status as repo.RepairStatus,
            technician_id: (row.technician_id as number | null | undefined) ?? null,
            has_pending_price_request: Boolean(row.has_pending_price_request),
          },
          viewer,
        ),
      } as Record<string, unknown>;
    }),
  };
}

export function getRepairStats(
  db: Db,
  input: Pick<ListQuery, "search" | "status" | "date_from" | "date_to">,
  technicianScope?: { userId: number | null },
) {
  return repo.repairStats(db, {
    search: input.search,
    status: input.status,
    dateFrom: input.date_from,
    dateTo: input.date_to,
    technicianScope,
  });
}

export function getRepairById(db: Db, id: number, viewer: RepairViewer = ALLOW_ALL_REPAIR_VIEWER) {
  return detail(db, id, viewer);
}

type CreateInput = {
  request_id?: string | undefined;
  customer_name: string;
  customer_phone: string;
  device_model: string;
  catalog_model_id?: number | undefined;
  fault: string;
  accessories?: string | undefined;
  lock_type?: LockType | undefined;
  lock_code?: string | undefined;
  estimated_price?: number | undefined;
  related_ticket_id?: number | undefined;
  notes?: string | undefined;
};

export function createRepair(db: Db, input: CreateInput, viewer: RepairViewer = ALLOW_ALL_REPAIR_VIEWER): Record<string, unknown> {
  return db.transaction(() => {
    if (input.request_id) {
      const existing = repo.findTicketByRequestId(db, input.request_id);
      if (existing) return detail(db, existing.id, viewer);
    }
    if (input.related_ticket_id !== undefined && !repo.getTicket(db, input.related_ticket_id))
      throw E.relatedNotFound();
    if (input.catalog_model_id !== undefined && !repo.catalogModelExists(db, input.catalog_model_id)) {
      throw E.catalogModelNotFound();
    }
    // Old clients send only lock_code: a code is a PIN/password, no code means no lock.
    const lock = lockValues(
      input.lock_type ?? (clean(input.lock_code) ? "text" : "none"),
      input.lock_code,
    );
    const number = repo.nextRepairNumber(db);
    const id = repo.insertTicket(db, {
      number,
      request_id: input.request_id ?? null,
      customer_name: input.customer_name.trim(),
      customer_phone: input.customer_phone.trim(),
      device_model: input.device_model.trim(),
      catalog_model_id: input.catalog_model_id ?? null,
      fault: input.fault.trim(),
      accessories: clean(input.accessories),
      lock_code: lock.lock_code,
      lock_type: lock.lock_type,
      estimated_price: input.estimated_price ?? null,
      related_ticket_id: input.related_ticket_id ?? null,
      notes: clean(input.notes),
    });
    audit(db, {
      action: "repair.create",
      entity: "repair_ticket",
      entityId: id,
      after: { number, device_model: input.device_model.trim(), catalog_model_id: input.catalog_model_id ?? null },
    });
    return detail(db, id, viewer);
  })();
}

type UpdateInput = { [K in repo.UpdatableField]?: string | number | null | undefined };
export function updateRepair(db: Db, id: number, input: UpdateInput, viewer: RepairViewer = ALLOW_ALL_REPAIR_VIEWER): Record<string, unknown> {
  return db.transaction(() => {
    const ticket = needOpen(db, id);
    if (!canRepairAction(ticket, viewer, "edit")) {
      const byState = repairActions({ ...ticket, technician_id: ticket.technician_id }, { ...viewer, isOwner: true, can: () => true });
      if (!byState["edit"]) throw E.badTransition();
      throw Errors.permissionRequired();
    }
    if (input.catalog_model_id !== undefined && input.catalog_model_id !== null) {
      const catalogModelId = input.catalog_model_id;
      if (typeof catalogModelId !== "number" || !repo.catalogModelExists(db, catalogModelId)) {
        throw E.catalogModelNotFound();
      }
    }
    const fields: Partial<Record<repo.UpdatableField, string | number | null>> = {};
    for (const key of repo.UPDATABLE) {
      const value = input[key];
      if (value === undefined) continue;
      fields[key] = typeof value === "string" ? clean(value) : value;
    }
    if (fields.estimated_price !== undefined || fields.final_price !== undefined) {
      if (repo.findPendingPriceRequest(db, id)) throw E.pricePending();
      const pick = (key: "estimated_price" | "final_price"): number | null => {
        const value = fields[key];
        return value === undefined ? ticket[key] : typeof value === "number" ? value : null;
      };
      const before = ticket.final_price ?? ticket.estimated_price;
      const after = pick("final_price") ?? pick("estimated_price");
      const held = repo.sumPayments(db, id, "deposit") - repo.sumPayments(db, id, "refund");
      // Raising the price needs the customer's approval; lowering it does not.
      if (after !== null && before !== null && after > before) throw E.priceNeedsApproval();
      if (after !== null && after < held) throw E.priceBelowPaid();
    }
    // Lock fields move together: choosing «بدون قفل» drops the code, and a code alone means PIN/password.
    if (input.lock_type !== undefined || input.lock_code !== undefined) {
      const requested = input.lock_type as LockType | undefined;
      const type =
        requested ??
        (input.lock_code !== undefined
          ? clean(input.lock_code as string | null)
            ? "text"
            : "none"
          : ticket.lock_type);
      const rawCode =
        requested === "none"
          ? null
          : input.lock_code !== undefined
            ? (input.lock_code as string | null)
            : ticket.lock_code;
      const lock = lockValues(type, rawCode);
      fields.lock_type = lock.lock_type;
      fields.lock_code = lock.lock_code;
    }
    // lock_code is sensitive: only the names of changed fields go to the audit log.
    repo.updateTicket(db, id, fields);
    audit(db, {
      action: "repair.update",
      entity: "repair_ticket",
      entityId: id,
      after: { changed: Object.keys(fields) },
    });
    return detail(db, id, viewer);
  })();
}

export function setRepairStatus(
  db: Db,
  id: number,
  status: "in_progress" | "ready",
  technicianId?: number | null,
  viewer: RepairViewer = ALLOW_ALL_REPAIR_VIEWER,
): Record<string, unknown> {
  return db.transaction(() => {
    const ticket = needOpen(db, id);
    const action = status === "in_progress" ? "start" : "finish";
    if (!canRepairAction(ticket, viewer, action)) {
      // Distinguish "wrong state" from "not yours/no permission" via the same action source.
      const byState = repairActions({ ...ticket, technician_id: ticket.technician_id }, { ...viewer, isOwner: true, can: () => true });
      // If even an owner with all perms couldn't do it now, it's a bad transition/state.
      if (!byState[action]) throw E.badTransition();
      throw Errors.permissionRequired();
    }
    const allowed =
      (ticket.status === "received" && status === "in_progress") ||
      (ticket.status === "in_progress" && status === "ready");
    if (!allowed) throw E.badTransition();
    if (status === "ready" && repo.findPendingPriceRequest(db, id)) throw E.pricePending();
    if (status === "in_progress") repo.markInProgress(db, id, technicianId);
    else repo.markReady(db, id);
    audit(db, {
      action: "repair.status",
      entity: "repair_ticket",
      entityId: id,
      before: { status: ticket.status },
      after: { status },
    });
    return detail(db, id, viewer);
  })();
}

// ───────── parts ─────────
type PartSource = "stock" | "customer" | "external";
type PartInput = {
  source?: PartSource | undefined;
  product_id?: number | undefined;
  description?: string | undefined;
  qty: number;
  unit_cost?: number | undefined;
  unit_price?: number | undefined;
  non_returnable?: boolean | undefined;
};

export function addRepairPart(db: Db, id: number, input: PartInput, viewer: RepairViewer = ALLOW_ALL_REPAIR_VIEWER): Record<string, unknown> {
  return db.transaction(() => {
    const ticket = needOpen(db, id);
    if (!canRepairAction(ticket, viewer, "add_part")) {
      const byState = repairActions({ ...ticket, technician_id: ticket.technician_id }, { ...viewer, isOwner: true, can: () => true });
      if (!byState["add_part"]) {
        if (ticket.status === "ready") throw E.partsLocked();
        throw E.badTransition();
      }
      throw Errors.permissionRequired();
    }
    if (ticket.status === "ready") throw E.partsLocked();
    const productId = input.product_id;
    const source = input.source ?? (productId !== undefined ? "stock" : "external");
    if (source === "stock" && productId === undefined) throw E.badPartSource();
    if (source !== "stock" && productId !== undefined) throw E.badPartSource();
    let partId: number;
    if (source === "stock" && productId !== undefined) {
      const product = sales.findProductForSale(db, productId);
      if (!product || product.is_active !== 1) throw E.productNotAvailable();
      const available = sales.currentProductQty(db, productId);
      if (!Number.isSafeInteger(available) || available < input.qty)
        throw Errors.insufficientStock();
      // FIFO must run before the stock movement is inserted.
      const fifo = consumeFifo(db, productId, input.qty, product.cost_price);
      partId = repo.insertPart(db, {
        ticket_id: id,
        product_id: productId,
        source: "stock",
        description: clean(input.description),
        qty: input.qty,
        unit_cost: fifo.unitCost,
        cost_total: fifo.totalCost,
        unit_price: product.sale_price,
        non_returnable: Boolean(input.non_returnable),
      });
      repo.insertPartLots(db, partId, fifo.parts);
      repo.insertStockMovement(db, {
        product_id: productId,
        qty_change: -input.qty,
        ref_type: "repair_part",
        ref_id: partId,
        unit_cost: fifo.unitCost,
      });
      repo.adjustProductQty(db, productId, -input.qty);
      // A stock part's cost is shop business: no transaction rows move money here (0014).
    } else {
      // A part that came with the device never carries a cost, not even for the owner.
      const unitCost = source === "customer" ? 0 : (input.unit_cost ?? 0);
      const costTotal = unitCost * input.qty;
      if (!Number.isSafeInteger(costTotal)) throw E.badTransition();
      partId = repo.insertPart(db, {
        ticket_id: id,
        product_id: null,
        source,
        description: clean(input.description),
        qty: input.qty,
        unit_cost: unitCost,
        cost_total: costTotal,
        unit_price: input.unit_price ?? 0,
        non_returnable: false,
      });
    }
    audit(db, {
      action: "repair.part_add",
      entity: "repair_ticket",
      entityId: id,
      after: { part_id: partId, source, product_id: productId ?? null, qty: input.qty },
    });
    return detail(db, id, viewer);
  })();
}

/** Puts a stock part back (lots, movement, projection); its cost never touched cash. */
function voidPart(db: Db, part: repo.PartRow): void {
  if (part.product_id !== null) {
    repo.restorePartLots(db, part.id);
    repo.insertStockMovement(db, {
      product_id: part.product_id,
      qty_change: part.qty,
      ref_type: "repair_part_void",
      ref_id: part.id,
      unit_cost: part.unit_cost,
    });
    repo.adjustProductQty(db, part.product_id, part.qty);
  }
  repo.markPartVoided(db, part.id);
}

export function voidRepairPart(db: Db, id: number, partId: number): Record<string, unknown> {
  return db.transaction(() => {
    const ticket = needOpen(db, id);
    if (ticket.status === "ready") throw E.partsLocked();
    const part = repo.getPart(db, partId);
    if (!part || part.ticket_id !== id || part.voided_at !== null) throw E.partNotFound();
    if (part.non_returnable && part.product_id !== null) throw E.partNonReturnable();
    voidPart(db, part);
    audit(db, {
      action: "repair.part_void",
      entity: "repair_ticket",
      entityId: id,
      after: { part_id: partId },
    });
    return detail(db, id);
  })();
}

// ───────── money ─────────
export function addRepairDeposit(
  db: Db,
  id: number,
  input: { request_id?: string | undefined; amount: number; payments?: PaymentSplit[] | undefined },
  viewer: RepairViewer = ALLOW_ALL_REPAIR_VIEWER,
): Record<string, unknown> {
  return db.transaction(() => {
    if (input.request_id) {
      const existing = repo.findPaymentByRequestId(db, input.request_id);
      if (existing) {
        if (existing.ticket_id !== id) throw E.duplicateRequest();
        return detail(db, id, viewer);
      }
    }
    const ticket = needOpen(db, id);
    if (!canRepairAction(ticket, viewer, "deposit")) {
      const byState = repairActions({ ...ticket, technician_id: ticket.technician_id }, { ...viewer, isOwner: true, can: () => true });
      if (!byState["deposit"]) throw E.badTransition();
      throw Errors.permissionRequired();
    }
    // Agreed price = final if set, otherwise the estimate. NULL means no ceiling.
    const agreed = ticket.final_price ?? ticket.estimated_price;
    if (agreed !== null) {
      const netPaid =
        repo.sumPayments(db, id, "deposit") +
        repo.sumPayments(db, id, "final") -
        repo.sumPayments(db, id, "refund");
      if (netPaid + input.amount > agreed) throw E.depositExceedsPrice();
    }
    accounts(db);
    const posted = postCash(db, {
      direction: "in",
      kind: "repair_deposit",
      unit: "repair",
      defaultAccount: "repair",
      refType: "repair_ticket",
      refId: id,
      description: `عربون صيانة تذكرة رقم ${ticket.number}`,
      total: input.amount,
      payments: input.payments,
    });
    // request_id is unique per ticket payment: it rides on the first slice only.
    posted.payments.forEach((p, index) =>
      repo.insertPayment(db, {
        ticket_id: id,
        type: "deposit",
        amount: p.amount,
        transaction_id: p.id,
        request_id: index === 0 ? (input.request_id ?? null) : null,
      }),
    );
    audit(db, {
      action: "repair.deposit",
      entity: "repair_ticket",
      entityId: id,
      after: {
        amount: input.amount,
        payments: posted.payments.map((p) => ({ account: p.account, amount: p.amount })),
      },
    });
    return detail(db, id, viewer);
  })();
}

export function deliverRepair(
  db: Db,
  id: number,
  input: { final_price?: number | undefined; payments?: PaymentSplit[] | undefined },
  viewer: RepairViewer = ALLOW_ALL_REPAIR_VIEWER,
): Record<string, unknown> {
  return db.transaction(() => {
    const ticket = needOpen(db, id);
    if (!canRepairAction({ ...ticket, has_pending_price_request: Boolean(repo.findPendingPriceRequest(db, id)) }, viewer, "deliver")) {
      const byState = repairActions({ ...ticket, technician_id: ticket.technician_id, has_pending_price_request: Boolean(repo.findPendingPriceRequest(db, id)) }, { ...viewer, isOwner: true, can: () => true });
      if (!byState["deliver"]) {
        if (repo.findPendingPriceRequest(db, id)) throw E.pricePending();
        if (ticket.status !== "ready") throw E.notReady();
        throw E.badTransition();
      }
      throw Errors.permissionRequired();
    }
    if (ticket.status !== "ready") throw E.notReady();
    if (repo.findPendingPriceRequest(db, id)) throw E.pricePending();
    const finalPrice = input.final_price ?? ticket.final_price;
    if (finalPrice === null || !Number.isSafeInteger(finalPrice) || finalPrice <= 0)
      throw E.finalRequired();
    // A price above what the customer agreed to needs his approval (price request), not a typed number.
    // Lowering it (a discount) is allowed. With no agreed price yet, this is the first pricing.
    const agreed = ticket.final_price ?? ticket.estimated_price;
    if (agreed !== null && finalPrice > agreed) throw E.priceNeedsApproval();
    const paid = repo.sumPayments(db, id, "deposit") - repo.sumPayments(db, id, "refund");
    const due = finalPrice - paid;
    if (due < 0) throw E.depositExceeds();
    if (due > 0) {
      accounts(db);
      const posted = postCash(db, {
        direction: "in",
        kind: "repair_final",
        unit: "repair",
        defaultAccount: "repair",
        refType: "repair_ticket",
        refId: id,
        description: `سداد صيانة تذكرة رقم ${ticket.number}`,
        total: due,
        payments: input.payments,
      });
      for (const p of posted.payments)
        repo.insertPayment(db, {
          ticket_id: id,
          type: "final",
          amount: p.amount,
          transaction_id: p.id,
          request_id: null,
        });
    }
    repo.markDelivered(db, id, finalPrice);
    audit(db, {
      action: "repair.deliver",
      entity: "repair_ticket",
      entityId: id,
      after: { final_price: finalPrice, paid_now: due },
    });
    return detail(db, id, viewer);
  })();
}

/** Splits a refund over the accounts that still hold deposit money, in the order they were used. */
function mirrorRefund(db: Db, id: number, amount: number): PaymentSplit[] {
  let left = amount;
  const splits: PaymentSplit[] = [];
  for (const row of repo.heldByAccount(db, id)) {
    if (left <= 0) break;
    const take = Math.min(left, row.held);
    splits.push({ account: row.account, amount: take });
    left -= take;
  }
  if (left > 0) throw E.refundTooHigh();
  return splits;
}

export function cancelRepair(
  db: Db,
  id: number,
  input: {
    reason: string;
    refund_amount: number;
    return_part_ids: number[];
    refund_payments?: PaymentSplit[] | undefined;
  },
): Record<string, unknown> {
  return db.transaction(() => {
    const ticket = needOpen(db, id);
    const held = repo.sumPayments(db, id, "deposit") - repo.sumPayments(db, id, "refund");
    if (input.refund_amount > held) throw E.refundTooHigh();
    // Only the parts the owner lists go back; the rest stay consumed and charged to this ticket.
    const active = repo.activeParts(db, id);
    const toReturn = new Set(input.return_part_ids);
    for (const partId of toReturn) {
      const part = active.find((candidate) => candidate.id === partId);
      if (!part) throw E.partNotFound();
      if (part.non_returnable && part.product_id !== null) throw E.partNonReturnable();
    }
    for (const part of active)
      if (toReturn.has(part.id)) voidPart(db, part);
    let refunded: Array<{ account: string; amount: number }> = [];
    if (input.refund_amount > 0) {
      accounts(db);
      // Default: the money goes back through the channels it came in by. The owner may override.
      const posted = postCash(db, {
        direction: "out",
        kind: "repair_refund",
        unit: "repair",
        defaultAccount: "repair",
        refType: "repair_ticket",
        refId: id,
        description: `إرجاع عربون تذكرة صيانة رقم ${ticket.number}`,
        total: input.refund_amount,
        payments: input.refund_payments?.length
          ? input.refund_payments
          : mirrorRefund(db, id, input.refund_amount),
      });
      for (const p of posted.payments)
        repo.insertPayment(db, {
          ticket_id: id,
          type: "refund",
          amount: p.amount,
          transaction_id: p.id,
          request_id: null,
        });
      refunded = posted.payments.map((p) => ({ account: p.account, amount: p.amount }));
    }
    repo.markCancelled(db, id, input.reason.trim());
    audit(db, {
      action: "repair.cancel",
      entity: "repair_ticket",
      entityId: id,
      before: { status: ticket.status },
      after: {
        refund: input.refund_amount,
        refund_payments: refunded,
        returned_parts: input.return_part_ids.length,
      },
    });
    return detail(db, id);
  })();
}

/** Staff (non-owner) never see cost or profit; they keep the customer-facing part prices. */
export function redactForStaff(ticket: Record<string, unknown>): Record<string, unknown> {
  const copy: Record<string, unknown> = { ...ticket };
  delete copy.parts_cost;
  delete copy.profit;
  if (Array.isArray(copy.parts))
    copy.parts = (copy.parts as Array<Record<string, unknown>>).map((part) => {
      const row = { ...part };
      delete row.unit_cost;
      delete row.cost_total;
      return row;
    });
  return copy;
}

// ───────── price changes with the customer's approval ─────────
export function requestRepairPrice(
  db: Db,
  id: number,
  input: { new_price: number; reason: string },
): Record<string, unknown> {
  return db.transaction(() => {
    const ticket = needOpen(db, id);
    if (repo.findPendingPriceRequest(db, id)) throw E.pricePending();
    const current = ticket.final_price ?? ticket.estimated_price;
    if (current !== null && input.new_price === current) throw E.priceUnchanged();
    const held = repo.sumPayments(db, id, "deposit") - repo.sumPayments(db, id, "refund");
    if (input.new_price < held) throw E.priceBelowPaid();
    const requestId = repo.insertPriceRequest(db, {
      ticket_id: id,
      old_price: current,
      new_price: input.new_price,
      reason: input.reason.trim(),
    });
    audit(db, {
      action: "repair.price_request",
      entity: "repair_ticket",
      entityId: id,
      after: { request_id: requestId, old_price: current, new_price: input.new_price },
    });
    return detail(db, id);
  })();
}

export function decideRepairPrice(
  db: Db,
  id: number,
  requestId: number,
  input: {
    decision: "approve" | "reject";
    channel: "phone" | "in_person" | "message";
    note?: string | undefined;
  },
): Record<string, unknown> {
  return db.transaction(() => {
    needOpen(db, id);
    const request = repo.getPriceRequest(db, requestId);
    if (!request || request.ticket_id !== id) throw E.priceRequestNotFound();
    if (request.status !== "pending") throw E.priceRequestDecided();
    if (input.decision === "approve") {
      const held = repo.sumPayments(db, id, "deposit") - repo.sumPayments(db, id, "refund");
      if (request.new_price < held) throw E.priceBelowPaid();
      repo.setFinalPrice(db, id, request.new_price);
    }
    repo.decidePriceRequest(
      db,
      requestId,
      input.decision === "approve" ? "approved" : "rejected",
      input.channel,
      clean(input.note),
    );
    audit(db, {
      action: input.decision === "approve" ? "repair.price_approved" : "repair.price_rejected",
      entity: "repair_ticket",
      entityId: id,
      after: { request_id: requestId, channel: input.channel },
    });
    return detail(db, id);
  })();
}
