import type { Db } from "../db/index.js";
import { returnItemCostSql } from "./returnCostSql.js";

/**
 * Sales report source: sales by invoice_date, returns by return_date, both compared as
 * YYYY-MM-DD text. Only posted invoices count; returns have no status column.
 * Definitions match salesDashboardRepository.salesOverview (si.total / sr.total_refund).
 */
export interface SalesReportDayRow {
  date: string;
  invoice_count: number;
  sales_total: number;
  returns_count: number;
  returns_total: number;
}

export interface SalesReportSummaryRow {
  invoice_count: number;
  sales_total: number;
  returns_count: number;
  returns_total: number;
}

export interface SalesReportRows {
  summary: SalesReportSummaryRow;
  days: SalesReportDayRow[];
}

export function salesReport(
  db: Db,
  from: string,
  to: string,
): SalesReportRows {
  const params = { from, to };
  const summary = db
    .prepare(
      `SELECT
        (SELECT COUNT(*) FROM sales_invoices si
          WHERE si.invoice_date >= @from AND si.invoice_date <= @to
            AND si.status = 'posted') AS invoice_count,
        (SELECT COALESCE(SUM(si.total), 0) FROM sales_invoices si
          WHERE si.invoice_date >= @from AND si.invoice_date <= @to
            AND si.status = 'posted') AS sales_total,
        (SELECT COUNT(*) FROM sales_returns sr
          WHERE sr.return_date >= @from AND sr.return_date <= @to) AS returns_count,
        (SELECT COALESCE(SUM(sr.total_refund), 0) FROM sales_returns sr
          WHERE sr.return_date >= @from AND sr.return_date <= @to) AS returns_total`,
    )
    .get(params) as SalesReportSummaryRow;

  // The day list is the union of sale days and return days, so a return in a month
  // other than its invoice's month still appears on its own return_date.
  const days = db
    .prepare(
      `WITH days(d) AS (
        SELECT si.invoice_date FROM sales_invoices si
          WHERE si.invoice_date >= @from AND si.invoice_date <= @to
            AND si.status = 'posted'
        UNION
        SELECT sr.return_date FROM sales_returns sr
          WHERE sr.return_date >= @from AND sr.return_date <= @to
      )
      SELECT dy.d AS date,
        (SELECT COUNT(*) FROM sales_invoices si
          WHERE si.invoice_date = dy.d AND si.status = 'posted') AS invoice_count,
        (SELECT COALESCE(SUM(si.total), 0) FROM sales_invoices si
          WHERE si.invoice_date = dy.d AND si.status = 'posted') AS sales_total,
        (SELECT COUNT(*) FROM sales_returns sr
          WHERE sr.return_date = dy.d) AS returns_count,
        (SELECT COALESCE(SUM(sr.total_refund), 0) FROM sales_returns sr
          WHERE sr.return_date = dy.d) AS returns_total
      FROM days dy ORDER BY dy.d`,
    )
    .all(params) as SalesReportDayRow[];

  return { summary, days };
}

export interface InventoryReportSummary {
  active_products: number;
  low_stock_products: number;
  out_of_stock_products: number;
  available_phones: number;
  products_lot_cost: number;
  products_unlotted_cost: number;
  phones_cost: number;
  total_cost: number;
}

export interface InventoryReportAlertRow {
  product_id: number;
  name: string;
  min_qty: number;
  current_qty: number;
  status: "low" | "out";
}

export interface InventoryReportLastCount {
  count_id: number;
  completed_at: string;
  shortage_cost: number;
  surplus_cost: number;
  missing_phones_count: number;
}

export function inventoryReportSummary(db: Db): InventoryReportSummary {
  const row = db
    .prepare(
      `WITH balances AS (
        SELECT p.id, p.is_active, p.cost_price, p.min_qty,
               COALESCE(SUM(sm.qty_change), 0) AS qty
        FROM products p
        LEFT JOIN stock_movements sm INDEXED BY idx_stockmov_product_qty
          ON sm.product_id = p.id
        GROUP BY p.id
      ),
      lot_totals AS (
        SELECT product_id,
               COALESCE(SUM(qty_remaining), 0) AS lot_qty,
               COALESCE(SUM(qty_remaining * unit_cost), 0) AS lot_cost
        FROM stock_lots
        WHERE qty_remaining > 0
        GROUP BY product_id
      ),
      valued AS (
        SELECT b.id, b.is_active, b.cost_price, b.min_qty, b.qty,
               COALESCE(l.lot_qty, 0) AS lot_qty,
               COALESCE(l.lot_cost, 0) AS lot_cost,
               MAX(0, b.qty - COALESCE(l.lot_qty, 0)) AS unlotted_qty
        FROM balances b
        LEFT JOIN lot_totals l ON l.product_id = b.id
      )
      SELECT
        COALESCE(SUM(CASE WHEN is_active = 1 THEN 1 ELSE 0 END), 0) AS active_products,
        COALESCE(SUM(CASE WHEN is_active = 1 AND qty > 0 AND qty <= min_qty THEN 1 ELSE 0 END), 0) AS low_stock_products,
        COALESCE(SUM(CASE WHEN is_active = 1 AND qty <= 0 THEN 1 ELSE 0 END), 0) AS out_of_stock_products,
        COALESCE(SUM(lot_cost), 0) AS products_lot_cost,
        COALESCE(SUM(unlotted_qty * cost_price), 0) AS products_unlotted_cost
      FROM valued
      WHERE is_active = 1 OR qty <> 0 OR lot_qty <> 0`,
    )
    .get() as {
    active_products: number;
    low_stock_products: number;
    out_of_stock_products: number;
    products_lot_cost: number;
    products_unlotted_cost: number;
  };

  const phones = db
    .prepare(
      `SELECT
        COALESCE(SUM(CASE WHEN status = 'in_stock' THEN 1 ELSE 0 END), 0) AS available_phones,
        COALESCE(SUM(CASE WHEN status = 'in_stock' THEN cost_price ELSE 0 END), 0) AS phones_cost
      FROM phones`,
    )
    .get() as { available_phones: number; phones_cost: number };

  const products_lot_cost = Number(row.products_lot_cost);
  const products_unlotted_cost = Number(row.products_unlotted_cost);
  const phones_cost = Number(phones.phones_cost);
  return {
    active_products: Number(row.active_products),
    low_stock_products: Number(row.low_stock_products),
    out_of_stock_products: Number(row.out_of_stock_products),
    available_phones: Number(phones.available_phones),
    products_lot_cost,
    products_unlotted_cost,
    phones_cost,
    total_cost: products_lot_cost + products_unlotted_cost + phones_cost,
  };
}

export function listInventoryReportAlerts(
  db: Db,
  page: number,
  pageSize: number,
): { items: InventoryReportAlertRow[]; page: number; page_size: number; total: number } {
  const totalRow = db
    .prepare(
      `WITH balances AS (
        SELECT p.id, p.min_qty, COALESCE(SUM(sm.qty_change), 0) AS qty
        FROM products p
        LEFT JOIN stock_movements sm INDEXED BY idx_stockmov_product_qty
          ON sm.product_id = p.id
        WHERE p.is_active = 1
        GROUP BY p.id
      )
      SELECT COUNT(*) AS n FROM balances WHERE qty <= min_qty`,
    )
    .get() as { n: number };

  const items = db
    .prepare(
      `WITH balances AS (
        SELECT p.id, p.name, p.min_qty, COALESCE(SUM(sm.qty_change), 0) AS qty
        FROM products p
        LEFT JOIN stock_movements sm INDEXED BY idx_stockmov_product_qty
          ON sm.product_id = p.id
        WHERE p.is_active = 1
        GROUP BY p.id
      )
      SELECT id AS product_id, name, min_qty, qty AS current_qty,
        CASE WHEN qty <= 0 THEN 'out' ELSE 'low' END AS status
      FROM balances
      WHERE qty <= min_qty
      ORDER BY CASE WHEN qty <= 0 THEN 0 ELSE 1 END, qty ASC, name COLLATE NOCASE, id
      LIMIT ? OFFSET ?`,
    )
    .all(pageSize, (page - 1) * pageSize) as InventoryReportAlertRow[];

  return { items, page, page_size: pageSize, total: Number(totalRow.n) };
}

export function lastCompletedStockCount(db: Db): InventoryReportLastCount | null {
  const row = db
    .prepare(
      `SELECT sc.id AS count_id, sc.completed_at, sc.shortage_cost, sc.surplus_cost,
        (SELECT COUNT(*) FROM stock_count_items i
          WHERE i.count_id = sc.id AND i.phone_id IS NOT NULL AND i.resolution = 'missing_marked')
          AS missing_phones_count
      FROM stock_counts sc
      WHERE sc.status = 'completed' AND sc.completed_at IS NOT NULL
      ORDER BY sc.completed_at DESC, sc.id DESC
      LIMIT 1`,
    )
    .get() as InventoryReportLastCount | undefined;
  if (!row) return null;
  return {
    count_id: Number(row.count_id),
    completed_at: String(row.completed_at),
    shortage_cost: Number(row.shortage_cost),
    surplus_cost: Number(row.surplus_cost),
    missing_phones_count: Number(row.missing_phones_count),
  };
}

/**
 * Profit report source. Same definitions as salesDashboardRepository.salesOverview:
 * sales (si.total, posted) by invoice_date, returns (sr.total_refund) by return_date.
 * Sale cost uses sales_items.cost_total (fallback qty × unit_cost). Return cost is
 * allocated from that exact cost only for healthy returns (restock = 1); damaged
 * returns (restock = 0) stay a cost and are reported separately as damaged_cost.
 * Tax is inside si.total / total_refund.
 */
export interface ProfitReportDayRow {
  date: string;
  sales_total: number;
  returns_total: number;
  sales_cost: number;
  return_cost: number;
  damaged_cost: number;
}

export interface ProfitReportSummaryRow {
  sales_total: number;
  returns_total: number;
  sales_cost: number;
  return_cost: number;
  damaged_cost: number;
}

export interface ProfitReportRows {
  summary: ProfitReportSummaryRow;
  days: ProfitReportDayRow[];
}

const RETURN_ITEM_COST = returnItemCostSql({
  saleItem: "si",
  returnItem: "sri",
  returnDoc: "sr",
});

export function profitReport(
  db: Db,
  from: string,
  to: string,
): ProfitReportRows {
  const params = { from, to };
  const summary = db
    .prepare(
      `SELECT
        (SELECT COALESCE(SUM(si.total), 0) FROM sales_invoices si
          WHERE si.invoice_date >= @from AND si.invoice_date <= @to
            AND si.status = 'posted') AS sales_total,
        (SELECT COALESCE(SUM(sr.total_refund), 0) FROM sales_returns sr
          WHERE sr.return_date >= @from AND sr.return_date <= @to) AS returns_total,
        (SELECT COALESCE(SUM(COALESCE(item.cost_total, item.qty * item.unit_cost)), 0)
           FROM sales_invoices si
           LEFT JOIN sales_items item ON item.invoice_id = si.id
          WHERE si.invoice_date >= @from AND si.invoice_date <= @to
            AND si.status = 'posted') AS sales_cost,
        (SELECT COALESCE(SUM(${RETURN_ITEM_COST}), 0)
           FROM sales_return_items sri
           JOIN sales_returns sr ON sr.id = sri.return_id
           LEFT JOIN sales_items si ON si.id = sri.sales_item_id
          WHERE sr.return_date >= @from AND sr.return_date <= @to
            AND sri.restock = 1) AS return_cost,
        (SELECT COALESCE(SUM(${RETURN_ITEM_COST}), 0)
           FROM sales_return_items sri
           JOIN sales_returns sr ON sr.id = sri.return_id
           LEFT JOIN sales_items si ON si.id = sri.sales_item_id
          WHERE sr.return_date >= @from AND sr.return_date <= @to
            AND sri.restock = 0) AS damaged_cost`,
    )
    .get(params) as ProfitReportSummaryRow;

  const days = db
    .prepare(
      `WITH days(d) AS (
        SELECT si.invoice_date FROM sales_invoices si
          WHERE si.invoice_date >= @from AND si.invoice_date <= @to
            AND si.status = 'posted'
        UNION
        SELECT sr.return_date FROM sales_returns sr
          WHERE sr.return_date >= @from AND sr.return_date <= @to
      )
      SELECT dy.d AS date,
        (SELECT COALESCE(SUM(si.total), 0) FROM sales_invoices si
          WHERE si.invoice_date = dy.d AND si.status = 'posted') AS sales_total,
        (SELECT COALESCE(SUM(sr.total_refund), 0) FROM sales_returns sr
          WHERE sr.return_date = dy.d) AS returns_total,
        (SELECT COALESCE(SUM(COALESCE(item.cost_total, item.qty * item.unit_cost)), 0)
           FROM sales_invoices si
           LEFT JOIN sales_items item ON item.invoice_id = si.id
          WHERE si.invoice_date = dy.d AND si.status = 'posted') AS sales_cost,
        (SELECT COALESCE(SUM(${RETURN_ITEM_COST}), 0)
           FROM sales_return_items sri
           JOIN sales_returns sr ON sr.id = sri.return_id
           LEFT JOIN sales_items si ON si.id = sri.sales_item_id
          WHERE sr.return_date = dy.d
            AND sri.restock = 1) AS return_cost,
        (SELECT COALESCE(SUM(${RETURN_ITEM_COST}), 0)
           FROM sales_return_items sri
           JOIN sales_returns sr ON sr.id = sri.return_id
           LEFT JOIN sales_items si ON si.id = sri.sales_item_id
          WHERE sr.return_date = dy.d
            AND sri.restock = 0) AS damaged_cost
      FROM days dy ORDER BY dy.d`,
    )
    .all(params) as ProfitReportDayRow[];

  return { summary, days };
}

/**
 * Purchases report source: invoices by invoice_date (posted only), returns by
 * return_date, both compared as YYYY-MM-DD text. Purchase returns have no status
 * column. Definitions match purchasesRepository.purchaseOverview
 * (total / total_refund), so the page cards and this report agree.
 */
export interface PurchasesReportDayRow {
  date: string;
  invoice_count: number;
  purchases_total: number;
  returns_count: number;
  returns_total: number;
}

export interface PurchasesReportSummaryRow {
  invoice_count: number;
  purchases_total: number;
  returns_count: number;
  returns_total: number;
}

export interface PurchasesReportSupplierRow {
  supplier_id: number | null;
  supplier_name: string | null;
  invoice_count: number;
  purchases_total: number;
  returns_count: number;
  returns_total: number;
}

export interface PurchasesReportRows {
  summary: PurchasesReportSummaryRow;
  days: PurchasesReportDayRow[];
  suppliers: PurchasesReportSupplierRow[];
}

export function purchasesReport(
  db: Db,
  from: string,
  to: string,
): PurchasesReportRows {
  const params = { from, to };
  const summary = db
    .prepare(
      `SELECT
        (SELECT COUNT(*) FROM purchase_invoices pi
          WHERE pi.invoice_date >= @from AND pi.invoice_date <= @to
            AND pi.status = 'posted') AS invoice_count,
        (SELECT COALESCE(SUM(pi.total), 0) FROM purchase_invoices pi
          WHERE pi.invoice_date >= @from AND pi.invoice_date <= @to
            AND pi.status = 'posted') AS purchases_total,
        (SELECT COUNT(*) FROM purchase_returns pr
          WHERE pr.return_date >= @from AND pr.return_date <= @to) AS returns_count,
        (SELECT COALESCE(SUM(pr.total_refund), 0) FROM purchase_returns pr
          WHERE pr.return_date >= @from AND pr.return_date <= @to) AS returns_total`,
    )
    .get(params) as PurchasesReportSummaryRow;

  // Union of purchase days and return days: a return recorded in another month than
  // its invoice still appears on its own return_date.
  const days = db
    .prepare(
      `WITH days(d) AS (
        SELECT pi.invoice_date FROM purchase_invoices pi
          WHERE pi.invoice_date >= @from AND pi.invoice_date <= @to
            AND pi.status = 'posted'
        UNION
        SELECT pr.return_date FROM purchase_returns pr
          WHERE pr.return_date >= @from AND pr.return_date <= @to
      )
      SELECT dy.d AS date,
        (SELECT COUNT(*) FROM purchase_invoices pi
          WHERE pi.invoice_date = dy.d AND pi.status = 'posted') AS invoice_count,
        (SELECT COALESCE(SUM(pi.total), 0) FROM purchase_invoices pi
          WHERE pi.invoice_date = dy.d AND pi.status = 'posted') AS purchases_total,
        (SELECT COUNT(*) FROM purchase_returns pr
          WHERE pr.return_date = dy.d) AS returns_count,
        (SELECT COALESCE(SUM(pr.total_refund), 0) FROM purchase_returns pr
          WHERE pr.return_date = dy.d) AS returns_total
      FROM days dy ORDER BY dy.d`,
    )
    .all(params) as PurchasesReportDayRow[];

  // One row per supplier; supplier_id NULL is the "individuals" bucket (purchases from
  // individuals carry no supplier). NULL keys compare with IS, not =.
  const suppliers = db
    .prepare(
      `WITH p AS (
        SELECT pi.supplier_id AS sid, COUNT(*) AS c, SUM(pi.total) AS t
        FROM purchase_invoices pi
        WHERE pi.invoice_date >= @from AND pi.invoice_date <= @to
          AND pi.status = 'posted'
        GROUP BY pi.supplier_id
      ),
      r AS (
        SELECT pr.supplier_id AS sid, COUNT(*) AS c, SUM(pr.total_refund) AS t
        FROM purchase_returns pr
        WHERE pr.return_date >= @from AND pr.return_date <= @to
        GROUP BY pr.supplier_id
      ),
      keys AS (
        SELECT sid FROM p UNION SELECT sid FROM r
      )
      SELECT k.sid AS supplier_id, s.name AS supplier_name,
        COALESCE(p.c, 0) AS invoice_count,
        COALESCE(p.t, 0) AS purchases_total,
        COALESCE(r.c, 0) AS returns_count,
        COALESCE(r.t, 0) AS returns_total
      FROM keys k
      LEFT JOIN suppliers s ON s.id = k.sid
      LEFT JOIN p ON p.sid IS k.sid
      LEFT JOIN r ON r.sid IS k.sid
      ORDER BY (k.sid IS NULL), COALESCE(p.t, 0) DESC, s.name, k.sid`,
    )
    .all(params) as PurchasesReportSupplierRow[];

  return { summary, days, suppliers };
}

export interface RepairsReportRows {
  received: string[];
  ready: Array<{ received_at: string; ready_at: string }>;
  delivered: string[];
  cancelled: string[];
  payments: Array<{ type: "deposit" | "final" | "refund"; amount: number; paid_at: string }>;
  open: { received: number; in_progress: number; ready: number };
}

/**
 * Repairs report source. Timestamps are SQLite UTC text, so every range is the half-open
 * Cairo-day range [fromUtc, toUtc) from resolvePeriod. datetime() normalises the stored
 * text, so "YYYY-MM-DD HH:MM:SS" and ISO strings both compare correctly.
 * Delivered and cancelled count only tickets whose current status is that one.
 */
export function repairsReportRows(db: Db, fromUtc: string, toUtc: string): RepairsReportRows {
  const params = { fromUtc, toUtc };
  const received = (
    db
      .prepare(
        `SELECT received_at AS at FROM repair_tickets
          WHERE datetime(received_at) >= @fromUtc AND datetime(received_at) < @toUtc`,
      )
      .all(params) as Array<{ at: string }>
  ).map((r) => r.at);
  const ready = db
    .prepare(
      `SELECT received_at, ready_at FROM repair_tickets
        WHERE ready_at IS NOT NULL
          AND datetime(ready_at) >= @fromUtc AND datetime(ready_at) < @toUtc`,
    )
    .all(params) as Array<{ received_at: string; ready_at: string }>;
  const delivered = (
    db
      .prepare(
        `SELECT delivered_at AS at FROM repair_tickets
          WHERE status = 'delivered' AND delivered_at IS NOT NULL
            AND datetime(delivered_at) >= @fromUtc AND datetime(delivered_at) < @toUtc`,
      )
      .all(params) as Array<{ at: string }>
  ).map((r) => r.at);
  const cancelled = (
    db
      .prepare(
        `SELECT cancelled_at AS at FROM repair_tickets
          WHERE status = 'cancelled' AND cancelled_at IS NOT NULL
            AND datetime(cancelled_at) >= @fromUtc AND datetime(cancelled_at) < @toUtc`,
      )
      .all(params) as Array<{ at: string }>
  ).map((r) => r.at);
  const payments = db
    .prepare(
      `SELECT type, amount, paid_at FROM repair_payments
        WHERE datetime(paid_at) >= @fromUtc AND datetime(paid_at) < @toUtc`,
    )
    .all(params) as RepairsReportRows["payments"];
  const openRows = db
    .prepare(
      `SELECT status, COUNT(*) AS n FROM repair_tickets
        WHERE status IN ('received','in_progress','ready') GROUP BY status`,
    )
    .all() as Array<{ status: "received" | "in_progress" | "ready"; n: number }>;
  const open = { received: 0, in_progress: 0, ready: 0 };
  for (const row of openRows) open[row.status] = row.n;
  return { received, ready, delivered, cancelled, payments, open };
}
