import type { Db } from "../db/index.js";
import type { Page } from "./inventoryRepository.js";

export type SupplierRow = {
  id: number;
  name: string;
  phone: string | null;
  address: string | null;
  business: string | null;
  notes: string | null;
  categories: string | null;
  is_active: number;
  updated_at: string | null;
  /** Read-only list metrics (piasters / Cairo day). Optional on older callers. */
  balance?: number;
  next_due_date?: string | null;
  is_overdue?: number;
  last_purchase_at?: string | null;
  unpaid_invoices_count?: number;
  has_phone_purchases?: number;
};
export type SupplierStatusFilter = "active" | "inactive" | "all";

const COLUMNS =
  "id, name, phone, address, business, notes, categories, is_active, updated_at";

export type SupplierNameRow = { id: number; name: string };

export function listActiveSupplierNames(db: Db, limit = 500): SupplierNameRow[] {
  const safeLimit = Math.max(1, Math.min(500, Math.floor(limit)));
  return db
    .prepare(
      `SELECT id, name FROM suppliers WHERE is_active = 1 ORDER BY name COLLATE NOCASE, id LIMIT ?`,
    )
    .all(safeLimit) as SupplierNameRow[];
}

export function listSuppliers(
  db: Db,
  input: {
    search: string;
    status: SupplierStatusFilter;
    category?: string;
    payableOnly?: boolean;
    today?: string;
  },
): SupplierRow[] {
  const where = [
    "(s.name LIKE @q OR IFNULL(s.phone, '') LIKE @q OR IFNULL(s.business, '') LIKE @q)",
  ];
  if (input.status === "active") where.push("s.is_active = 1");
  if (input.status === "inactive") where.push("s.is_active = 0");
  if (input.category)
    where.push(
      "instr(',' || IFNULL(s.categories, '') || ',', ',' || @category || ',') > 0",
    );
  if (input.payableOnly) where.push("COALESCE(debt.balance, 0) > 0");
  const params = {
    q: `%${input.search}%`,
    category: input.category ?? "",
    today: input.today ?? "9999-12-31",
  };
  // One statement computes every list metric; no per-row queries (no N+1).
  return db
    .prepare(
      `WITH debt AS (
         SELECT pi.supplier_id AS sid,
           COALESCE(SUM(pi.total
             - COALESCE((SELECT SUM(a.amount) FROM payment_allocations a
                         WHERE a.doc_type = 'purchase_invoice' AND a.doc_id = pi.id), 0)
             - COALESCE((SELECT SUM(pr.debt_reduction) FROM purchase_returns pr
                         WHERE pr.purchase_invoice_id = pi.id), 0)), 0) AS balance,
           SUM(CASE WHEN pi.status = 'posted' AND pi.total
             - COALESCE((SELECT SUM(a.amount) FROM payment_allocations a
                         WHERE a.doc_type = 'purchase_invoice' AND a.doc_id = pi.id), 0)
             - COALESCE((SELECT SUM(pr.debt_reduction) FROM purchase_returns pr
                         WHERE pr.purchase_invoice_id = pi.id), 0) > 0 THEN 1 ELSE 0 END) AS unpaid_count,
           MAX(CASE WHEN pi.kind = 'phones' THEN 1 ELSE 0 END) AS has_phone
         FROM purchase_invoices pi
         WHERE pi.status <> 'void'
         GROUP BY pi.supplier_id
       ),
       sched AS (
         SELECT supplier_id AS sid, MIN(due_date) AS next_due_date
         FROM supplier_payment_schedule
         WHERE status = 'scheduled'
         GROUP BY supplier_id
       ),
       last_buy AS (
         SELECT supplier_id AS sid, MAX(invoice_date) AS last_purchase_at
         FROM purchase_invoices
         WHERE status = 'posted'
         GROUP BY supplier_id
       )
       SELECT s.id, s.name, s.phone, s.address, s.business, s.notes, s.categories,
         s.is_active, s.updated_at,
         COALESCE(debt.balance, 0) AS balance,
         sched.next_due_date AS next_due_date,
         CASE WHEN sched.next_due_date IS NOT NULL AND sched.next_due_date < @today
              THEN 1 ELSE 0 END AS is_overdue,
         last_buy.last_purchase_at AS last_purchase_at,
         COALESCE(debt.unpaid_count, 0) AS unpaid_invoices_count,
         COALESCE(debt.has_phone, 0) AS has_phone_purchases
       FROM suppliers s
       LEFT JOIN debt ON debt.sid = s.id
       LEFT JOIN sched ON sched.sid = s.id
       LEFT JOIN last_buy ON last_buy.sid = s.id
       WHERE ${where.join(" AND ")}
       ORDER BY
         CASE WHEN sched.next_due_date IS NOT NULL AND sched.next_due_date < @today THEN 0 ELSE 1 END,
         COALESCE(debt.balance, 0) DESC,
         s.name COLLATE NOCASE, s.id
       LIMIT 200`,
    )
    .all(params) as SupplierRow[];
}

export function findSupplier(db: Db, id: number): SupplierRow | undefined {
  return db
    .prepare(`SELECT ${COLUMNS} FROM suppliers WHERE id = ?`)
    .get(id) as SupplierRow | undefined;
}

export function findSupplierByName(
  db: Db,
  name: string,
  excludeId = 0,
): { id: number } | undefined {
  return db
    .prepare("SELECT id FROM suppliers WHERE name = ? COLLATE NOCASE AND id != ?")
    .get(name, excludeId) as { id: number } | undefined;
}

export function insertSupplier(
  db: Db,
  input: {
    name: string;
    phone: string | null;
    address: string | null;
    business: string | null;
    notes: string | null;
    categories?: string | null;
  },
): number {
  return Number(
    db
      .prepare(
        "INSERT INTO suppliers(name, phone, address, business, notes, categories) VALUES (@name, @phone, @address, @business, @notes, @categories)",
      )
      .run({ ...input, categories: input.categories ?? null }).lastInsertRowid,
  );
}

export function updateSupplier(
  db: Db,
  id: number,
  input: {
    name: string;
    phone: string | null;
    address: string | null;
    business: string | null;
    notes: string | null;
    categories?: string | null;
  },
): void {
  db.prepare(
    "UPDATE suppliers SET name = @name, phone = @phone, address = @address, business = @business, notes = @notes, categories = @categories, updated_at = datetime('now') WHERE id = @id",
  ).run({ ...input, categories: input.categories ?? null, id });
}

export function setSupplierActive(db: Db, id: number, active: boolean): void {
  db.prepare(
    "UPDATE suppliers SET is_active = ?, updated_at = datetime('now') WHERE id = ?",
  ).run(active ? 1 : 0, id);
}

export type DateRange = { dateFrom?: string; dateTo?: string };
export type SupplierStats = {
  invoice_count: number;
  void_count: number;
  total_purchases: number;
  first_invoice_date: string | null;
  last_invoice_date: string | null;
};

function dateClause(range: DateRange, params: Record<string, unknown>): string {
  let sql = "";
  if (range.dateFrom) {
    sql += " AND pi.invoice_date >= @date_from";
    params.date_from = range.dateFrom;
  }
  if (range.dateTo) {
    sql += " AND pi.invoice_date <= @date_to";
    params.date_to = range.dateTo;
  }
  return sql;
}

export function supplierStats(
  db: Db,
  id: number,
  range: DateRange,
): SupplierStats {
  const params: Record<string, unknown> = { id };
  const dates = dateClause(range, params);
  return db
    .prepare(
      `SELECT
        COUNT(CASE WHEN pi.status = 'posted' THEN 1 END) AS invoice_count,
        COUNT(CASE WHEN pi.status = 'void' THEN 1 END) AS void_count,
        COALESCE(SUM(CASE WHEN pi.status = 'posted' THEN pi.total END), 0) AS total_purchases,
        MIN(CASE WHEN pi.status = 'posted' THEN pi.invoice_date END) AS first_invoice_date,
        MAX(CASE WHEN pi.status = 'posted' THEN pi.invoice_date END) AS last_invoice_date
      FROM purchase_invoices pi
      WHERE pi.supplier_id = @id${dates}`,
    )
    .get(params) as SupplierStats;
}

export function listSupplierPurchases(
  db: Db,
  id: number,
  input: DateRange & {
    status: "posted" | "void" | "all";
    page: number;
    pageSize: number;
  },
): Page<Record<string, unknown>> {
  const params: Record<string, unknown> = { id };
  let filter = "pi.supplier_id = @id" + dateClause(input, params);
  if (input.status !== "all") {
    filter += " AND pi.status = @status";
    params.status = input.status;
  }
  const total = (
    db
      .prepare(
        `SELECT COUNT(*) AS count FROM purchase_invoices pi WHERE ${filter}`,
      )
      .get(params) as { count: number }
  ).count;
  const items = db
    .prepare(
      `SELECT pi.id, pi.number, pi.kind, pi.invoice_date, pi.subtotal, pi.tax, pi.total, pi.status
      FROM purchase_invoices pi WHERE ${filter}
      ORDER BY pi.invoice_date DESC, pi.id DESC LIMIT @limit OFFSET @offset`,
    )
    .all({
      ...params,
      limit: input.pageSize,
      offset: (input.page - 1) * input.pageSize,
    }) as Array<Record<string, unknown>>;
  return { items, page: input.page, page_size: input.pageSize, total };
}

export function listSupplierTopProducts(
  db: Db,
  id: number,
  input: DateRange & { limit: number },
): Array<Record<string, unknown>> {
  const params: Record<string, unknown> = { id };
  const dates = dateClause(input, params);
  return db
    .prepare(
      `WITH lines AS (
        SELECT it.product_id, p.name, it.qty, it.line_total, it.unit_cost,
          pi.invoice_date, pi.id AS invoice_id,
          ROW_NUMBER() OVER (
            PARTITION BY it.product_id
            ORDER BY pi.invoice_date DESC, pi.id DESC, it.id DESC
          ) AS rn
        FROM purchase_items it
          JOIN purchase_invoices pi ON pi.id = it.invoice_id
          JOIN products p ON p.id = it.product_id
        WHERE pi.supplier_id = @id AND pi.status = 'posted'${dates}
      )
      SELECT product_id, name,
        SUM(qty) AS total_qty,
        SUM(line_total) AS total_cost,
        COUNT(DISTINCT invoice_id) AS invoice_count,
        MAX(CASE WHEN rn = 1 THEN unit_cost END) AS last_unit_cost,
        MAX(invoice_date) AS last_invoice_date
      FROM lines GROUP BY product_id, name
      ORDER BY total_cost DESC, name LIMIT @limit`,
    )
    .all({ ...params, limit: input.limit }) as Array<Record<string, unknown>>;
}

export function listSupplierPhones(
  db: Db,
  id: number,
  input: { search: string; page: number; pageSize: number },
): Page<Record<string, unknown>> {
  const filter =
    "pi.supplier_id = @id AND (ph.imei LIKE @q OR ph.model LIKE @q OR ph.brand LIKE @q)";
  const params = { id, q: `%${input.search}%` };
  const total = (
    db
      .prepare(
        `SELECT COUNT(*) AS count
        FROM purchase_items it
          JOIN purchase_invoices pi ON pi.id = it.invoice_id
          JOIN phones ph ON ph.id = it.phone_id
        WHERE ${filter}`,
      )
      .get(params) as { count: number }
  ).count;
  const items = db
    .prepare(
      `SELECT ph.id AS phone_id, ph.brand, ph.model, ph.storage, ph.color, ph.imei, ph.status,
        it.unit_cost, pi.id AS invoice_id, pi.number AS invoice_number,
        pi.invoice_date, pi.status AS invoice_status
      FROM purchase_items it
        JOIN purchase_invoices pi ON pi.id = it.invoice_id
        JOIN phones ph ON ph.id = it.phone_id
      WHERE ${filter}
      ORDER BY pi.invoice_date DESC, pi.id DESC, ph.id DESC
      LIMIT @limit OFFSET @offset`,
    )
    .all({
      ...params,
      limit: input.pageSize,
      offset: (input.page - 1) * input.pageSize,
    }) as Array<Record<string, unknown>>;
  return { items, page: input.page, page_size: input.pageSize, total };
}
