import type { Db } from "../db/index.js";
import { AppError, Errors } from "../errors.js";
import * as repo from "../repositories/repairsRepository.js";
import * as sales from "../repositories/salesRepository.js";
import { audit } from "./auditService.js";
import { consumeFifo } from "./fifoService.js";
import { postCash, type PaymentSplit } from "./paymentsService.js";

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
};

const clean = (value: string | null | undefined): string | null =>
  value?.trim() ? value.trim() : null;

function detail(db: Db, id: number): Record<string, unknown> {
  const ticket = repo.getTicketSummary(db, id);
  if (!ticket) throw E.notFound();
  const finalPrice = ticket.final_price as number | null;
  return {
    ...ticket,
    parts: repo.listParts(db, id, true),
    payments: repo.listPayments(db, id),
    price_requests: repo.listPriceRequests(db, id),
    profit: finalPrice === null ? null : finalPrice - Number(ticket.parts_cost),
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
export function getRepairs(db: Db, input: ListQuery) {
  return repo.listTickets(db, {
    search: input.search,
    status: input.status,
    dateFrom: input.date_from,
    dateTo: input.date_to,
    page: input.page,
    pageSize: input.page_size,
  });
}

export function getRepairById(db: Db, id: number) {
  return detail(db, id);
}

type CreateInput = {
  request_id?: string | undefined;
  customer_name: string;
  customer_phone: string;
  device_model: string;
  fault: string;
  accessories?: string | undefined;
  lock_code?: string | undefined;
  estimated_price?: number | undefined;
  related_ticket_id?: number | undefined;
  notes?: string | undefined;
};

export function createRepair(db: Db, input: CreateInput): Record<string, unknown> {
  return db.transaction(() => {
    if (input.request_id) {
      const existing = repo.findTicketByRequestId(db, input.request_id);
      if (existing) return detail(db, existing.id);
    }
    if (input.related_ticket_id !== undefined && !repo.getTicket(db, input.related_ticket_id))
      throw E.relatedNotFound();
    const number = repo.nextRepairNumber(db);
    const id = repo.insertTicket(db, {
      number,
      request_id: input.request_id ?? null,
      customer_name: input.customer_name.trim(),
      customer_phone: input.customer_phone.trim(),
      device_model: input.device_model.trim(),
      fault: input.fault.trim(),
      accessories: clean(input.accessories),
      lock_code: clean(input.lock_code),
      estimated_price: input.estimated_price ?? null,
      related_ticket_id: input.related_ticket_id ?? null,
      notes: clean(input.notes),
    });
    audit(db, {
      action: "repair.create",
      entity: "repair_ticket",
      entityId: id,
      after: { number, device_model: input.device_model.trim() },
    });
    return detail(db, id);
  })();
}

type UpdateInput = { [K in repo.UpdatableField]?: string | number | null | undefined };
export function updateRepair(db: Db, id: number, input: UpdateInput): Record<string, unknown> {
  return db.transaction(() => {
    const ticket = needOpen(db, id);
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
    // lock_code is sensitive: only the names of changed fields go to the audit log.
    repo.updateTicket(db, id, fields);
    audit(db, {
      action: "repair.update",
      entity: "repair_ticket",
      entityId: id,
      after: { changed: Object.keys(fields) },
    });
    return detail(db, id);
  })();
}

export function setRepairStatus(
  db: Db,
  id: number,
  status: "in_progress" | "ready",
): Record<string, unknown> {
  return db.transaction(() => {
    const ticket = needOpen(db, id);
    const allowed =
      (ticket.status === "received" && status === "in_progress") ||
      (ticket.status === "in_progress" && status === "ready");
    if (!allowed) throw E.badTransition();
    if (status === "ready" && repo.findPendingPriceRequest(db, id)) throw E.pricePending();
    if (status === "in_progress") repo.markInProgress(db, id);
    else repo.markReady(db, id);
    audit(db, {
      action: "repair.status",
      entity: "repair_ticket",
      entityId: id,
      before: { status: ticket.status },
      after: { status },
    });
    return detail(db, id);
  })();
}

// ───────── parts ─────────
type PartInput = {
  product_id?: number | undefined;
  description?: string | undefined;
  qty: number;
  unit_cost?: number | undefined;
  unit_price?: number | undefined;
  non_returnable?: boolean | undefined;
};

export function addRepairPart(db: Db, id: number, input: PartInput): Record<string, unknown> {
  return db.transaction(() => {
    const ticket = needOpen(db, id);
    if (ticket.status === "ready") throw E.partsLocked();
    let partId: number;
    if (input.product_id !== undefined) {
      const product = sales.findProductForSale(db, input.product_id);
      if (!product || product.is_active !== 1) throw E.productNotAvailable();
      const available = sales.currentProductQty(db, input.product_id);
      if (!Number.isSafeInteger(available) || available < input.qty)
        throw Errors.insufficientStock();
      // FIFO must run before the stock movement is inserted.
      const fifo = consumeFifo(db, input.product_id, input.qty, product.cost_price);
      partId = repo.insertPart(db, {
        ticket_id: id,
        product_id: input.product_id,
        description: clean(input.description),
        qty: input.qty,
        unit_cost: fifo.unitCost,
        cost_total: fifo.totalCost,
        unit_price: product.sale_price,
        non_returnable: Boolean(input.non_returnable),
      });
      repo.insertPartLots(db, partId, fifo.parts);
      repo.insertStockMovement(db, {
        product_id: input.product_id,
        qty_change: -input.qty,
        ref_type: "repair_part",
        ref_id: partId,
        unit_cost: fifo.unitCost,
      });
      repo.adjustProductQty(db, input.product_id, -input.qty);
      if (fifo.totalCost > 0) {
        const acc = accounts(db);
        const description = `تحويل تكلفة قطعة لتذكرة صيانة رقم ${ticket.number}`;
        const base = { kind: "transfer", ref_type: "repair_part", ref_id: partId, amount: fifo.totalCost, description };
        repo.insertTransaction(db, { ...base, account_id: acc.repair, direction: "out" });
        repo.insertTransaction(db, { ...base, account_id: acc.shop, direction: "in" });
      }
    } else {
      const unitCost = input.unit_cost ?? 0;
      const costTotal = unitCost * input.qty;
      if (!Number.isSafeInteger(costTotal)) throw E.badTransition();
      partId = repo.insertPart(db, {
        ticket_id: id,
        product_id: null,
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
      after: { part_id: partId, product_id: input.product_id ?? null, qty: input.qty },
    });
    return detail(db, id);
  })();
}

/** Puts a stock part back (lots, movement, projection) and reverses its cost transfer. */
function voidPart(db: Db, part: repo.PartRow, ticketNumber: number): void {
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
    for (const original of repo.findPartTransfers(db, part.id))
      repo.insertTransaction(db, {
        account_id: original.account_id,
        direction: original.direction === "in" ? "out" : "in",
        amount: original.amount,
        kind: "transfer",
        ref_type: "repair_part_void",
        ref_id: part.id,
        description: `عكس تحويل تكلفة قطعة لتذكرة صيانة رقم ${ticketNumber}`,
        reverses_id: original.id,
      });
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
    voidPart(db, part, ticket.number);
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
): Record<string, unknown> {
  return db.transaction(() => {
    if (input.request_id) {
      const existing = repo.findPaymentByRequestId(db, input.request_id);
      if (existing) {
        if (existing.ticket_id !== id) throw E.duplicateRequest();
        return detail(db, id);
      }
    }
    const ticket = needOpen(db, id);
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
    posted.forEach((p, index) =>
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
        payments: posted.map((p) => ({ account: p.account, amount: p.amount })),
      },
    });
    return detail(db, id);
  })();
}

export function deliverRepair(
  db: Db,
  id: number,
  input: { final_price?: number | undefined; payments?: PaymentSplit[] | undefined },
): Record<string, unknown> {
  return db.transaction(() => {
    const ticket = needOpen(db, id);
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
      for (const p of posted)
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
    return detail(db, id);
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
      if (toReturn.has(part.id)) voidPart(db, part, ticket.number);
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
      for (const p of posted)
        repo.insertPayment(db, {
          ticket_id: id,
          type: "refund",
          amount: p.amount,
          transaction_id: p.id,
          request_id: null,
        });
      refunded = posted.map((p) => ({ account: p.account, amount: p.amount }));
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
