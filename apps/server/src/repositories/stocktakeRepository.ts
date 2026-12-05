import type { Db } from "../db/index.js";

export type CountScope = "all" | "products" | "phones";

export interface CountRow {
  id: number;
  count_date: string;
  scope: CountScope;
  status: "open" | "completed" | "cancelled";
  notes: string | null;
  created_at: string;
  completed_at: string | null;
  counting_closed_at: string | null;
  cancelled_at: string | null;
  cancel_reason: string | null;
  shortage_cost: number;
  surplus_cost: number;
}

export interface ItemRow {
  id: number;
  count_id: number;
  product_id: number | null;
  phone_id: number | null;
  system_qty: number;
  counted_qty: number | null;
  counted_at: string | null;
  unit_cost: number | null;
  applied_delta: number | null;
  resolution: string | null;
}

export interface PhoneRow {
  id: number;
  brand: string;
  model: string;
  imei: string;
  imei2: string | null;
  condition: string;
  status: string;
  cost_price: number;
}

export interface ProductRow {
  id: number;
  name: string;
  barcode: string | null;
  sku: string | null;
  cost_price: number;
}

type Page<T> = { items: T[]; page: number; page_size: number; total: number };

const COUNT_COLUMNS = `id, count_date, scope, status, notes, created_at, completed_at,
  counting_closed_at, cancelled_at, cancel_reason, shortage_cost, surplus_cost`;

export function findCount(db: Db, id: number): CountRow | undefined {
  return db
    .prepare(`SELECT ${COUNT_COLUMNS} FROM stock_counts WHERE id = ?`)
    .get(id) as CountRow | undefined;
}

export function findOpenCount(db: Db): CountRow | undefined {
  return db
    .prepare(`SELECT ${COUNT_COLUMNS} FROM stock_counts WHERE status = 'open'`)
    .get() as CountRow | undefined;
}

export function listCounts(db: Db, page: number, pageSize: number): Page<CountRow> {
  const total = (db.prepare("SELECT COUNT(*) AS n FROM stock_counts").get() as { n: number }).n;
  const items = db
    .prepare(`SELECT ${COUNT_COLUMNS} FROM stock_counts ORDER BY id DESC LIMIT ? OFFSET ?`)
    .all(pageSize, (page - 1) * pageSize) as CountRow[];
  return { items, page, page_size: pageSize, total };
}

export function insertCount(
  db: Db,
  input: { count_date: string; scope: CountScope; notes: string | null; created_at: string },
): number {
  const result = db
    .prepare(
      "INSERT INTO stock_counts(count_date, scope, status, notes, created_at) VALUES (?, ?, 'open', ?, ?)",
    )
    .run(input.count_date, input.scope, input.notes, input.created_at);
  return Number(result.lastInsertRowid);
}

/** Every active product, plus inactive ones that still hold stock. Truth = SUM(stock_movements). */
export function snapshotProducts(db: Db, countId: number): number {
  return db
    .prepare(
      `WITH q AS (
         SELECT p.id AS id, p.is_active AS is_active,
                COALESCE((SELECT SUM(sm.qty_change) FROM stock_movements sm WHERE sm.product_id = p.id), 0) AS qty
         FROM products p
       )
       INSERT INTO stock_count_items(count_id, product_id, system_qty)
       SELECT ?, id, qty FROM q WHERE is_active = 1 OR qty <> 0`,
    )
    .run(countId).changes;
}

/** Phones physically expected in the shop: in stock or reserved. */
export function snapshotPhones(db: Db, countId: number): number {
  return db
    .prepare(
      `INSERT INTO stock_count_items(count_id, phone_id, system_qty)
       SELECT ?, id, 1 FROM phones WHERE status IN ('in_stock', 'reserved')`,
    )
    .run(countId).changes;
}

export function currentProductQty(db: Db, productId: number): number {
  return (
    db
      .prepare("SELECT COALESCE(SUM(qty_change), 0) AS n FROM stock_movements WHERE product_id = ?")
      .get(productId) as { n: number }
  ).n;
}

export function findProduct(db: Db, id: number): ProductRow | undefined {
  return db
    .prepare("SELECT id, name, barcode, sku, cost_price FROM products WHERE id = ?")
    .get(id) as ProductRow | undefined;
}

export function findPhoneByImei(db: Db, imei: string): PhoneRow | undefined {
  return db
    .prepare(
      `SELECT id, brand, model, imei, imei2, condition, status, cost_price
       FROM phones WHERE imei = ? OR imei2 = ? ORDER BY (imei = ?) DESC LIMIT 1`,
    )
    .get(imei, imei, imei) as PhoneRow | undefined;
}

export function findPhone(db: Db, id: number): PhoneRow | undefined {
  return db
    .prepare(
      "SELECT id, brand, model, imei, imei2, condition, status, cost_price FROM phones WHERE id = ?",
    )
    .get(id) as PhoneRow | undefined;
}

const ITEM_COLUMNS = `id, count_id, product_id, phone_id, system_qty, counted_qty, counted_at,
  unit_cost, applied_delta, resolution`;

export function findItem(db: Db, itemId: number): ItemRow | undefined {
  return db
    .prepare(`SELECT ${ITEM_COLUMNS} FROM stock_count_items WHERE id = ?`)
    .get(itemId) as ItemRow | undefined;
}

export function findProductItem(db: Db, countId: number, productId: number): ItemRow | undefined {
  return db
    .prepare(`SELECT ${ITEM_COLUMNS} FROM stock_count_items WHERE count_id = ? AND product_id = ?`)
    .get(countId, productId) as ItemRow | undefined;
}

export function findPhoneItem(db: Db, countId: number, phoneId: number): ItemRow | undefined {
  return db
    .prepare(`SELECT ${ITEM_COLUMNS} FROM stock_count_items WHERE count_id = ? AND phone_id = ?`)
    .get(countId, phoneId) as ItemRow | undefined;
}

export function allItems(db: Db, countId: number): ItemRow[] {
  return db
    .prepare(`SELECT ${ITEM_COLUMNS} FROM stock_count_items WHERE count_id = ? ORDER BY id`)
    .all(countId) as ItemRow[];
}

export function setCounted(db: Db, itemId: number, qty: number, at: string): void {
  db.prepare("UPDATE stock_count_items SET counted_qty = ?, counted_at = ? WHERE id = ?").run(
    qty,
    at,
    itemId,
  );
}

export function insertPhoneAnomaly(db: Db, countId: number, phoneId: number, at: string): void {
  db.prepare(
    `INSERT INTO stock_count_items(count_id, phone_id, system_qty, counted_qty, counted_at)
     VALUES (?, ?, 0, 1, ?)`,
  ).run(countId, phoneId, at);
}

export function insertUnknown(db: Db, countId: number, imei: string, at: string): boolean {
  return (
    db
      .prepare("INSERT OR IGNORE INTO stock_count_unknowns(count_id, imei, at) VALUES (?, ?, ?)")
      .run(countId, imei, at).changes > 0
  );
}

export function listUnknowns(db: Db, countId: number): Array<{ id: number; imei: string; at: string }> {
  return db
    .prepare("SELECT id, imei, at FROM stock_count_unknowns WHERE count_id = ? ORDER BY id")
    .all(countId) as Array<{ id: number; imei: string; at: string }>;
}

export function countUnknowns(db: Db, countId: number): number {
  return (
    db.prepare("SELECT COUNT(*) AS n FROM stock_count_unknowns WHERE count_id = ?").get(countId) as {
      n: number;
    }
  ).n;
}

/** Closing the count: a phone that was never scanned is counted as not found (0). */
export function zeroUnscannedPhones(db: Db, countId: number): number {
  return db
    .prepare(
      `UPDATE stock_count_items SET counted_qty = 0
       WHERE count_id = ? AND phone_id IS NOT NULL AND counted_qty IS NULL`,
    )
    .run(countId).changes;
}

/** Reopening: undo only the automatic zeros (a scanned phone always has counted_at). */
export function clearAutoZeroPhones(db: Db, countId: number): number {
  return db
    .prepare(
      `UPDATE stock_count_items SET counted_qty = NULL
       WHERE count_id = ? AND phone_id IS NOT NULL AND counted_qty = 0 AND counted_at IS NULL`,
    )
    .run(countId).changes;
}

export function setClosedAt(db: Db, countId: number, at: string | null): void {
  db.prepare("UPDATE stock_counts SET counting_closed_at = ? WHERE id = ?").run(at, countId);
}

export function setItemResult(
  db: Db,
  itemId: number,
  result: { resolution: string; applied_delta?: number | null; unit_cost?: number | null },
): void {
  db.prepare(
    "UPDATE stock_count_items SET resolution = ?, applied_delta = ?, unit_cost = ? WHERE id = ?",
  ).run(result.resolution, result.applied_delta ?? null, result.unit_cost ?? null, itemId);
}

export function completeCount(
  db: Db,
  countId: number,
  input: { completed_at: string; shortage_cost: number; surplus_cost: number },
): void {
  db.prepare(
    `UPDATE stock_counts SET status = 'completed', completed_at = ?, shortage_cost = ?, surplus_cost = ?
     WHERE id = ?`,
  ).run(input.completed_at, input.shortage_cost, input.surplus_cost, countId);
}

export function cancelCount(db: Db, countId: number, at: string, reason: string | null): void {
  db.prepare(
    "UPDATE stock_counts SET status = 'cancelled', cancelled_at = ?, cancel_reason = ? WHERE id = ?",
  ).run(at, reason, countId);
}

export function insertStockMovement(
  db: Db,
  input: { product_id: number; qty_change: number; count_id: number; unit_cost: number; at: string },
): void {
  db.prepare(
    `INSERT INTO stock_movements(product_id, qty_change, reason, ref_type, ref_id, unit_cost, at)
     VALUES (?, ?, 'stocktake', 'stock_count', ?, ?, ?)`,
  ).run(input.product_id, input.qty_change, input.count_id, input.unit_cost, input.at);
}

/** products.qty is only a cached projection of the movements; refresh it in the same transaction. */
export function syncProductProjection(db: Db, productId: number): void {
  db.prepare(
    `UPDATE products SET qty = (
       SELECT COALESCE(SUM(qty_change), 0) FROM stock_movements WHERE product_id = ?
     ) WHERE id = ?`,
  ).run(productId, productId);
}

export function markPhoneMissing(db: Db, phoneId: number): boolean {
  return (
    db
      .prepare(
        "UPDATE phones SET status = 'missing' WHERE id = ? AND status IN ('in_stock', 'reserved')",
      )
      .run(phoneId).changes === 1
  );
}

export interface SummaryRow {
  products_total: number;
  products_counted: number;
  products_with_difference: number;
  phones_total: number;
  phones_found: number;
  phones_not_found: number;
  phones_anomalies: number;
}

export function summarize(db: Db, countId: number): SummaryRow {
  const row = db
    .prepare(
      `SELECT
         COALESCE(SUM(product_id IS NOT NULL), 0) AS products_total,
         COALESCE(SUM(product_id IS NOT NULL AND counted_qty IS NOT NULL), 0) AS products_counted,
         COALESCE(SUM(product_id IS NOT NULL AND counted_qty IS NOT NULL AND counted_qty <> system_qty), 0)
           AS products_with_difference,
         COALESCE(SUM(phone_id IS NOT NULL AND system_qty = 1), 0) AS phones_total,
         COALESCE(SUM(phone_id IS NOT NULL AND system_qty = 1 AND counted_qty = 1), 0) AS phones_found,
         COALESCE(SUM(phone_id IS NOT NULL AND system_qty = 1 AND counted_qty = 0), 0) AS phones_not_found,
         COALESCE(SUM(phone_id IS NOT NULL AND system_qty = 0), 0) AS phones_anomalies
       FROM stock_count_items WHERE count_id = ?`,
    )
    .get(countId) as SummaryRow;
  return row;
}

export interface ItemFilter {
  kind?: "products" | "phones" | undefined;
  state: "all" | "uncounted" | "counted" | "differences";
  q?: string | undefined;
  page: number;
  pageSize: number;
}

function likePattern(q: string): string {
  return `%${q.replace(/[\\%_]/g, (m) => `\\${m}`)}%`;
}

/** Items for the counting screen. Cost columns are deliberately not selected here. */
export function listItems(
  db: Db,
  countId: number,
  filter: ItemFilter,
): Page<Record<string, unknown>> {
  const where: string[] = ["i.count_id = ?"];
  const params: Array<string | number> = [countId];
  if (filter.kind === "products") where.push("i.product_id IS NOT NULL");
  if (filter.kind === "phones") where.push("i.phone_id IS NOT NULL");
  if (filter.state === "uncounted") where.push("i.counted_qty IS NULL");
  if (filter.state === "counted") where.push("i.counted_qty IS NOT NULL");
  if (filter.state === "differences")
    where.push("i.counted_qty IS NOT NULL AND i.counted_qty <> i.system_qty");
  if (filter.q) {
    const like = likePattern(filter.q);
    where.push(
      `(p.name LIKE ? ESCAPE '\\' OR p.barcode LIKE ? ESCAPE '\\' OR p.sku LIKE ? ESCAPE '\\'
        OR ph.brand || ' ' || ph.model LIKE ? ESCAPE '\\' OR ph.imei LIKE ? ESCAPE '\\' OR ph.imei2 LIKE ? ESCAPE '\\')`,
    );
    params.push(like, like, like, like, like, like);
  }
  const from = `FROM stock_count_items i
    LEFT JOIN products p ON p.id = i.product_id
    LEFT JOIN phones ph ON ph.id = i.phone_id
    WHERE ${where.join(" AND ")}`;
  const total = (db.prepare(`SELECT COUNT(*) AS n ${from}`).get(...params) as { n: number }).n;
  const items = db
    .prepare(
      `SELECT i.id, i.product_id, i.phone_id, i.system_qty, i.counted_qty, i.difference, i.counted_at,
              i.resolution, i.applied_delta,
              p.name AS product_name, p.barcode AS product_barcode, p.sku AS product_sku,
              ph.brand AS phone_brand, ph.model AS phone_model, ph.imei AS phone_imei,
              ph.status AS phone_status, ph.condition AS phone_condition
       ${from} ORDER BY i.id LIMIT ? OFFSET ?`,
    )
    .all(...params, filter.pageSize, (filter.page - 1) * filter.pageSize) as Array<
    Record<string, unknown>
  >;
  return { items, page: filter.page, page_size: filter.pageSize, total };
}
