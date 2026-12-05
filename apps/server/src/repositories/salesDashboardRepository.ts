import type { Db } from "../db/index.js";
import { likePattern, LIKE_ESCAPE, numericSearch } from "../search.js";
import type { Page } from "./inventoryRepository.js";
import { returnItemCostSql } from "./returnCostSql.js";

export interface DashboardScope {
  /** Set only for a non-owner session: today's own invoices/cards. */
  staffUserId?: number | null;
  today?: string;
}

export interface SalesListInput extends DashboardScope {
  search: string;
  dateFrom?: string;
  dateTo?: string;
  kind?: "products" | "phones" | "mixed";
  categoryId?: number;
  hasPhone?: boolean;
  paymentMethod?: string;
  sellerId?: number;
  paymentStatus?: "paid" | "partial" | "unpaid";
  returnFilter?: "all" | "none" | "has_return";
  page: number;
  pageSize: number;
}

type Row = Record<string, unknown>;

const RETURNED_QTY = `(SELECT COALESCE(SUM(sri.qty), 0) FROM sales_return_items sri
  JOIN sales_returns sr ON sr.id = sri.return_id
  LEFT JOIN sales_items ri ON ri.id = sri.sales_item_id
  WHERE COALESCE(ri.invoice_id, sr.sales_invoice_id) = si.id)`;
const RETURNED_TOTAL = `(SELECT COALESCE(SUM(sri.line_total), 0) FROM sales_return_items sri
  JOIN sales_returns sr ON sr.id = sri.return_id
  LEFT JOIN sales_items ri ON ri.id = sri.sales_item_id
  WHERE COALESCE(ri.invoice_id, sr.sales_invoice_id) = si.id)`;
const SOLD_QTY = `(SELECT COALESCE(SUM(qty), 0) FROM sales_items WHERE invoice_id = si.id)`;
/**
 * Actual money attached to a sale: at-invoice cash rows plus later allocations.
 * A transaction is counted once — allocation rows backfilled by migration 0015 point at the
 * original sale transaction, and must not double it. Later payments count their allocated
 * amount (one transaction may settle several invoices).
 */
const PAYMENT_ROWS = `(SELECT t.id AS tx_id, a.code AS account_code, t.amount AS amount
   FROM transactions t JOIN accounts a ON a.id = t.account_id
   WHERE t.ref_type = 'sales_invoice' AND t.ref_id = si.id
     AND t.kind = 'sale' AND t.direction = 'in' AND t.reverses_id IS NULL
   UNION ALL
   SELECT al.transaction_id AS tx_id, a.code AS account_code, al.amount AS amount
   FROM payment_allocations al
   JOIN transactions t ON t.id = al.transaction_id
   JOIN accounts a ON a.id = t.account_id
   WHERE al.doc_type = 'sales_invoice' AND al.doc_id = si.id
     AND t.reverses_id IS NULL
     AND NOT (t.ref_type = 'sales_invoice' AND t.ref_id = si.id)
     AND NOT EXISTS (SELECT 1 FROM payment_allocations prev
        WHERE prev.doc_type = al.doc_type AND prev.doc_id = al.doc_id
          AND prev.transaction_id = al.transaction_id AND prev.id < al.id))`;
const PAID = `(SELECT COALESCE(SUM(amount), 0) FROM ${PAYMENT_ROWS})`;
const DEBT_REDUCTION = `(SELECT COALESCE(SUM(sr.debt_reduction), 0) FROM sales_returns sr
  WHERE sr.sales_invoice_id = si.id)`;
/** The same derived remaining used by the service, so list filters and cards cannot disagree. */
const REMAINING = `MAX(0, si.total - ${PAID} - ${DEBT_REDUCTION})`;
/** Physical cash methods use the same deduplicated payment rows as PAID. */
const PAY_METHODS = `(SELECT COALESCE(GROUP_CONCAT(p.account_code || ':' || p.amount), '')
  FROM (SELECT account_code, amount FROM ${PAYMENT_ROWS} ORDER BY tx_id) p)`;
const KINDS = `(SELECT CASE WHEN COUNT(DISTINCT CASE WHEN item.product_id IS NOT NULL THEN 'p' ELSE 'h' END) > 1
                       THEN 'mixed'
                       WHEN MAX(CASE WHEN item.product_id IS NOT NULL THEN 1 ELSE 0 END) = 1 THEN 'products'
                       ELSE 'phones' END
                FROM sales_items item WHERE item.invoice_id = si.id)`;
/** cost_total is the exact line cost; older rows fall back to qty × unit_cost. */
const LINE_COST = `COALESCE(item.cost_total, item.qty * item.unit_cost)`;
const PRODUCT_COST = `(SELECT COALESCE(SUM(${LINE_COST}), 0) FROM sales_items item
  WHERE item.invoice_id = si.id AND item.product_id IS NOT NULL)`;
const PHONE_COST = `(SELECT COALESCE(SUM(${LINE_COST}), 0) FROM sales_items item
  WHERE item.invoice_id = si.id AND item.phone_id IS NOT NULL)`;
/** Healthy returns only: damaged pieces stay a cost, so their cost is not credited back. */
const RETURNED_COST = `(SELECT COALESCE(SUM(${returnItemCostSql({
  saleItem: "ri",
  returnItem: "sri",
  returnDoc: "sr",
})}), 0)
  FROM sales_return_items sri
  LEFT JOIN sales_items ri ON ri.id = sri.sales_item_id
  JOIN sales_returns sr ON sr.id = sri.return_id
  WHERE COALESCE(ri.invoice_id, sr.sales_invoice_id) = si.id AND sri.restock = 1)`;
/** Same allocation inside the month card subqueries (aliases: sale item si, return sri/sr). */
const RETURN_ITEM_COST = returnItemCostSql({
  saleItem: "si",
  returnItem: "sri",
  returnDoc: "sr",
});

function listFilter(
  input: SalesListInput,
  searchMode: "auto" | "number" = "auto",
): { where: string; params: Array<string | number> } {
  const clauses: string[] = [];
  const params: Array<string | number> = [];
  const search = input.search.trim();
  const number = numericSearch(search);
  if (search && number !== undefined && searchMode === "number") {
    clauses.push("si.number = ?");
    params.push(number);
  } else if (search) {
    const like = likePattern(search);
    clauses.push(`(c.name LIKE ?${LIKE_ESCAPE} OR c.phone LIKE ?${LIKE_ESCAPE}
      OR EXISTS (SELECT 1 FROM sales_items li JOIN phones ph ON ph.id = li.phone_id
                 WHERE li.invoice_id = si.id AND ph.imei LIKE ?${LIKE_ESCAPE}))`);
    params.push(like, like, like);
  }
  if (input.dateFrom !== undefined) {
    clauses.push("si.invoice_date >= ?");
    params.push(input.dateFrom);
  }
  if (input.dateTo !== undefined) {
    clauses.push("si.invoice_date <= ?");
    params.push(input.dateTo);
  }
  if (input.kind !== undefined) {
    clauses.push(`${KINDS} = ?`);
    params.push(input.kind);
  }
  if (input.categoryId !== undefined) {
    clauses.push(`EXISTS (SELECT 1 FROM sales_items ci JOIN products cp ON cp.id = ci.product_id
      WHERE ci.invoice_id = si.id AND cp.category_id = ?)`);
    params.push(input.categoryId);
  }
  if (input.hasPhone) {
    clauses.push("EXISTS (SELECT 1 FROM sales_items pi WHERE pi.invoice_id = si.id AND pi.phone_id IS NOT NULL)");
  }
  if (input.paymentMethod !== undefined) {
    // Same two sources as the payment column: at-invoice transactions and later
    // payment_allocations. Mixed payments match every method used; dedup is irrelevant here.
    clauses.push(`(EXISTS (SELECT 1 FROM transactions mt JOIN accounts ma ON ma.id = mt.account_id
        WHERE mt.ref_type = 'sales_invoice' AND mt.ref_id = si.id
          AND mt.kind = 'sale' AND mt.direction = 'in' AND mt.reverses_id IS NULL
          AND ma.code = ?)
      OR EXISTS (SELECT 1 FROM payment_allocations al
        JOIN transactions mt ON mt.id = al.transaction_id
        JOIN accounts ma ON ma.id = mt.account_id
        WHERE al.doc_type = 'sales_invoice' AND al.doc_id = si.id
          AND mt.reverses_id IS NULL AND ma.code = ?))`);
    params.push(input.paymentMethod, input.paymentMethod);
  }
  if (input.sellerId !== undefined) {
    clauses.push("si.created_by = ?");
    params.push(input.sellerId);
  }
  if (input.paymentStatus === "paid") {
    clauses.push(`${REMAINING} = 0`);
  } else if (input.paymentStatus === "partial") {
    clauses.push(`${REMAINING} > 0 AND ${REMAINING} < si.total`);
  } else if (input.paymentStatus === "unpaid") {
    clauses.push(`${REMAINING} = si.total`);
  }
  if (input.returnFilter === "has_return") clauses.push(`${RETURNED_QTY} > 0`);
  if (input.returnFilter === "none") clauses.push(`${RETURNED_QTY} = 0`);
  if (input.staffUserId !== undefined && input.staffUserId !== null) {
    // Read-only staff scope: own invoices, today only (Cairo), regardless of date filters.
    clauses.push("si.created_by = ?", "si.invoice_date = ?");
    params.push(input.staffUserId, input.today ?? "");
  }
  return { where: clauses.length ? clauses.join(" AND ") : "1 = 1", params };
}

/** All displayed fields — money, payments, seller, items and profit — come from this one query. */
export function listSalesDashboard(
  db: Db,
  input: SalesListInput,
): Page<Row> {
  const search = input.search.trim();
  const number = numericSearch(search);
  let filter = listFilter(input);
  if (search && number !== undefined) {
    // Exact number lookup stays indexed. If the digits are an IMEI or a
    // customer phone instead, fall back to the original text search.
    const exact = listFilter(input, "number");
    const found = db
      .prepare(`SELECT 1 AS found FROM sales_invoices si
        LEFT JOIN customers c ON c.id = si.customer_id
        WHERE ${exact.where} LIMIT 1`)
      .get(...exact.params);
    if (found) filter = exact;
  }
  const { where, params } = filter;
  const total = (
    db
      .prepare(`SELECT COUNT(*) AS count FROM sales_invoices si
        LEFT JOIN customers c ON c.id = si.customer_id WHERE ${where}`)
      .get(...params) as { count: number }
  ).count;
  const items = db
    .prepare(
      `SELECT si.id, si.number, si.kind, si.invoice_date, si.created_at, si.status,
         si.total, c.name AS customer_name, c.phone AS customer_phone,
         u.name AS seller_name, si.created_by AS seller_id,
         ${KINDS} AS sale_kind,
         ${RETURNED_QTY} AS returned_qty,
         ${RETURNED_TOTAL} AS returned_total,
         CASE WHEN ${RETURNED_QTY} = 0 THEN 'none'
              WHEN ${RETURNED_QTY} >= ${SOLD_QTY} THEN 'full' ELSE 'partial' END AS return_status,
         (SELECT COUNT(*) FROM sales_items ic WHERE ic.invoice_id = si.id) AS item_count,
         ${PAID} AS paid,
         ${DEBT_REDUCTION} AS returned_debt,
         ${REMAINING} AS remaining,
          ${PAY_METHODS} AS payment_methods,
         ${RETURNED_COST} AS returned_cost,
         ${PHONE_COST} AS phone_cost,
         ${PRODUCT_COST} AS product_cost
       FROM sales_invoices si
       LEFT JOIN customers c ON c.id = si.customer_id
       LEFT JOIN users u ON u.id = si.created_by
       WHERE ${where}
       ORDER BY si.invoice_date DESC, si.id DESC
       LIMIT ? OFFSET ?`,
    )
    .all(...params, input.pageSize, (input.page - 1) * input.pageSize) as Row[];
  return { items, page: input.page, page_size: input.pageSize, total };
}

export function listSaleReturnsDashboard(
  db: Db,
  input: { search: string; dateFrom?: string; dateTo?: string; page: number; pageSize: number } & DashboardScope,
): Page<Row> {
  const search = input.search.trim();
  const number = numericSearch(search);
  const where: string[] = !search
    ? []
    : number === undefined
      ? ["0 = 1"]
      : ["sr.number = ?"];
  const params: Array<string | number> = !search || number === undefined ? [] : [number];
  if (input.dateFrom !== undefined) {
    where.push("sr.return_date >= ?");
    params.push(input.dateFrom);
  }
  if (input.dateTo !== undefined) {
    where.push("sr.return_date <= ?");
    params.push(input.dateTo);
  }
  if (input.staffUserId !== undefined && input.staffUserId !== null) {
    where.push("sr.created_by = ?", "sr.return_date = ?");
    params.push(input.staffUserId, input.today ?? "");
  }
  const filter = where.length ? where.join(" AND ") : "1 = 1";
  const total = (
    db.prepare(`SELECT COUNT(*) AS count FROM sales_returns sr WHERE ${filter}`).get(...params) as {
      count: number;
    }
  ).count;
  const items = db
    .prepare(
      `SELECT sr.id, sr.number, sr.return_date, sr.total_refund, sr.reason,
         si.number AS invoice_number, c.name AS customer_name,
         u.name AS recorded_by,
         (SELECT COALESCE(GROUP_CONCAT(a.code || ':' || t.amount), '')
            FROM transactions t JOIN accounts a ON a.id = t.account_id
           WHERE t.ref_type = 'sales_return' AND t.ref_id = sr.id) AS refund_methods
       FROM sales_returns sr
       LEFT JOIN sales_invoices si ON si.id = sr.sales_invoice_id
       LEFT JOIN customers c ON c.id = sr.customer_id
       LEFT JOIN users u ON u.id = sr.created_by
       WHERE ${filter}
       ORDER BY sr.return_date DESC, sr.id DESC LIMIT ? OFFSET ?`,
    )
    .all(...params, input.pageSize, (input.page - 1) * input.pageSize) as Row[];
  return { items, page: input.page, page_size: input.pageSize, total };
}

/**
 * One row for the shared invoice-detail dialog. It reuses the exact same derived
 * expressions as the dashboard list, so the modal and the table never disagree.
 */
export function saleDetailRow(db: Db, id: number): Row | undefined {
  return db
    .prepare(
      `SELECT si.id, si.number, si.kind, si.invoice_date, si.created_at, si.status,
         si.subtotal, si.tax_rate_bp, si.tax, si.total,
         c.name AS customer_name, c.phone AS customer_phone,
         u.name AS seller_name, si.created_by AS seller_id,
         ${KINDS} AS sale_kind,
         ${RETURNED_QTY} AS returned_qty,
         ${RETURNED_TOTAL} AS returned_total,
         CASE WHEN ${RETURNED_QTY} = 0 THEN 'none'
              WHEN ${RETURNED_QTY} >= ${SOLD_QTY} THEN 'full' ELSE 'partial' END AS return_status,
         ${PAID} AS paid,
         ${DEBT_REDUCTION} AS returned_debt,
         ${REMAINING} AS remaining,
          ${PAY_METHODS} AS payment_methods,
         ${RETURNED_COST} AS returned_cost,
         ${PHONE_COST} AS phone_cost,
         ${PRODUCT_COST} AS product_cost
       FROM sales_invoices si
       LEFT JOIN customers c ON c.id = si.customer_id
       LEFT JOIN users u ON u.id = si.created_by
       WHERE si.id = ?`,
    )
    .get(id) as Row | undefined;
}

/** Returns posted against one invoice, shown inside the same detail dialog. */
export function saleReturnsForInvoice(db: Db, id: number): Row[] {
  return db
    .prepare(
      `SELECT sr.id, sr.number, sr.return_date, sr.total_refund
       FROM sales_returns sr WHERE sr.sales_invoice_id = ? ORDER BY sr.id`,
    )
    .all(id) as Row[];
}

/** Cairo month boundaries are computed by the service, not the client. */
export function salesOverview(
  db: Db,
  from: string,
  to: string,
  today: string,
  scope: DashboardScope,
): Record<string, number> {
  const params = { from, to, today, staffId: scope.staffUserId ?? null };
  // "Today" is one Cairo calendar day for everyone; the month is a separate range.
  const staffFilter = "AND (@staffId IS NULL OR si.created_by = @staffId)";
  return db
    .prepare(
      `SELECT
        (SELECT COALESCE(SUM(si.total), 0) FROM sales_invoices si INDEXED BY idx_si_date_status_total
          WHERE si.invoice_date = @today AND si.status = 'posted' ${staffFilter}) AS day_sales,
        (SELECT COUNT(*) FROM sales_invoices si INDEXED BY idx_si_date_status_total
          WHERE si.invoice_date = @today AND si.status = 'posted' ${staffFilter}) AS day_count,
        (SELECT COALESCE(SUM(si.total), 0) FROM sales_invoices si INDEXED BY idx_si_date_status_total
          WHERE si.invoice_date >= @from AND si.invoice_date <= @to
            AND si.status = 'posted' ${staffFilter}) AS month_sales,
        (SELECT COALESCE(SUM(si.total
                - COALESCE((SELECT SUM(amount) FROM payment_allocations a WHERE a.doc_type = 'sales_invoice' AND a.doc_id = si.id), 0)
                - COALESCE((SELECT SUM(r.debt_reduction) FROM sales_returns r INDEXED BY idx_returns_invoice_reduction WHERE r.sales_invoice_id = si.id), 0)), 0)
           FROM sales_invoices si INDEXED BY idx_si_date_status_total
          WHERE si.invoice_date >= @from AND si.invoice_date <= @to
            AND si.status = 'posted'
            AND si.total
                - COALESCE((SELECT SUM(amount) FROM payment_allocations a WHERE a.doc_type = 'sales_invoice' AND a.doc_id = si.id), 0)
                - COALESCE((SELECT SUM(r.debt_reduction) FROM sales_returns r INDEXED BY idx_returns_invoice_reduction WHERE r.sales_invoice_id = si.id), 0) > 0
            ${staffFilter}) AS month_unpaid,
        (SELECT COALESCE(SUM(sr.total_refund), 0) FROM sales_returns sr
          WHERE sr.return_date >= @from AND sr.return_date <= @to
            AND (@staffId IS NULL OR sr.created_by = @staffId)) AS month_returns,
        (SELECT COALESCE(SUM(${RETURN_ITEM_COST}), 0) FROM sales_return_items sri
          JOIN sales_returns sr ON sr.id = sri.return_id
          LEFT JOIN sales_items si ON si.id = sri.sales_item_id
          WHERE sr.return_date >= @from AND sr.return_date <= @to
            AND sri.restock = 1
            AND (@staffId IS NULL OR sr.created_by = @staffId)) AS month_return_cost,
        (SELECT COALESCE(SUM(si.total
                - (SELECT COALESCE(SUM(amount), 0) FROM ${PAYMENT_ROWS})
                - (SELECT COALESCE(SUM(r.debt_reduction), 0) FROM sales_returns r
                    INDEXED BY idx_returns_invoice_reduction
                   WHERE r.sales_invoice_id = si.id)), 0)
           FROM sales_invoices si INDEXED BY idx_si_customer_status_total
          WHERE si.status = 'posted' AND si.customer_id IS NOT NULL ${staffFilter}) AS customer_due,
        (SELECT COALESCE(SUM(COALESCE(item.cost_total, item.qty * item.unit_cost)), 0)
           FROM sales_invoices si INDEXED BY idx_si_date_status_total
           LEFT JOIN sales_items item INDEXED BY idx_sitems_invoice_cost ON item.invoice_id = si.id
          WHERE si.invoice_date >= @from AND si.invoice_date <= @to
            AND si.status = 'posted' ${staffFilter}) AS month_cost
      `,
    )
    .get(params) as Record<string, number>;
}

export function listSellers(db: Db): Array<{ id: number; name: string }> {
  return db
    .prepare("SELECT id, name FROM users ORDER BY name")
    .all() as Array<{ id: number; name: string }>;
}
