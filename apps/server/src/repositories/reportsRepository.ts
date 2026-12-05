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
