import type { Db } from "../db/index.js";
import { AppError } from "../errors.js";
import * as repo from "../repositories/stocktakeRepository.js";
import { audit } from "./auditService.js";
import { consumeFifo, insertStockLot } from "./fifoService.js";

const E = {
  notFound: () => new AppError(404, "STOCKTAKE_NOT_FOUND", "جلسة الجرد غير موجودة"),
  alreadyOpen: () =>
    new AppError(409, "STOCKTAKE_ALREADY_OPEN", "توجد جلسة جرد مفتوحة بالفعل. أنهِها أو ألغِها أولًا"),
  notCounting: () =>
    new AppError(409, "STOCKTAKE_NOT_COUNTING", "العدّ مغلق أو الجلسة لم تعد مفتوحة"),
  notInReview: () =>
    new AppError(409, "STOCKTAKE_NOT_IN_REVIEW", "الجلسة ليست في مرحلة المراجعة. أنهِ العدّ أولًا"),
  notOpen: () => new AppError(409, "STOCKTAKE_NOT_OPEN", "الجلسة لم تعد مفتوحة"),
  scope: () => new AppError(409, "STOCKTAKE_SCOPE", "هذا النوع غير مشمول في نطاق هذه الجلسة"),
  itemNotFound: () =>
    new AppError(404, "STOCKTAKE_ITEM_NOT_FOUND", "هذا الصنف غير موجود في جلسة الجرد"),
  imeiInvalid: () =>
    new AppError(400, "STOCKTAKE_IMEI_INVALID", "رقم IMEI يجب أن يتكوّن من 15 رقمًا", undefined, "imei"),
};

export type Phase = "counting" | "review" | "completed" | "cancelled";

export function phaseOf(count: repo.CountRow): Phase {
  if (count.status === "completed") return "completed";
  if (count.status === "cancelled") return "cancelled";
  return count.counting_closed_at ? "review" : "counting";
}

function mustFind(db: Db, id: number): repo.CountRow {
  const count = repo.findCount(db, id);
  if (!count) throw E.notFound();
  return count;
}

/** Eastern Arabic digits and separators from a scanner or keyboard become a plain 15-digit IMEI. */
export function normalizeImei(raw: string): string {
  const digits = raw
    .replace(/[٠-٩]/g, (d) => String(d.charCodeAt(0) - 0x0660))
    .replace(/[۰-۹]/g, (d) => String(d.charCodeAt(0) - 0x06f0))
    .replace(/\D/g, "");
  if (digits.length !== 15) throw E.imeiInvalid();
  return digits;
}

const iso = (now: Date): string => now.toISOString();

export function listCounts(db: Db, page: number, pageSize: number) {
  const result = repo.listCounts(db, page, pageSize);
  return { ...result, items: result.items.map((count) => ({ ...count, phase: phaseOf(count) })) };
}

export function getCount(db: Db, id: number) {
  const count = mustFind(db, id);
  return {
    ...count,
    phase: phaseOf(count),
    summary: { ...repo.summarize(db, id), unknown_imeis: repo.countUnknowns(db, id) },
  };
}

export function getItems(db: Db, id: number, filter: repo.ItemFilter) {
  mustFind(db, id);
  return repo.listItems(db, id, filter);
}

export function openCount(
  db: Db,
  input: { scope: repo.CountScope; notes?: string | undefined },
  now = new Date(),
) {
  const id = db.transaction(() => {
    if (repo.findOpenCount(db)) throw E.alreadyOpen();
    const countId = repo.insertCount(db, {
      count_date: iso(now),
      scope: input.scope,
      notes: input.notes && input.notes.trim() ? input.notes.trim() : null,
      created_at: iso(now),
    });
    const products = input.scope === "phones" ? 0 : repo.snapshotProducts(db, countId);
    const phones = input.scope === "products" ? 0 : repo.snapshotPhones(db, countId);
    audit(db, {
      action: "stocktake.open",
      entity: "stock_count",
      entityId: countId,
      after: { scope: input.scope, products, phones },
    });
    return countId;
  })();
  return getCount(db, id);
}

function mustBeCounting(db: Db, id: number): repo.CountRow {
  const count = mustFind(db, id);
  if (phaseOf(count) !== "counting") throw E.notCounting();
  return count;
}

/** Sets the absolute counted quantity of one product (re-counting simply overwrites it). */
export function countProduct(
  db: Db,
  id: number,
  input: { product_id: number; counted_qty: number },
  now = new Date(),
) {
  return db.transaction(() => {
    const count = mustBeCounting(db, id);
    if (count.scope === "phones") throw E.scope();
    const item = repo.findProductItem(db, id, input.product_id);
    if (!item) throw E.itemNotFound();
    repo.setCounted(db, item.id, input.counted_qty, iso(now));
    return {
      item_id: item.id,
      product_id: input.product_id,
      system_qty: item.system_qty,
      counted_qty: input.counted_qty,
      difference: input.counted_qty - item.system_qty,
    };
  })();
}

export type ScanResult = "found" | "already_counted" | "not_in_count" | "unknown";

/**
 * One scan = one physical device in front of the counter. A phone that is not in the snapshot (sold,
 * damaged, returned...) is recorded as an anomaly for the owner; an IMEI that matches no phone is kept
 * as unknown. Neither is ever changed or created automatically.
 */
export function scanPhone(db: Db, id: number, input: { imei: string }, now = new Date()) {
  const imei = normalizeImei(input.imei);
  return db.transaction(() => {
    const count = mustBeCounting(db, id);
    if (count.scope === "products") throw E.scope();
    const phone = repo.findPhoneByImei(db, imei);
    if (!phone) {
      repo.insertUnknown(db, id, imei, iso(now));
      return { result: "unknown" as ScanResult, imei, phone: null };
    }
    const brief = {
      id: phone.id,
      brand: phone.brand,
      model: phone.model,
      imei: phone.imei,
      status: phone.status,
    };
    const item = repo.findPhoneItem(db, id, phone.id);
    if (!item) {
      repo.insertPhoneAnomaly(db, id, phone.id, iso(now));
      return { result: "not_in_count" as ScanResult, imei, phone: brief };
    }
    if (item.counted_qty === 1) return { result: "already_counted" as ScanResult, imei, phone: brief };
    repo.setCounted(db, item.id, 1, iso(now));
    return {
      result: (item.system_qty === 1 ? "found" : "not_in_count") as ScanResult,
      imei,
      phone: brief,
    };
  })();
}

/** Ends counting. Phones nobody scanned become "not found"; uncounted products stay untouched. */
export function closeCounting(db: Db, id: number, now = new Date()) {
  db.transaction(() => {
    mustBeCounting(db, id);
    const zeroed = repo.zeroUnscannedPhones(db, id);
    repo.setClosedAt(db, id, iso(now));
    audit(db, {
      action: "stocktake.close_counting",
      entity: "stock_count",
      entityId: id,
      after: { phones_not_found: zeroed },
    });
  })();
  return getCount(db, id);
}

export function reopenCounting(db: Db, id: number) {
  db.transaction(() => {
    const count = mustFind(db, id);
    if (phaseOf(count) !== "review") throw E.notInReview();
    repo.clearAutoZeroPhones(db, id);
    repo.setClosedAt(db, id, null);
    audit(db, { action: "stocktake.reopen_counting", entity: "stock_count", entityId: id });
  })();
  return getCount(db, id);
}

export interface ReviewProduct {
  item_id: number;
  product_id: number;
  name: string;
  barcode: string | null;
  system_qty: number;
  counted_qty: number;
  /** Balance right now (SUM of movements). The difference is measured against this. */
  current_qty: number;
  delta: number;
  /** The balance moved after the session opened (a sale, a purchase...). The owner must accept it. */
  changed_since_open: boolean;
  unit_cost: number;
  value: number;
  resolution: string | null;
  applied_delta: number | null;
}

/**
 * What approval would do (or, once completed, what it did). Money here is an estimate until approval:
 * a shortage is really taken from FIFO lots, so its exact cost can differ from cost_price.
 */
export function review(db: Db, id: number) {
  const count = mustFind(db, id);
  const phase = phaseOf(count);
  if (phase === "counting") throw E.notInReview();
  if (phase === "cancelled") throw E.notInReview();
  const done = phase === "completed";
  const items = repo.allItems(db, id);

  const products: ReviewProduct[] = [];
  let uncounted = 0;
  const phonesNotFound: Array<Record<string, unknown>> = [];
  const phoneAnomalies: Array<Record<string, unknown>> = [];
  let phonesFound = 0;
  let shortageUnits = 0;
  let surplusUnits = 0;
  let shortageValue = 0;
  let surplusValue = 0;

  for (const item of items) {
    if (item.product_id !== null) {
      if (item.counted_qty === null) {
        uncounted += 1;
        continue;
      }
      const product = repo.findProduct(db, item.product_id);
      if (!product) continue;
      const current = repo.currentProductQty(db, item.product_id);
      const delta = done ? (item.applied_delta ?? 0) : item.counted_qty - current;
      const changed = !done && current !== item.system_qty;
      if (delta === 0 && !changed && item.resolution !== "skipped_changed") continue;
      const unitCost = done ? (item.unit_cost ?? 0) : product.cost_price;
      const value = Math.abs(delta) * unitCost;
      if (delta < 0) {
        shortageUnits += -delta;
        shortageValue += value;
      } else if (delta > 0) {
        surplusUnits += delta;
        surplusValue += value;
      }
      products.push({
        item_id: item.id,
        product_id: item.product_id,
        name: product.name,
        barcode: product.barcode,
        system_qty: item.system_qty,
        counted_qty: item.counted_qty,
        current_qty: current,
        delta,
        changed_since_open: changed,
        unit_cost: unitCost,
        value,
        resolution: item.resolution,
        applied_delta: item.applied_delta,
      });
      continue;
    }
    if (item.phone_id === null) continue;
    const phone = repo.findPhone(db, item.phone_id);
    if (!phone) continue;
    const row = {
      item_id: item.id,
      phone_id: phone.id,
      brand: phone.brand,
      model: phone.model,
      imei: phone.imei,
      condition: phone.condition,
      status: phone.status,
      cost_price: phone.cost_price,
      resolution: item.resolution,
    };
    if (item.system_qty === 1 && item.counted_qty === 1) phonesFound += 1;
    else if (item.system_qty === 1) phonesNotFound.push(row);
    else phoneAnomalies.push(row);
  }

  const phoneLoss = phonesNotFound.reduce((sum, row) => sum + Number(row.cost_price), 0);
  return {
    count: { ...count, phase },
    products,
    uncounted_products: uncounted,
    phones: { found: phonesFound, not_found: phonesNotFound, anomalies: phoneAnomalies },
    unknown_imeis: repo.listUnknowns(db, id),
    totals: {
      shortage_units: shortageUnits,
      surplus_units: surplusUnits,
      shortage_value: done ? count.shortage_cost : shortageValue + phoneLoss,
      surplus_value: done ? count.surplus_cost : surplusValue,
      is_estimate: !done,
    },
  };
}

/**
 * Owner approval. One transaction: movements, FIFO lots, the products.qty projection, phone statuses
 * and the session itself either all happen or none do. No cash is touched.
 *  - Product: delta = counted - balance NOW. A balance that moved since the session opened is applied
 *    only if the owner lists that item in acceptChangedItemIds.
 *  - Uncounted product: skipped, never treated as zero.
 *  - Phone not found: marked 'missing' only if it is still in_stock/reserved.
 *  - Phone anomaly / unknown IMEI: recorded, never changed.
 */
export function approve(
  db: Db,
  id: number,
  input: { accept_changed_item_ids: number[] },
  now = new Date(),
) {
  const at = iso(now);
  const accept = new Set(input.accept_changed_item_ids);
  return db.transaction(() => {
    const count = mustFind(db, id);
    if (phaseOf(count) !== "review") throw E.notInReview();
    const items = repo.allItems(db, id);
    const itemIds = new Set(items.map((item) => item.id));
    for (const itemId of accept) if (!itemIds.has(itemId)) throw E.itemNotFound();

    const out = {
      products_adjusted: 0,
      shortage_units: 0,
      surplus_units: 0,
      shortage_cost: 0,
      surplus_cost: 0,
      phones_missing_marked: 0,
      skipped_changed: 0,
      skipped_uncounted: 0,
      skipped_phone_not_in_stock: 0,
    };

    for (const item of items) {
      if (item.product_id !== null) {
        if (item.counted_qty === null) {
          repo.setItemResult(db, item.id, { resolution: "skipped_uncounted" });
          out.skipped_uncounted += 1;
          continue;
        }
        const productId = item.product_id;
        const current = repo.currentProductQty(db, productId);
        const delta = item.counted_qty - current;
        if (delta === 0) {
          repo.setItemResult(db, item.id, { resolution: "unchanged", applied_delta: 0 });
          continue;
        }
        if (current !== item.system_qty && !accept.has(item.id)) {
          repo.setItemResult(db, item.id, { resolution: "skipped_changed" });
          out.skipped_changed += 1;
          continue;
        }
        const product = repo.findProduct(db, productId);
        if (!product) throw E.itemNotFound();
        if (delta < 0) {
          const take = -delta;
          // FIFO must run BEFORE the movement is inserted (see fifoService.consumeFifo).
          const fifo = consumeFifo(db, productId, take, product.cost_price);
          repo.insertStockMovement(db, {
            product_id: productId,
            qty_change: -take,
            count_id: id,
            unit_cost: fifo.unitCost,
            at,
          });
          out.shortage_units += take;
          out.shortage_cost += fifo.totalCost;
          repo.setItemResult(db, item.id, {
            resolution: "applied",
            applied_delta: delta,
            unit_cost: fifo.unitCost,
          });
        } else {
          insertStockLot(db, {
            product_id: productId,
            purchase_item_id: null,
            received_at: at,
            qty: delta,
            unit_cost: product.cost_price,
          });
          repo.insertStockMovement(db, {
            product_id: productId,
            qty_change: delta,
            count_id: id,
            unit_cost: product.cost_price,
            at,
          });
          out.surplus_units += delta;
          out.surplus_cost += delta * product.cost_price;
          repo.setItemResult(db, item.id, {
            resolution: "applied",
            applied_delta: delta,
            unit_cost: product.cost_price,
          });
        }
        repo.syncProductProjection(db, productId);
        out.products_adjusted += 1;
        continue;
      }

      if (item.phone_id === null) continue;
      if (item.system_qty === 0) {
        repo.setItemResult(db, item.id, { resolution: "anomaly_noted" });
        continue;
      }
      if (item.counted_qty === 1) {
        repo.setItemResult(db, item.id, { resolution: "found" });
        continue;
      }
      const phone = repo.findPhone(db, item.phone_id);
      if (phone && repo.markPhoneMissing(db, phone.id)) {
        out.phones_missing_marked += 1;
        out.shortage_cost += phone.cost_price;
        repo.setItemResult(db, item.id, { resolution: "missing_marked", unit_cost: phone.cost_price });
        audit(db, {
          action: "phone.marked_missing",
          entity: "phone",
          entityId: phone.id,
          before: { status: phone.status },
          after: { status: "missing", stock_count_id: id },
        });
      } else {
        repo.setItemResult(db, item.id, { resolution: "skipped_not_in_stock" });
        out.skipped_phone_not_in_stock += 1;
      }
    }

    repo.completeCount(db, id, {
      completed_at: at,
      shortage_cost: out.shortage_cost,
      surplus_cost: out.surplus_cost,
    });
    audit(db, { action: "stocktake.approve", entity: "stock_count", entityId: id, after: out });
    return { id, status: "completed" as const, ...out };
  })();
}

export function cancelCount(db: Db, id: number, input: { reason?: string | undefined }, now = new Date()) {
  db.transaction(() => {
    const count = mustFind(db, id);
    if (count.status !== "open") throw E.notOpen();
    const reason = input.reason && input.reason.trim() ? input.reason.trim() : null;
    repo.cancelCount(db, id, iso(now), reason);
    audit(db, {
      action: "stocktake.cancel",
      entity: "stock_count",
      entityId: id,
      after: { reason },
    });
  })();
  return getCount(db, id);
}
