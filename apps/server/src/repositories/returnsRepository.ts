import type { Db } from "../db/index.js";
import {
  numericSearchText,
  numberSearchOrder,
  numberSearchWhere,
} from "../search.js";
import { currentActor } from "../services/actorContext.js";
import type { Page } from "./inventoryRepository.js";

type Row = Record<string, unknown>;
type ListInput = {
  search: string;
  dateFrom?: string;
  dateTo?: string;
  page: number;
  pageSize: number;
};

export function nextReturnNumber(
  db: Db,
  counter: "sale_return" | "purchase_return",
): number {
  const result = db
    .prepare("UPDATE counters SET last_value = last_value + 1 WHERE name = ?")
    .run(counter);
  if (result.changes !== 1) throw new Error(`${counter} counter is missing`);
  return (
    db
      .prepare("SELECT last_value FROM counters WHERE name = ?")
      .get(counter) as { last_value: number }
  ).last_value;
}

export function findShopAccountId(db: Db): number | undefined {
  return (
    db.prepare("SELECT id FROM accounts WHERE code = 'shop'").get() as
      | { id: number }
      | undefined
  )?.id;
}

export function insertTransaction(
  db: Db,
  input: {
    accountId: number;
    direction: "in" | "out";
    amount: number;
    kind: "sale_return" | "purchase_return";
    refType: string;
    refId: number;
    description: string;
  },
): void {
  const actor = currentActor();
  db.prepare(
    `INSERT INTO transactions(account_id, direction, amount, kind, ref_type, ref_id, description, business_unit, user_id)
     VALUES (?, ?, ?, ?, ?, ?, ?, 'shop', ?)`,
  ).run(
    input.accountId,
    input.direction,
    input.amount,
    input.kind,
    input.refType,
    input.refId,
    input.description,
    actor.userId,
  );
}

export function insertStockMovement(
  db: Db,
  input: {
    product_id: number;
    qty_change: number;
    reason: "sale_return" | "purchase_return";
    ref_type: string;
    ref_id: number;
    unit_cost: number;
  },
): void {
  db.prepare(
    `INSERT INTO stock_movements(product_id, qty_change, reason, ref_type, ref_id, unit_cost)
     VALUES (?, ?, ?, ?, ?, ?)`,
  ).run(
    input.product_id,
    input.qty_change,
    input.reason,
    input.ref_type,
    input.ref_id,
    input.unit_cost,
  );
}

export function adjustProductQty(db: Db, productId: number, delta: number): void {
  db.prepare("UPDATE products SET qty = qty + ? WHERE id = ?").run(
    delta,
    productId,
  );
}

export function findPhoneStatus(db: Db, id: number): string | undefined {
  return (
    db.prepare("SELECT status FROM phones WHERE id = ?").get(id) as
      | { status: string }
      | undefined
  )?.status;
}

export function transitionPhone(
  db: Db,
  phoneId: number,
  from: string,
  to: string,
): boolean {
  return (
    db
      .prepare("UPDATE phones SET status = ? WHERE id = ? AND status = ?")
      .run(to, phoneId, from).changes === 1
  );
}

function filterFor(alias: "sr" | "pr", input: ListInput) {
  const search = input.search.trim();
  const digits = numericSearchText(search);
  const where: string[] = !search
    ? []
    : digits === undefined
      ? ["0 = 1"]
      : [numberSearchWhere(`${alias}.number`)];
  const params: Array<string | number> =
    !search || digits === undefined ? [] : [digits, `%${digits}%`];
  const orderPrefix = digits === undefined ? "" : numberSearchOrder(`${alias}.number`);
  const orderParams: string[] = digits === undefined ? [] : [digits];
  if (input.dateFrom !== undefined) {
    where.push(`${alias}.return_date >= ?`);
    params.push(input.dateFrom);
  }
  if (input.dateTo !== undefined) {
    where.push(`${alias}.return_date <= ?`);
    params.push(input.dateTo);
  }
  return {
    filter: where.length ? where.join(" AND ") : "1 = 1",
    params,
    orderPrefix,
    orderParams,
  };
}

// ───────── Sales returns ─────────
export type SaleInvoiceRow = {
  id: number;
  number: number;
  status: string;
  tax_rate_bp: number;
  customer_id: number | null;
};
export type SaleItemRow = {
  id: number;
  invoice_id: number;
  product_id: number | null;
  phone_id: number | null;
  qty: number;
  unit_price: number;
  unit_cost: number;
};

export function getSaleInvoice(db: Db, id: number): SaleInvoiceRow | undefined {
  return db
    .prepare(
      "SELECT id, number, status, tax_rate_bp, customer_id FROM sales_invoices WHERE id = ?",
    )
    .get(id) as SaleInvoiceRow | undefined;
}

export function getSaleItem(db: Db, id: number): SaleItemRow | undefined {
  return db
    .prepare(
      `SELECT id, invoice_id, product_id, phone_id, qty, unit_price, unit_cost
       FROM sales_items WHERE id = ?`,
    )
    .get(id) as SaleItemRow | undefined;
}

export function returnedQtyForSaleItem(db: Db, salesItemId: number): number {
  return (
    db
      .prepare(
        "SELECT COALESCE(SUM(qty), 0) AS n FROM sales_return_items WHERE sales_item_id = ?",
      )
      .get(salesItemId) as { n: number }
  ).n;
}

export function findSaleReturnByRequestId(
  db: Db,
  requestId: string,
): { id: number } | undefined {
  return db
    .prepare("SELECT id FROM sales_returns WHERE request_id = ?")
    .get(requestId) as { id: number } | undefined;
}

export function insertSaleReturn(
  db: Db,
  input: {
    number: number;
    request_id: string | null;
    sales_invoice_id: number;
    customer_id: number | null;
    return_date: string;
    subtotal: number;
    tax: number;
    total_refund: number;
    debt_reduction: number;
    reason: string | null;
  },
): number {
  return Number(
    db
      .prepare(
        `INSERT INTO sales_returns(number, request_id, sales_invoice_id, customer_id, return_date, subtotal, tax, total_refund, debt_reduction, reason, created_by)
         VALUES (@number, @request_id, @sales_invoice_id, @customer_id, @return_date, @subtotal, @tax, @total_refund, @debt_reduction, @reason, @created_by)`,
      )
      .run({ ...input, created_by: currentActor().userId }).lastInsertRowid,
  );
}

export function insertSaleReturnItem(
  db: Db,
  input: {
    return_id: number;
    sales_item_id: number;
    product_id: number | null;
    phone_id: number | null;
    qty: number;
    unit_refund: number;
    unit_cost: number;
    line_total: number;
    restock: number;
  },
): void {
  db.prepare(
    `INSERT INTO sales_return_items(return_id, sales_item_id, product_id, phone_id, qty, unit_refund, unit_cost, line_total, restock)
     VALUES (@return_id, @sales_item_id, @product_id, @phone_id, @qty, @unit_refund, @unit_cost, @line_total, @restock)`,
  ).run(input);
}

export function getSaleReturn(db: Db, id: number): Row | undefined {
  return db
    .prepare(
      `SELECT sr.*, si.number AS invoice_number
       FROM sales_returns sr LEFT JOIN sales_invoices si ON si.id = sr.sales_invoice_id
       WHERE sr.id = ?`,
    )
    .get(id) as Row | undefined;
}

export function getSaleReturnItems(db: Db, returnId: number): Row[] {
  return db
    .prepare(
      `SELECT sri.id, sri.sales_item_id, sri.product_id, sri.phone_id, sri.qty, sri.unit_refund, sri.unit_cost, sri.line_total, sri.restock,
         p.name AS product_name, ph.brand AS phone_brand, ph.model AS phone_model, ph.imei
       FROM sales_return_items sri
         LEFT JOIN products p ON p.id = sri.product_id
         LEFT JOIN phones ph ON ph.id = sri.phone_id
       WHERE sri.return_id = ? ORDER BY sri.id`,
    )
    .all(returnId) as Row[];
}

export function listSaleReturns(db: Db, input: ListInput): Page<Row> {
  const { filter, params, orderPrefix, orderParams } = filterFor("sr", input);
  const total = (
    db
      .prepare(`SELECT COUNT(*) AS count FROM sales_returns sr WHERE ${filter}`)
      .get(...params) as { count: number }
  ).count;
  const items = db
    .prepare(
      `SELECT sr.id, sr.number, sr.return_date, sr.total_refund, sr.reason, sr.sales_invoice_id,
         si.number AS invoice_number, sr.created_at
       FROM sales_returns sr LEFT JOIN sales_invoices si ON si.id = sr.sales_invoice_id
       WHERE ${filter}
       ORDER BY ${orderPrefix}sr.return_date DESC, sr.id DESC LIMIT ? OFFSET ?`,
    )
    .all(...params, ...orderParams, input.pageSize, (input.page - 1) * input.pageSize) as Row[];
  return { items, page: input.page, page_size: input.pageSize, total };
}

export function listReturnableSaleItems(db: Db, invoiceId: number): Row[] {
  return db
    .prepare(
      `SELECT si.id, si.product_id, si.phone_id, si.qty, si.unit_price, si.line_total,
         p.name AS product_name, ph.brand AS phone_brand, ph.model AS phone_model,
         ph.imei, ph.status AS phone_status,
         COALESCE((SELECT SUM(r.qty) FROM sales_return_items r WHERE r.sales_item_id = si.id), 0) AS returned_qty
       FROM sales_items si
         LEFT JOIN products p ON p.id = si.product_id
         LEFT JOIN phones ph ON ph.id = si.phone_id
       WHERE si.invoice_id = ? ORDER BY si.id`,
    )
    .all(invoiceId) as Row[];
}

// ───────── Purchase returns ─────────
export type PurchaseInvoiceRow = {
  id: number;
  number: number;
  status: string;
  tax_rate_bp: number;
  supplier_id: number | null;
  total: number;
};
export type PurchaseItemRow = {
  id: number;
  invoice_id: number;
  product_id: number | null;
  phone_id: number | null;
  qty: number;
  unit_cost: number;
};

export function getPurchaseInvoice(
  db: Db,
  id: number,
): PurchaseInvoiceRow | undefined {
  return db
    .prepare(
      "SELECT id, number, status, tax_rate_bp, supplier_id, total FROM purchase_invoices WHERE id = ?",
    )
    .get(id) as PurchaseInvoiceRow | undefined;
}

export function getPurchaseItem(db: Db, id: number): PurchaseItemRow | undefined {
  return db
    .prepare(
      `SELECT id, invoice_id, product_id, phone_id, qty, unit_cost
       FROM purchase_items WHERE id = ?`,
    )
    .get(id) as PurchaseItemRow | undefined;
}

export function returnedQtyForPurchaseItem(
  db: Db,
  purchaseItemId: number,
): number {
  return (
    db
      .prepare(
        "SELECT COALESCE(SUM(qty), 0) AS n FROM purchase_return_items WHERE purchase_item_id = ?",
      )
      .get(purchaseItemId) as { n: number }
  ).n;
}

export function findLotForPurchaseItem(
  db: Db,
  purchaseItemId: number,
): { id: number; qty_remaining: number } | undefined {
  return db
    .prepare(
      "SELECT id, qty_remaining FROM stock_lots WHERE purchase_item_id = ?",
    )
    .get(purchaseItemId) as { id: number; qty_remaining: number } | undefined;
}

export function takeFromLot(db: Db, lotId: number, qty: number): boolean {
  return (
    db
      .prepare(
        "UPDATE stock_lots SET qty_remaining = qty_remaining - ? WHERE id = ? AND qty_remaining >= ?",
      )
      .run(qty, lotId, qty).changes === 1
  );
}

export function findPurchaseReturnByRequestId(
  db: Db,
  requestId: string,
): { id: number } | undefined {
  return db
    .prepare("SELECT id FROM purchase_returns WHERE request_id = ?")
    .get(requestId) as { id: number } | undefined;
}

export function insertPurchaseReturn(
  db: Db,
  input: {
    number: number;
    request_id: string | null;
    purchase_invoice_id: number;
    supplier_id: number | null;
    return_date: string;
    subtotal: number;
    tax: number;
    total_refund: number;
    reason: string | null;
  },
): number {
  return Number(
    db
      .prepare(
        `INSERT INTO purchase_returns(number, request_id, purchase_invoice_id, supplier_id, return_date, subtotal, tax, total_refund, reason, created_by)
         VALUES (@number, @request_id, @purchase_invoice_id, @supplier_id, @return_date, @subtotal, @tax, @total_refund, @reason, @created_by)`,
      )
      .run({ ...input, created_by: currentActor().userId }).lastInsertRowid,
  );
}

export function insertPurchaseReturnItem(
  db: Db,
  input: {
    return_id: number;
    purchase_item_id: number;
    product_id: number | null;
    phone_id: number | null;
    qty: number;
    unit_cost: number;
    line_total: number;
  },
): void {
  db.prepare(
    `INSERT INTO purchase_return_items(return_id, purchase_item_id, product_id, phone_id, qty, unit_cost, line_total)
     VALUES (@return_id, @purchase_item_id, @product_id, @phone_id, @qty, @unit_cost, @line_total)`,
  ).run(input);
}

export function getPurchaseReturn(db: Db, id: number): Row | undefined {
  return db
    .prepare(
      `SELECT pr.*, pi.number AS invoice_number, s.name AS supplier_name
       FROM purchase_returns pr
         LEFT JOIN purchase_invoices pi ON pi.id = pr.purchase_invoice_id
         LEFT JOIN suppliers s ON s.id = pr.supplier_id
       WHERE pr.id = ?`,
    )
    .get(id) as Row | undefined;
}

export function getPurchaseReturnItems(db: Db, returnId: number): Row[] {
  return db
    .prepare(
      `SELECT pri.id, pri.purchase_item_id, pri.product_id, pri.phone_id, pri.qty, pri.unit_cost, pri.line_total,
         p.name AS product_name, ph.brand AS phone_brand, ph.model AS phone_model, ph.imei
       FROM purchase_return_items pri
         LEFT JOIN products p ON p.id = pri.product_id
         LEFT JOIN phones ph ON ph.id = pri.phone_id
       WHERE pri.return_id = ? ORDER BY pri.id`,
    )
    .all(returnId) as Row[];
}

export function listPurchaseReturns(db: Db, input: ListInput): Page<Row> {
  const { filter, params, orderPrefix, orderParams } = filterFor("pr", input);
  const total = (
    db
      .prepare(`SELECT COUNT(*) AS count FROM purchase_returns pr WHERE ${filter}`)
      .get(...params) as { count: number }
  ).count;
  const items = db
    .prepare(
      `SELECT pr.id, pr.number, pr.return_date, pr.total_refund, pr.debt_reduction,
         pr.total_refund - pr.debt_reduction AS cash_refund, pr.reason, pr.purchase_invoice_id,
         pi.number AS invoice_number, s.name AS supplier_name, pr.created_at
       FROM purchase_returns pr
         LEFT JOIN purchase_invoices pi ON pi.id = pr.purchase_invoice_id
         LEFT JOIN suppliers s ON s.id = pr.supplier_id
       WHERE ${filter}
       ORDER BY ${orderPrefix}pr.return_date DESC, pr.id DESC LIMIT ? OFFSET ?`,
    )
    .all(...params, ...orderParams, input.pageSize, (input.page - 1) * input.pageSize) as Row[];
  return { items, page: input.page, page_size: input.pageSize, total };
}

export function listReturnablePurchaseItems(db: Db, invoiceId: number): Row[] {
  return db
    .prepare(
      `SELECT pit.id, pit.product_id, pit.phone_id, pit.qty, pit.unit_cost, pit.line_total,
         p.name AS product_name, ph.brand AS phone_brand, ph.model AS phone_model,
         ph.imei, ph.status AS phone_status,
         COALESCE((SELECT SUM(r.qty) FROM purchase_return_items r WHERE r.purchase_item_id = pit.id), 0) AS returned_qty,
         (SELECT SUM(l.qty_remaining) FROM stock_lots l WHERE l.purchase_item_id = pit.id) AS lot_remaining
       FROM purchase_items pit
         LEFT JOIN products p ON p.id = pit.product_id
         LEFT JOIN phones ph ON ph.id = pit.phone_id
       WHERE pit.invoice_id = ? ORDER BY pit.id`,
    )
    .all(invoiceId) as Row[];
}
