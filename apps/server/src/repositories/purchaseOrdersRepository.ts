import type { Db } from "../db/index.js";
import { likePattern, LIKE_ESCAPE, numericSearchText, numberSearchOrder, numberSearchWhere } from "../search.js";
import { currentActor } from "../services/actorContext.js";
import type { Page } from "./inventoryRepository.js";

export type PurchaseOrderStatus = "open" | "converted" | "cancelled";
export type PurchaseOrderKind = "products" | "phones";

export function nextPurchaseOrderNumber(db: Db): number {
  const result = db
    .prepare("UPDATE counters SET last_value = last_value + 1 WHERE name = 'purchase_order'")
    .run();
  if (result.changes !== 1) throw new Error("purchase_order counter is missing");
  return (
    db.prepare("SELECT last_value FROM counters WHERE name = 'purchase_order'").get() as { last_value: number }
  ).last_value;
}

export function findByRequestId(db: Db, requestId: string): { id: number } | undefined {
  return db.prepare("SELECT id FROM purchase_orders WHERE request_id = ?").get(requestId) as { id: number } | undefined;
}

export function findOpenBySupplierKind(db: Db, supplierId: number, kind: PurchaseOrderKind): { id: number; number: number; item_count: number } | undefined {
  return db.prepare(`
    SELECT po.id, po.number, COUNT(poi.id) AS item_count
    FROM purchase_orders po
    LEFT JOIN purchase_order_items poi ON poi.order_id = po.id
    WHERE po.supplier_id = ? AND po.kind = ? AND po.status = 'open'
    GROUP BY po.id
    ORDER BY po.id DESC
    LIMIT 1
  `).get(supplierId, kind) as { id: number; number: number; item_count: number } | undefined;
}

export function getOrder(db: Db, id: number): Record<string, unknown> | undefined {
  return db.prepare(`
    SELECT po.id, po.number, po.request_id, po.supplier_id, s.name AS supplier_name, s.categories AS supplier_categories,
           po.kind, po.status, po.note, po.created_by, po.created_at, po.updated_at, po.closed_at,
           COUNT(poi.id) AS item_count,
           COALESCE(SUM(poi.qty_ordered), 0) AS total_ordered,
           COALESCE(SUM(poi.qty_received), 0) AS total_received,
           COALESCE(SUM(CASE WHEN poi.qty_ordered > poi.qty_received THEN poi.qty_ordered - poi.qty_received ELSE 0 END), 0) AS total_remaining
    FROM purchase_orders po
    JOIN suppliers s ON s.id = po.supplier_id
    LEFT JOIN purchase_order_items poi ON poi.order_id = po.id
    WHERE po.id = ?
    GROUP BY po.id
  `).get(id) as Record<string, unknown> | undefined;
}

export function listOrders(db: Db, input: {
  search: string; status?: PurchaseOrderStatus; supplierId?: number; kind?: PurchaseOrderKind; page: number; pageSize: number;
}): Page<Record<string, unknown>> {
  const search = input.search.trim();
  const digits = numericSearchText(search);
  const where: string[] = [];
  const params: Array<string | number> = [];
  let orderPrefix = "";
  const orderParams: string[] = [];
  if (search && digits === undefined) {
    const like = likePattern(search);
    where.push(`(s.name LIKE ?${LIKE_ESCAPE} OR IFNULL(po.note, '') LIKE ?${LIKE_ESCAPE})`);
    params.push(like, like);
  } else if (digits !== undefined) {
    where.push(numberSearchWhere("po.number"));
    params.push(digits, `%${digits}%`);
    orderPrefix = numberSearchOrder("po.number");
    orderParams.push(digits);
  }
  if (input.status) { where.push("po.status = ?"); params.push(input.status); }
  if (input.supplierId) { where.push("po.supplier_id = ?"); params.push(input.supplierId); }
  if (input.kind) { where.push("po.kind = ?"); params.push(input.kind); }
  const filter = where.length ? `WHERE ${where.join(" AND ")}` : "";
  const total = (db.prepare(`
    SELECT COUNT(*) AS count FROM purchase_orders po JOIN suppliers s ON s.id = po.supplier_id ${filter}
  `).get(...params) as { count: number }).count;
  const offset = (input.page - 1) * input.pageSize;
  const items = db.prepare(`
    SELECT po.id, po.number, po.supplier_id, s.name AS supplier_name, po.kind, po.status, po.note,
           po.created_at, po.updated_at, po.closed_at,
           COUNT(poi.id) AS item_count,
           COALESCE(SUM(poi.qty_ordered), 0) AS total_ordered,
           COALESCE(SUM(poi.qty_received), 0) AS total_received,
           COALESCE(SUM(CASE WHEN poi.qty_ordered > poi.qty_received THEN poi.qty_ordered - poi.qty_received ELSE 0 END), 0) AS total_remaining
    FROM purchase_orders po
    JOIN suppliers s ON s.id = po.supplier_id
    LEFT JOIN purchase_order_items poi ON poi.order_id = po.id
    ${filter}
    GROUP BY po.id
    ORDER BY ${orderPrefix} CASE WHEN po.status='open' THEN 0 WHEN po.status='converted' THEN 1 ELSE 2 END, po.created_at DESC, po.id DESC
    LIMIT ? OFFSET ?
  `).all(...orderParams, ...params, input.pageSize, offset) as Array<Record<string, unknown>>;
  return { items, page: input.page, page_size: input.pageSize, total };
}

export function getOrderItems(db: Db, orderId: number): Array<Record<string, unknown>> {
  return db.prepare(`
    SELECT poi.id, poi.order_id, poi.product_id, p.name AS product_name, p.sku AS product_sku,
           poi.device_model_id, dm.name AS device_model_name, db.name AS device_brand_name,
           poi.description, poi.qty_ordered, poi.qty_received,
           MAX(poi.qty_ordered - poi.qty_received, 0) AS qty_remaining,
           poi.note
    FROM purchase_order_items poi
    LEFT JOIN products p ON p.id = poi.product_id
    LEFT JOIN device_models dm ON dm.id = poi.device_model_id
    LEFT JOIN device_brands db ON db.id = dm.brand_id
    WHERE poi.order_id = ?
    ORDER BY poi.id
  `).all(orderId) as Array<Record<string, unknown>>;
}

export function insertOrder(db: Db, input: {
  number: number; request_id: string | null; supplier_id: number; kind: PurchaseOrderKind; note: string | null;
}): number {
  return Number(db.prepare(`
    INSERT INTO purchase_orders(number, request_id, supplier_id, kind, status, note, created_by)
    VALUES (@number, @request_id, @supplier_id, @kind, 'open', @note, @created_by)
  `).run({ ...input, created_by: currentActor().userId }).lastInsertRowid);
}

export function insertProductItem(db: Db, input: { order_id: number; product_id: number; qty_ordered: number; note: string | null }): number {
  return Number(db.prepare(`
    INSERT INTO purchase_order_items(order_id, product_id, device_model_id, description, qty_ordered, qty_received, note)
    VALUES (@order_id, @product_id, NULL, NULL, @qty_ordered, 0, @note)
  `).run(input).lastInsertRowid);
}

export function insertPhoneItem(db: Db, input: { order_id: number; device_model_id: number; description: string; qty_ordered: number; note: string | null }): number {
  return Number(db.prepare(`
    INSERT INTO purchase_order_items(order_id, product_id, device_model_id, description, qty_ordered, qty_received, note)
    VALUES (@order_id, NULL, @device_model_id, @description, @qty_ordered, 0, @note)
  `).run(input).lastInsertRowid);
}

export function findProductItem(db: Db, orderId: number, productId: number): { id: number; qty_ordered: number } | undefined {
  return db.prepare("SELECT id, qty_ordered FROM purchase_order_items WHERE order_id = ? AND product_id = ?").get(orderId, productId) as { id: number; qty_ordered: number } | undefined;
}

export function findPhoneItem(db: Db, orderId: number, deviceModelId: number): { id: number; qty_ordered: number } | undefined {
  return db.prepare("SELECT id, qty_ordered FROM purchase_order_items WHERE order_id = ? AND device_model_id = ?").get(orderId, deviceModelId) as { id: number; qty_ordered: number } | undefined;
}

export function addToItemQty(db: Db, itemId: number, delta: number): void {
  db.prepare("UPDATE purchase_order_items SET qty_ordered = qty_ordered + ? WHERE id = ?").run(delta, itemId);
}

export function touchOrder(db: Db, orderId: number): void {
  db.prepare("UPDATE purchase_orders SET updated_at = datetime('now') WHERE id = ?").run(orderId);
}

export function getItem(db: Db, orderId: number, itemId: number): Record<string, unknown> | undefined {
  return db.prepare("SELECT * FROM purchase_order_items WHERE id = ? AND order_id = ?").get(itemId, orderId) as Record<string, unknown> | undefined;
}

export function updateOrder(db: Db, id: number, changes: { supplier_id?: number; note?: string | null }): void {
  const sets: string[] = ["updated_at = datetime('now')"];
  const params: Array<string | number | null> = [];
  if (changes.supplier_id !== undefined) { sets.push("supplier_id = ?"); params.push(changes.supplier_id); }
  if (changes.note !== undefined) { sets.push("note = ?"); params.push(changes.note); }
  params.push(id);
  db.prepare(`UPDATE purchase_orders SET ${sets.join(", ")} WHERE id = ?`).run(...params);
}

export function updateItem(db: Db, itemId: number, changes: { qty_ordered?: number; note?: string | null }): void {
  const sets: string[] = [];
  const params: Array<string | number | null> = [];
  if (changes.qty_ordered !== undefined) { sets.push("qty_ordered = ?"); params.push(changes.qty_ordered); }
  if (changes.note !== undefined) { sets.push("note = ?"); params.push(changes.note); }
  if (!sets.length) return;
  params.push(itemId);
  db.prepare(`UPDATE purchase_order_items SET ${sets.join(", ")} WHERE id = ?`).run(...params);
}

export function deleteItem(db: Db, itemId: number): void {
  db.prepare("DELETE FROM purchase_order_items WHERE id = ?").run(itemId);
}

export function countItems(db: Db, orderId: number): number {
  return (db.prepare("SELECT COUNT(*) AS count FROM purchase_order_items WHERE order_id = ?").get(orderId) as { count: number }).count;
}

export function cancelOrder(db: Db, id: number): void {
  db.prepare("UPDATE purchase_orders SET status='cancelled', closed_at=datetime('now'), updated_at=datetime('now') WHERE id = ?").run(id);
}

export function markConverted(db: Db, id: number): void {
  db.prepare("UPDATE purchase_orders SET status='converted', closed_at=datetime('now'), updated_at=datetime('now') WHERE id = ?").run(id);
}

export function setItemReceived(db: Db, itemId: number, qtyReceived: number): void {
  db.prepare("UPDATE purchase_order_items SET qty_received = ? WHERE id = ?").run(qtyReceived, itemId);
}

export function getOrderForUpdate(db: Db, id: number): Record<string, unknown> | undefined {
  // SQLite has no SELECT FOR UPDATE; transaction + single-writer model is enough.
  return getOrder(db, id);
}
