import type { Db } from "../db/index.js";
import {
  numericSearchText,
  numberSearchOrder,
  numberSearchWhere,
} from "../search.js";
import { currentActor } from "../services/actorContext.js";
import type { Page } from "./inventoryRepository.js";

export function findSaleByRequestId(
  db: Db,
  requestId: string,
): { id: number } | undefined {
  return db
    .prepare("SELECT id FROM sales_invoices WHERE request_id = ?")
    .get(requestId) as { id: number } | undefined;
}

export function nextSaleNumber(db: Db): number {
  const result = db
    .prepare(
      "UPDATE counters SET last_value = last_value + 1 WHERE name = 'sale'",
    )
    .run();
  if (result.changes !== 1) throw new Error("sale counter is missing");
  return (
    db.prepare("SELECT last_value FROM counters WHERE name = 'sale'").get() as {
      last_value: number;
    }
  ).last_value;
}

export function findProductForSale(
  db: Db,
  id: number,
):
  | { id: number; is_active: number; sale_price: number; cost_price: number }
  | undefined {
  return db
    .prepare(
      "SELECT id, is_active, sale_price, cost_price FROM products WHERE id = ?",
    )
    .get(id) as
    | { id: number; is_active: number; sale_price: number; cost_price: number }
    | undefined;
}

export function currentProductQty(db: Db, id: number): number {
  return (
    db
      .prepare(
        "SELECT COALESCE(SUM(qty_change), 0) AS qty FROM stock_movements WHERE product_id = ?",
      )
      .get(id) as { qty: number }
  ).qty;
}

export function findPhoneForSale(
  db: Db,
  id: number,
):
  | {
      id: number;
      status: string;
      sale_price: number;
      cost_price: number;
      imei: string;
      brand: string;
      model: string;
    }
  | undefined {
  return db
    .prepare(
      "SELECT id, status, sale_price, cost_price, imei, brand, model FROM phones WHERE id = ?",
    )
    .get(id) as
    | {
        id: number;
        status: string;
        sale_price: number;
        cost_price: number;
        imei: string;
        brand: string;
        model: string;
      }
    | undefined;
}

export function insertInvoice(db: Db, input: Record<string, unknown>): number {
  return Number(
    db
      .prepare(
        `
    INSERT INTO sales_invoices(number, request_id, kind, invoice_date, subtotal, discount, tax_rate_bp, tax, total, status, created_by)
    VALUES (@number, @request_id, @kind, @invoice_date, @subtotal, 0, @tax_rate_bp, @tax, @total, 'posted', @created_by)
  `,
      )
      .run({ ...input, created_by: currentActor().userId }).lastInsertRowid,
  );
}

export function insertProductItem(
  db: Db,
  input: {
    invoice_id: number;
    product_id: number;
    qty: number;
    unit_price: number;
    unit_cost: number;
    line_total: number;
  },
): number {
  return Number(
    db
      .prepare(
        `
    INSERT INTO sales_items(invoice_id, product_id, qty, unit_price, unit_cost, discount, line_total)
    VALUES (?, ?, ?, ?, ?, 0, ?)
  `,
      )
      .run(
        input.invoice_id,
        input.product_id,
        input.qty,
        input.unit_price,
        input.unit_cost,
        input.line_total,
      ).lastInsertRowid,
  );
}

export function insertPhoneItem(
  db: Db,
  input: {
    invoice_id: number;
    phone_id: number;
    unit_price: number;
    unit_cost: number;
    line_total: number;
  },
): number {
  return Number(
    db
      .prepare(
        `
    INSERT INTO sales_items(invoice_id, phone_id, qty, unit_price, unit_cost, discount, line_total)
    VALUES (?, ?, 1, ?, ?, 0, ?)
  `,
      )
      .run(
        input.invoice_id,
        input.phone_id,
        input.unit_price,
        input.unit_cost,
        input.line_total,
      ).lastInsertRowid,
  );
}

export function insertStockMovement(
  db: Db,
  input: {
    product_id: number;
    qty_change: number;
    unit_cost: number;
    invoice_id: number;
  },
): void {
  db.prepare(
    `
    INSERT INTO stock_movements(product_id, qty_change, reason, ref_type, ref_id, unit_cost)
    VALUES (?, ?, 'sale', 'sales_invoice', ?, ?)
  `,
  ).run(input.product_id, input.qty_change, input.invoice_id, input.unit_cost);
}

export function decrementProductQty(
  db: Db,
  productId: number,
  qty: number,
): void {
  db.prepare("UPDATE products SET qty = qty - ? WHERE id = ?").run(
    qty,
    productId,
  );
}

export function markPhoneSold(db: Db, phoneId: number): boolean {
  return (
    db
      .prepare(
        "UPDATE phones SET status = 'sold' WHERE id = ? AND status = 'in_stock'",
      )
      .run(phoneId).changes === 1
  );
}

/** How an invoice was paid: one row per account that received money. */
export function getSalePayments(
  db: Db,
  invoiceId: number,
): Array<{ account: string; name: string; type: string; amount: number }> {
  return db
    .prepare(
      `SELECT a.code AS account, a.name AS name, a.type AS type, t.amount AS amount
       FROM transactions t JOIN accounts a ON a.id = t.account_id
       WHERE t.ref_type = 'sales_invoice' AND t.ref_id = ? AND t.kind = 'sale' AND t.direction = 'in'
       ORDER BY t.id`,
    )
    .all(invoiceId) as Array<{ account: string; name: string; type: string; amount: number }>;
}

export function findShopAccountId(db: Db): number | undefined {
  return (
    db.prepare("SELECT id FROM accounts WHERE code = 'shop'").get() as
      { id: number } | undefined
  )?.id;
}

export function insertTransaction(
  db: Db,
  input: {
    accountId: number;
    amount: number;
    invoiceId: number;
    invoiceNumber: number;
  },
): void {
  db.prepare(
    `
    INSERT INTO transactions(account_id, direction, amount, kind, ref_type, ref_id, description, user_id)
    VALUES (?, 'in', ?, 'sale', 'sales_invoice', ?, ?, ?)
  `,
  ).run(
    input.accountId,
    input.amount,
    input.invoiceId,
    `بيع فاتورة رقم ${input.invoiceNumber}`,
    currentActor().userId,
  );
}

const RETURNED_QTY_SQL = `(SELECT COALESCE(SUM(sri.qty), 0) FROM sales_return_items sri
  JOIN sales_items rs ON rs.id = sri.sales_item_id WHERE rs.invoice_id = si.id)`;
const RETURNED_TOTAL_SQL = `(SELECT COALESCE(SUM(sri.line_total), 0) FROM sales_return_items sri
  JOIN sales_items rs ON rs.id = sri.sales_item_id WHERE rs.invoice_id = si.id)`;
const SOLD_QTY_SQL = `(SELECT COALESCE(SUM(qty), 0) FROM sales_items WHERE invoice_id = si.id)`;
/** Derived from sales_return_items only: no column on the immutable invoice. */
const RETURN_FIELDS_SQL = `${RETURNED_QTY_SQL} AS returned_qty,
  ${RETURNED_TOTAL_SQL} AS returned_total,
  CASE WHEN ${RETURNED_QTY_SQL} = 0 THEN 'none'
       WHEN ${RETURNED_QTY_SQL} >= ${SOLD_QTY_SQL} THEN 'full'
       ELSE 'partial' END AS return_status`;

export function listSales(
  db: Db,
  input: {
    search: string;
    dateFrom?: string;
    dateTo?: string;
    returnFilter?: "all" | "none" | "has_return";
    page: number;
    pageSize: number;
  },
): Page<Record<string, unknown>> {
  const search = input.search.trim();
  const digits = numericSearchText(search);
  const where: string[] = !search
    ? []
    : digits === undefined
      ? ["0 = 1"]
      : [numberSearchWhere("si.number")];
  const params: Array<string | number> =
    !search || digits === undefined ? [] : [digits, `%${digits}%`];
  const orderPrefix = digits === undefined ? "" : numberSearchOrder("si.number");
  const orderParams: string[] = digits === undefined ? [] : [digits];
  if (input.dateFrom !== undefined) {
    where.push("si.invoice_date >= ?");
    params.push(input.dateFrom);
  }
  if (input.dateTo !== undefined) {
    where.push("si.invoice_date <= ?");
    params.push(input.dateTo);
  }
  if (input.returnFilter === "has_return")
    where.push(`${RETURNED_QTY_SQL} > 0`);
  if (input.returnFilter === "none")
    where.push(`${RETURNED_QTY_SQL} = 0`);
  const filter = where.length ? where.join(" AND ") : "1 = 1";
  const total = (
    db
      .prepare(
        `SELECT COUNT(*) AS count FROM sales_invoices si WHERE ${filter}`,
      )
      .get(...params) as { count: number }
  ).count;
  const offset = (input.page - 1) * input.pageSize;
  const items = db
    .prepare(
      `
    SELECT si.id, si.number, si.kind, si.invoice_date, si.subtotal, si.tax, si.total, si.status, si.created_at,
      ${RETURN_FIELDS_SQL}
    FROM sales_invoices si WHERE ${filter}
    ORDER BY ${orderPrefix}si.invoice_date DESC, si.id DESC LIMIT ? OFFSET ?
  `,
    )
    .all(...params, ...orderParams, input.pageSize, offset) as Array<Record<string, unknown>>;
  return { items, page: input.page, page_size: input.pageSize, total };
}

export function getSale(
  db: Db,
  id: number,
): Record<string, unknown> | undefined {
  return db
    .prepare(
      `
    SELECT si.id, si.number, si.request_id, si.kind, si.invoice_date, si.subtotal, si.discount, si.tax_rate_bp, si.tax, si.total, si.status, si.created_at,
      ${RETURN_FIELDS_SQL}
    FROM sales_invoices si WHERE si.id = ?
  `,
    )
    .get(id) as Record<string, unknown> | undefined;
}

export function getSaleItems(
  db: Db,
  invoiceId: number,
): Array<Record<string, unknown>> {
  return db
    .prepare(
      `
    SELECT si.id, si.product_id, si.phone_id, si.qty, si.unit_price, si.unit_cost, si.discount, si.line_total,
      p.name AS product_name, ph.brand AS phone_brand, ph.model AS phone_model, ph.imei
    FROM sales_items si
      LEFT JOIN products p ON p.id = si.product_id
      LEFT JOIN phones ph ON ph.id = si.phone_id
    WHERE si.invoice_id = ? ORDER BY si.id
  `,
    )
    .all(invoiceId) as Array<Record<string, unknown>>;
}
