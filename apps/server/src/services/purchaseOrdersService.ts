import type { Db } from "../db/index.js";
import { AppError, Errors } from "../errors.js";
import * as repo from "../repositories/purchaseOrdersRepository.js";
import * as suppliersRepo from "../repositories/suppliersRepository.js";
import * as inventoryRepo from "../repositories/inventoryRepository.js";
import { audit } from "./auditService.js";
import { createPurchaseInTx, getPurchaseById } from "./purchasesService.js";
import {
  purchaseOrderCreateSchema,
  purchaseOrderListSchema,
  purchaseOrderUpdateSchema,
  purchaseOrderItemUpdateSchema,
  purchaseOrderAddItemsSchema,
  purchaseOrderConvertSchema,
  purchaseOrderProductItemSchema,
  purchaseOrderPhoneItemSchema,
} from "@cashier/shared";

type Kind = "products" | "phones";

function parseProductItems(items: unknown[]) {
  return items.map((item, i) => {
    const r = purchaseOrderProductItemSchema.safeParse(item);
    if (!r.success) throw new AppError(400, "VALIDATION", "بيانات صنف أمر الشراء غير صحيحة", undefined, `items.${i}.product_id`);
    return r.data;
  });
}
function parsePhoneItems(items: unknown[]) {
  return items.map((item, i) => {
    const r = purchaseOrderPhoneItemSchema.safeParse(item);
    if (!r.success) throw new AppError(400, "VALIDATION", "بيانات موديل أمر الشراء غير صحيحة", undefined, `items.${i}.device_model_id`);
    return r.data;
  });
}

function ensureSupplier(db: Db, supplierId: number, kind: Kind) {
  const supplier = suppliersRepo.findSupplier(db, supplierId);
  if (!supplier) throw Errors.supplierNotFound();
  if (supplier.is_active !== 1) throw Errors.supplierInactive();
  if (kind === "phones") {
    const cats = (supplier.categories ?? "").split(",").map((s) => s.trim()).filter(Boolean);
    if (!cats.includes("phones")) {
      throw new AppError(400, "SUPPLIER_CANNOT_SELL_PHONES", "هذا المورد غير مصنف لبيع الهواتف");
    }
  }
  return supplier;
}

function ensureProduct(db: Db, productId: number) {
  const row = db.prepare("SELECT id, is_active FROM products WHERE id = ?").get(productId) as { id: number; is_active: number } | undefined;
  if (!row || row.is_active !== 1) throw new AppError(400, "PRODUCT_NOT_FOUND", "الصنف غير موجود");
}

function ensureDeviceModel(db: Db, modelId: number) {
  const row = db.prepare("SELECT id, name FROM device_models WHERE id = ? AND is_active = 1").get(modelId) as { id: number; name: string } | undefined;
  if (!row) throw new AppError(400, "DEVICE_MODEL_NOT_FOUND", "موديل الجهاز غير موجود");
  const brand = db.prepare("SELECT b.name FROM device_models m JOIN device_brands b ON b.id=m.brand_id WHERE m.id=?").get(modelId) as { name: string } | undefined;
  return { id: row.id, label: `${brand?.name ?? ""} ${row.name}`.trim() };
}

function detail(db: Db, id: number) {
  const order = repo.getOrder(db, id);
  if (!order) throw new AppError(404, "PURCHASE_ORDER_NOT_FOUND", "أمر الشراء غير موجود");
  return { ...order, items: repo.getOrderItems(db, id) };
}

export function listPurchaseOrders(db: Db, raw: unknown) {
  const input = purchaseOrderListSchema.parse(raw);
  return repo.listOrders(db, { search: input.search, status: input.status, supplierId: input.supplier_id, kind: input.kind, page: input.page, pageSize: input.page_size });
}

export function getPurchaseOrder(db: Db, id: number) {
  return detail(db, id);
}

export function createPurchaseOrder(db: Db, raw: unknown) {
  const input = purchaseOrderCreateSchema.parse(raw);
  return db.transaction(() => {
    if (input.request_id) {
      const existing = repo.findByRequestId(db, input.request_id);
      if (existing) return detail(db, existing.id);
    }
    ensureSupplier(db, input.supplier_id, input.kind);

    const appendTo = input.append_to_order_id ?? null;
    if (appendTo) {
      const target = repo.getOrder(db, appendTo);
      if (!target) throw new AppError(404, "PURCHASE_ORDER_NOT_FOUND", "أمر الشراء غير موجود");
      if (target.status !== "open") throw new AppError(409, "PURCHASE_ORDER_NOT_OPEN", "لا يمكن الإضافة إلى أمر شراء مغلق");
      if (Number(target.supplier_id) !== input.supplier_id || target.kind !== input.kind) {
        throw new AppError(400, "PURCHASE_ORDER_MISMATCH", "أمر الشراء لا يطابق المورد أو النوع");
      }
      addItemsToOrder(db, appendTo, input.kind, input.items);
      repo.touchOrder(db, appendTo);
      audit(db, { action: "purchase_order.append", entity: "purchase_order", entityId: appendTo, after: { supplier_id: input.supplier_id, kind: input.kind } });
      return detail(db, appendTo);
    }

    const openExisting = repo.findOpenBySupplierKind(db, input.supplier_id, input.kind);
    if (openExisting && !input.create_new) {
      throw new AppError(409, "OPEN_ORDER_EXISTS", "يوجد أمر شراء مفتوح لهذا المورد", { open_order: openExisting });
    }

    const number = repo.nextPurchaseOrderNumber(db);
    const orderId = repo.insertOrder(db, {
      number,
      request_id: input.request_id ?? null,
      supplier_id: input.supplier_id,
      kind: input.kind,
      note: input.note ?? null,
    });
    addItemsToOrder(db, orderId, input.kind, input.items);
    audit(db, { action: "purchase_order.create", entity: "purchase_order", entityId: orderId, after: { number, supplier_id: input.supplier_id, kind: input.kind } });
    return detail(db, orderId);
  })();
}

function addItemsToOrder(db: Db, orderId: number, kind: Kind, items: unknown[]) {
  if (kind === "products") {
    for (const item of parseProductItems(items)) {
      ensureProduct(db, item.product_id);
      const existing = repo.findProductItem(db, orderId, item.product_id);
      if (existing) repo.addToItemQty(db, existing.id, item.qty_ordered);
      else repo.insertProductItem(db, { order_id: orderId, product_id: item.product_id, qty_ordered: item.qty_ordered, note: item.note ?? null });
    }
  } else {
    for (const item of parsePhoneItems(items)) {
      ensureDeviceModel(db, item.device_model_id);
      const existing = repo.findPhoneItem(db, orderId, item.device_model_id);
      if (existing) {
        repo.addToItemQty(db, existing.id, item.qty_ordered);
        // keep description/note as-is for existing merged line
      } else {
        repo.insertPhoneItem(db, { order_id: orderId, device_model_id: item.device_model_id, description: item.description, qty_ordered: item.qty_ordered, note: item.note ?? null });
      }
    }
  }
}

export function updatePurchaseOrder(db: Db, id: number, raw: unknown) {
  const input = purchaseOrderUpdateSchema.parse(raw);
  return db.transaction(() => {
    const order = repo.getOrder(db, id);
    if (!order) throw new AppError(404, "PURCHASE_ORDER_NOT_FOUND", "أمر الشراء غير موجود");
    if (order.status !== "open") throw new AppError(409, "PURCHASE_ORDER_NOT_OPEN", "لا يمكن تعديل أمر شراء مغلق");
    let supplierId = input.supplier_id;
    if (supplierId !== undefined) {
      ensureSupplier(db, supplierId, order.kind as Kind);
    }
    repo.updateOrder(db, id, { supplier_id: supplierId, note: input.note !== undefined ? (input.note ?? null) : undefined });
    audit(db, { action: "purchase_order.update", entity: "purchase_order", entityId: id, after: { supplier_id: supplierId ?? order.supplier_id, note: input.note } });
    return detail(db, id);
  })();
}

export function addPurchaseOrderItems(db: Db, id: number, raw: unknown) {
  const input = purchaseOrderAddItemsSchema.parse(raw);
  return db.transaction(() => {
    const order = repo.getOrder(db, id);
    if (!order) throw new AppError(404, "PURCHASE_ORDER_NOT_FOUND", "أمر الشراء غير موجود");
    if (order.status !== "open") throw new AppError(409, "PURCHASE_ORDER_NOT_OPEN", "لا يمكن تعديل أمر شراء مغلق");
    addItemsToOrder(db, id, order.kind as Kind, input.items);
    repo.touchOrder(db, id);
    audit(db, { action: "purchase_order.items_add", entity: "purchase_order", entityId: id, after: { count: input.items.length } });
    return detail(db, id);
  })();
}

export function updatePurchaseOrderItem(db: Db, orderId: number, itemId: number, raw: unknown) {
  const input = purchaseOrderItemUpdateSchema.parse(raw);
  return db.transaction(() => {
    const order = repo.getOrder(db, orderId);
    if (!order) throw new AppError(404, "PURCHASE_ORDER_NOT_FOUND", "أمر الشراء غير موجود");
    if (order.status !== "open") throw new AppError(409, "PURCHASE_ORDER_NOT_OPEN", "لا يمكن تعديل أمر شراء مغلق");
    const item = repo.getItem(db, orderId, itemId);
    if (!item) throw new AppError(404, "PURCHASE_ORDER_ITEM_NOT_FOUND", "صنف أمر الشراء غير موجود");
    if (input.qty_ordered !== undefined && input.qty_ordered < Number(item.qty_received)) {
      throw new AppError(400, "QTY_LESS_THAN_RECEIVED", "الكمية المطلوبة أقل من الكمية المستلمة");
    }
    repo.updateItem(db, itemId, { qty_ordered: input.qty_ordered, note: input.note !== undefined ? (input.note ?? null) : undefined });
    repo.touchOrder(db, orderId);
    audit(db, { action: "purchase_order.item_update", entity: "purchase_order_item", entityId: itemId, after: { order_id: orderId, ...input } });
    return detail(db, orderId);
  })();
}

export function deletePurchaseOrderItem(db: Db, orderId: number, itemId: number) {
  return db.transaction(() => {
    const order = repo.getOrder(db, orderId);
    if (!order) throw new AppError(404, "PURCHASE_ORDER_NOT_FOUND", "أمر الشراء غير موجود");
    if (order.status !== "open") throw new AppError(409, "PURCHASE_ORDER_NOT_OPEN", "لا يمكن تعديل أمر شراء مغلق");
    const item = repo.getItem(db, orderId, itemId);
    if (!item) throw new AppError(404, "PURCHASE_ORDER_ITEM_NOT_FOUND", "صنف أمر الشراء غير موجود");
    if (Number(item.qty_received) > 0) throw new AppError(409, "ITEM_ALREADY_RECEIVED", "لا يمكن حذف صنف تم استلام جزء منه");
    repo.deleteItem(db, itemId);
    if (repo.countItems(db, orderId) === 0) throw new AppError(400, "ORDER_ITEMS_REQUIRED", "أمر الشراء يجب أن يحتوي على صنف واحد على الأقل");
    repo.touchOrder(db, orderId);
    audit(db, { action: "purchase_order.item_delete", entity: "purchase_order_item", entityId: itemId, before: { order_id: orderId } });
    return detail(db, orderId);
  })();
}

export function cancelPurchaseOrder(db: Db, id: number) {
  return db.transaction(() => {
    const order = repo.getOrder(db, id);
    if (!order) throw new AppError(404, "PURCHASE_ORDER_NOT_FOUND", "أمر الشراء غير موجود");
    if (order.status !== "open") throw new AppError(409, "PURCHASE_ORDER_NOT_OPEN", "لا يمكن إلغاء أمر شراء مغلق");
    repo.cancelOrder(db, id);
    audit(db, { action: "purchase_order.cancel", entity: "purchase_order", entityId: id, before: { status: order.status }, after: { status: "cancelled" } });
    return detail(db, id);
  })();
}

export function convertPurchaseOrder(db: Db, id: number, raw: unknown, ctx?: { isOwner?: boolean; canManage?: boolean }) {
  const input = purchaseOrderConvertSchema.parse(raw);
  return db.transaction(() => {
    const order = repo.getOrder(db, id);
    if (!order) throw new AppError(404, "PURCHASE_ORDER_NOT_FOUND", "أمر الشراء غير موجود");

    // Idempotent retry: same request_id returns the already-recorded invoice
    // without applying quantities or recording a payment again.
    if (input.request_id) {
      const existing = db
        .prepare("SELECT id, purchase_order_id FROM purchase_invoices WHERE request_id = ?")
        .get(input.request_id) as { id: number; purchase_order_id: number | null } | undefined;
      if (existing) {
        if (existing.purchase_order_id == null || Number(existing.purchase_order_id) !== id) {
          throw new AppError(409, "DUPLICATE_PURCHASE_REQUEST", "تم تسجيل طلب الشراء من قبل");
        }
        const invoice = getPurchaseById(db, Number(existing.id)) as any;
        return { order: detail(db, id), invoice: { ...invoice, purchase_order_id: id } };
      }
    }

    if (order.status !== "open") throw new AppError(409, "PURCHASE_ORDER_NOT_OPEN", "لا يمكن تحويل أمر شراء مغلق");

    const extras = input.extras;
    const hasExtraItems = Boolean((extras?.product_items?.length ?? 0) > 0 || (extras?.phone_items?.length ?? 0) > 0);
    const canManage = Boolean(ctx?.isOwner || ctx?.canManage);

    const orderItems = repo.getOrderItems(db, id) as Array<any>;
    const byId = new Map(orderItems.map((it) => [Number(it.id), it]));

    // Build purchase items and compute received deltas.
    const purchaseItems: Array<any> = [];
    // Received quantity per order line: a line can be hit twice (normal + extra).
    const deltas = new Map<number, number>();
    const addDelta = (itemId: number, qty: number) => deltas.set(itemId, (deltas.get(itemId) ?? 0) + qty);
    let anyReceived = false;

    const seen = new Set<number>();
    for (const line of input.items) {
      if (seen.has(line.order_item_id)) throw new AppError(400, "DUPLICATE_ORDER_ITEM", "تم تكرار الصنف في طلب الاستلام");
      seen.add(line.order_item_id);
      const oi = byId.get(line.order_item_id);
      if (!oi) throw new AppError(400, "PURCHASE_ORDER_ITEM_NOT_FOUND", "صنف أمر الشراء غير موجود");
      const remaining = Number(oi.qty_ordered) - Number(oi.qty_received);
      if (line.qty_received < 0) throw new AppError(400, "VALIDATION", "الكمية المستلمة غير صحيحة");
      if (line.qty_received === 0) continue;
      if (line.qty_received > remaining && !canManage) {
        throw new AppError(403, "FORBIDDEN", "تحتاج صلاحية إدارة أوامر الشراء لاستلام كمية أكبر من المتبقي");
      }
      anyReceived = true;

      if (order.kind === "products") {
        if (!oi.product_id) throw new AppError(400, "VALIDATION", "صنف المنتج غير صحيح");
        if (line.unit_cost === undefined) throw new AppError(400, "VALIDATION", "سعر الوحدة مطلوب", undefined, `items`);
        purchaseItems.push({ kind: "product", product_id: Number(oi.product_id), qty: line.qty_received, unit_cost: line.unit_cost });
      } else {
        const phones = line.phones ?? [];
        if (phones.length !== line.qty_received) {
          throw new AppError(400, "PHONES_COUNT_MISMATCH", "عدد الهواتف لا يساوي الكمية المستلمة");
        }
        for (const ph of phones) {
          purchaseItems.push({ kind: "phone", unit_cost: ph.unit_cost, phone: ph.phone });
        }
      }
      addDelta(line.order_item_id, line.qty_received);
    }

    // Extras: new items added at receive time (requires manage)
    if (hasExtraItems) {
      if (!canManage) throw new AppError(403, "FORBIDDEN", "تحتاج صلاحية إدارة أوامر الشراء لإضافة أصناف وقت الاستلام");
      if (order.kind === "products") {
        for (const ex of (extras?.product_items ?? [])) {
          ensureProduct(db, ex.product_id);
          const existing = repo.findProductItem(db, id, ex.product_id);
          const itemId = existing
            ? Number(existing.id)
            : Number(repo.insertProductItem(db, { order_id: id, product_id: ex.product_id, qty_ordered: ex.qty_received, note: "إضافة وقت الاستلام" }));
          addDelta(itemId, ex.qty_received);
          purchaseItems.push({ kind: "product", product_id: ex.product_id, qty: ex.qty_received, unit_cost: ex.unit_cost });
          anyReceived = true;
        }
        if ((extras?.phone_items?.length ?? 0) > 0) throw new AppError(400, "VALIDATION", "لا يمكن إضافة هواتف لأمر شراء منتجات");
      } else {
        for (const ex of (extras?.phone_items ?? [])) {
          ensureDeviceModel(db, ex.device_model_id);
          const qty = ex.phones.length;
          const existing = repo.findPhoneItem(db, id, ex.device_model_id);
          const itemId = existing
            ? Number(existing.id)
            : Number(repo.insertPhoneItem(db, { order_id: id, device_model_id: ex.device_model_id, description: ex.description, qty_ordered: qty, note: "إضافة وقت الاستلام" }));
          addDelta(itemId, qty);
          for (const ph of ex.phones) {
            purchaseItems.push({ kind: "phone", unit_cost: ph.unit_cost, phone: ph.phone });
          }
          anyReceived = true;
        }
        if ((extras?.product_items?.length ?? 0) > 0) throw new AppError(400, "VALIDATION", "لا يمكن إضافة منتجات لأمر شراء هواتف");
      }
      repo.touchOrder(db, id);
    }

    if (!anyReceived || purchaseItems.length === 0) {
      throw new AppError(400, "NO_RECEIVED_ITEMS", "لا توجد أصناف مستلمة لإضافتها للفاتورة");
    }

    // Apply received updates first? No - only after invoice succeeds. But we are in same tx.
    // We build and create the purchase; if it fails, tx rolls back everything.
    // We also need to set purchase_order_id on the invoice. createPurchaseInTx uses repo.insertInvoice
    // which doesn't accept purchase_order_id. We'll update after creation.
    const purchaseBody = {
      request_id: input.request_id,
      kind: order.kind,
      supplier_id: Number(order.supplier_id),
      invoice_date: input.invoice_date,
      notes: input.notes ?? (order.note ?? undefined),
      items: purchaseItems,
      paid_now: input.paid_now,
      payments: input.payments,
    };

    const invoice = createPurchaseInTx(db, purchaseBody as any, ctx) as any;
    const invoiceId = Number(invoice.id);
    db.prepare("UPDATE purchase_invoices SET purchase_order_id = ? WHERE id = ?").run(id, invoiceId);
    invoice.purchase_order_id = id;

    for (const [itemId, delta] of deltas) {
      const row = (repo.getOrderItems(db, id) as Array<any>).find((it) => Number(it.id) === itemId);
      const received = Number(row.qty_received) + delta;
      // Over-receive raises the ordered quantity, only as much as needed.
      if (received > Number(row.qty_ordered)) repo.updateItem(db, itemId, { qty_ordered: received });
      repo.setItemReceived(db, itemId, received);
    }
    repo.touchOrder(db, id);

    // Convert/close logic
    const afterItems = repo.getOrderItems(db, id) as Array<any>;
    const allDone = afterItems.every((it) => Number(it.qty_remaining) === 0);
    if (input.close_with_received || allDone) {
      repo.markConverted(db, id);
    }

    audit(db, { action: "purchase_order.convert", entity: "purchase_order", entityId: id, after: { invoice_id: invoiceId, closed: input.close_with_received || allDone, extras: hasExtraItems } });
    return { order: detail(db, id), invoice };
  })();
}
