/**
 * Shared SQL for the exact cost of one sales-return line.
 *
 * A sale line stores the exact FIFO cost in `sales_items.cost_total`, while
 * `sales_items.unit_cost` is a rounded average. Returning `qty × unit_cost`
 * therefore drifts by a piaster on multi-lot sales. Instead the exact line cost
 * is allocated across returned pieces, oldest return first:
 *
 *   round_half_up(cost_total × (previous + qty) / sold_qty)
 *   − round_half_up(cost_total × previous / sold_qty)
 *
 * `previous` counts every earlier return of the same sale line, healthy and
 * damaged alike, so each piece is allocated exactly once and the allocations
 * add up to cost_total. Integer arithmetic only (no floats).
 */
export interface ReturnCostAliases {
  /** Sale line (`sales_items`). */
  saleItem: string;
  /** Return line (`sales_return_items`). */
  returnItem: string;
  /** Return document (`sales_returns`), used for the oldest-first order. */
  returnDoc: string;
}

/** Quantity already returned on this sale line by strictly older returns. */
export function returnedQtyBeforeSql(aliases: ReturnCostAliases): string {
  const { returnItem, returnDoc } = aliases;
  return `(SELECT COALESCE(SUM(prev_item.qty), 0)
    FROM sales_return_items prev_item
    JOIN sales_returns prev_doc ON prev_doc.id = prev_item.return_id
    WHERE prev_item.sales_item_id = ${returnItem}.sales_item_id
      AND (
        prev_doc.return_date < ${returnDoc}.return_date
        OR (
          prev_doc.return_date = ${returnDoc}.return_date
          AND prev_doc.id < ${returnDoc}.id
        )
        OR (
          prev_doc.return_date = ${returnDoc}.return_date
          AND prev_doc.id = ${returnDoc}.id
          AND prev_item.id < ${returnItem}.id
        )
      ))`;
}

/** Exact cost of one return line, allocated cumulatively from cost_total. */
export function returnItemCostSql(aliases: ReturnCostAliases): string {
  const { saleItem, returnItem } = aliases;
  const before = returnedQtyBeforeSql(aliases);
  return `CASE WHEN ${saleItem}.id IS NULL
    THEN ${returnItem}.qty * ${returnItem}.unit_cost
    WHEN ${saleItem}.cost_total IS NULL
    THEN ${returnItem}.qty * ${saleItem}.unit_cost
    ELSE ((2 * ${saleItem}.cost_total * (${before} + ${returnItem}.qty) + ${saleItem}.qty)
          / (2 * ${saleItem}.qty))
       - ((2 * ${saleItem}.cost_total * ${before} + ${saleItem}.qty)
          / (2 * ${saleItem}.qty))
  END`;
}
