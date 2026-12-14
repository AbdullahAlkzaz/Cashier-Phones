import type { Db } from "../db/index.js";
import {
  likePattern,
  LIKE_ESCAPE,
  numericSearchText,
  numberSearchOrder,
  numberSearchWhere,
} from "../search.js";
import { currentActor } from "../services/actorContext.js";
import type { Page } from "./inventoryRepository.js";

export function findPurchaseByRequestId(
  db: Db,
  requestId: string,
): { id: number } | undefined {
  return db
    .prepare("SELECT id FROM purchase_invoices WHERE request_id = ?")
    .get(requestId) as { id: number } | undefined;
}

export function nextPurchaseNumber(db: Db): number {
  const result = db
    .prepare(
      "UPDATE counters SET last_value = last_value + 1 WHERE name = 'purchase'",
    )
    .run();
  if (result.changes !== 1) throw new Error("purchase counter is missing");
  return (
    db
      .prepare("SELECT last_value FROM counters WHERE name = 'purchase'")
      .get() as { last_value: number }
  ).last_value;
}

export function findProductForPurchase(
  db: Db,
  id: number,
):
  | { id: number; is_active: number; type: string; cost_price: number }
  | undefined {
  return db
    .prepare(
      "SELECT id, is_active, type, cost_price FROM products WHERE id = ?",
    )
    .get(id) as
    | { id: number; is_active: number; type: string; cost_price: number }
    | undefined;
}

export function updateProductCostPrice(
  db: Db,
  productId: number,
  newCost: number,
): void {
  db.prepare("UPDATE products SET cost_price = ? WHERE id = ?").run(
    newCost,
    productId,
  );
}

export function findShopAccountId(db: Db): number | undefined {
  return (
    db.prepare("SELECT id FROM accounts WHERE code = 'shop'").get() as
      { id: number } | undefined
  )?.id;
}

export function insertInvoice(db: Db, input: Record<string, unknown>): number {
  return Number(
    db
      .prepare(
        `
    INSERT INTO purchase_invoices(number, request_id, kind, supplier_id, invoice_date, subtotal, discount, tax_rate_bp, tax, total, notes, status, created_by)
    VALUES (@number, @request_id, @kind, @supplier_id, @invoice_date, @subtotal, 0, @tax_rate_bp, @tax, @total, @notes, 'posted', @created_by)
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
    unit_cost: number;
    line_total: number;
  },
): number {
  return Number(
    db
      .prepare(
        `
    INSERT INTO purchase_items(invoice_id, product_id, qty, unit_cost, discount, line_total)
    VALUES (?, ?, ?, ?, 0, ?)
  `,
      )
      .run(
        input.invoice_id,
        input.product_id,
        input.qty,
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
    unit_cost: number;
    line_total: number;
  },
): number {
  return Number(
    db
      .prepare(
        `
    INSERT INTO purchase_items(invoice_id, phone_id, qty, unit_cost, discount, line_total)
    VALUES (?, ?, 1, ?, 0, ?)
  `,
      )
      .run(input.invoice_id, input.phone_id, input.unit_cost, input.line_total)
      .lastInsertRowid,
  );
}

export function updatePhonePurchaseItem(
  db: Db,
  phoneId: number,
  purchaseItemId: number,
): void {
  db.prepare("UPDATE phones SET purchase_item_id = ? WHERE id = ?").run(
    purchaseItemId,
    phoneId,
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
    VALUES (?, ?, 'purchase', 'purchase_invoice', ?, ?)
  `,
  ).run(input.product_id, input.qty_change, input.invoice_id, input.unit_cost);
}

export function incrementProductQty(
  db: Db,
  productId: number,
  qty: number,
): void {
  db.prepare("UPDATE products SET qty = qty + ? WHERE id = ?").run(
    qty,
    productId,
  );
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
    INSERT INTO transactions(account_id, direction, amount, kind, ref_type, ref_id, description, business_unit, user_id)
    VALUES (?, 'out', ?, 'purchase', 'purchase_invoice', ?, ?, 'shop', ?)
  `,
  ).run(
    input.accountId,
    input.amount,
    input.invoiceId,
    `شراء فاتورة رقم ${input.invoiceNumber}`,
    currentActor().userId,
  );
}

/** The original (non-reversing) cash rows of a purchase invoice. */
export function originalPurchaseTxs(
  db: Db,
  docId: number,
): Array<{ id: number; account_id: number; direction: "in" | "out"; amount: number }> {
  return db
    .prepare(
      "SELECT id, account_id, direction, amount FROM transactions WHERE ref_type = 'purchase_invoice' AND ref_id = ? AND reverses_id IS NULL",
    )
    .all(docId) as Array<{ id: number; account_id: number; direction: "in" | "out"; amount: number }>;
}

export function insertPurchaseReversal(
  db: Db,
  input: {
    accountId: number;
    direction: "in" | "out";
    amount: number;
    invoiceId: number;
    reversesId: number;
    description: string;
  },
): void {
  db.prepare(
    `INSERT INTO transactions(account_id, direction, amount, kind, ref_type, ref_id, description, reverses_id, business_unit, user_id)
     VALUES (?, ?, ?, 'purchase', 'purchase_void', ?, ?, ?, 'shop', ?)`,
  ).run(
    input.accountId,
    input.direction,
    input.amount,
    input.invoiceId,
    input.description,
    input.reversesId,
    currentActor().userId,
  );
}

export function markPurchaseVoid(db: Db, id: number): void {
  db.prepare(
    "UPDATE purchase_invoices SET status = 'void', voided_at = datetime('now') WHERE id = ?",
  ).run(id);
}

export function listPurchases(
  db: Db,
  input: {
    search: string;
    dateFrom?: string;
    dateTo?: string;
    supplierId?: number;
    kind?: "products" | "phones";
    paymentStatus?: "paid" | "partial" | "unpaid";
    page: number;
    pageSize: number;
  },
): Page<Record<string, unknown>> & { has_unposted: boolean } {
  const search = input.search.trim();
  const digits = numericSearchText(search);
  const where: string[] = [];
  const params: Array<string | number> = [];
  let orderPrefix = "";
  const orderParams: string[] = [];
  if (search && digits === undefined) {
    const like = likePattern(search);
    where.push(
      `(s.name LIKE ?${LIKE_ESCAPE} OR pi.seller_name LIKE ?${LIKE_ESCAPE})`,
    );
    params.push(like, like);
  } else if (digits !== undefined) {
    where.push(numberSearchWhere("pi.number"));
    params.push(digits, `%${digits}%`);
    orderPrefix = numberSearchOrder("pi.number");
    orderParams.push(digits);
  }
  if (input.dateFrom !== undefined) {
    where.push("pi.invoice_date >= ?");
    params.push(input.dateFrom);
  }
  if (input.dateTo !== undefined) {
    where.push("pi.invoice_date <= ?");
    params.push(input.dateTo);
  }
  if (input.supplierId !== undefined) {
    where.push("pi.supplier_id = ?");
    params.push(input.supplierId);
  }
  if (input.kind !== undefined) {
    where.push("pi.kind = ?");
    params.push(input.kind);
  }
  const paidSql = `COALESCE((SELECT SUM(a.amount) FROM payment_allocations a
                             WHERE a.doc_type = 'purchase_invoice' AND a.doc_id = pi.id), 0)`;
  const debtSql = `COALESCE((SELECT SUM(pr.debt_reduction) FROM purchase_returns pr
                             WHERE pr.purchase_invoice_id = pi.id), 0)`;
  const statusSql = `CASE WHEN pi.total - ${paidSql} - ${debtSql} <= 0 THEN 'paid'
                          WHEN ${paidSql} > 0 THEN 'partial' ELSE 'unpaid' END`;
  if (input.paymentStatus !== undefined) {
    where.push(`${statusSql} = ?`);
    params.push(input.paymentStatus);
  }
  const filter = where.length ? where.join(" AND ") : "1 = 1";
  const total = (
    db
      .prepare(
        `SELECT COUNT(*) AS count FROM purchase_invoices pi
         LEFT JOIN suppliers s ON s.id = pi.supplier_id WHERE ${filter}`,
      )
      .get(...params) as { count: number }
  ).count;
  const hasUnposted = (
    db
      .prepare(
        `SELECT COUNT(*) AS count FROM purchase_invoices pi
         LEFT JOIN suppliers s ON s.id = pi.supplier_id WHERE ${filter} AND pi.status <> 'posted'`,
      )
      .get(...params) as { count: number }
  ).count;
  const offset = (input.page - 1) * input.pageSize;
  // All money fields are computed in this one list query — no per-row follow-up reads.
  const items = db
    .prepare(
      `
    SELECT pi.id, pi.number, pi.kind, pi.invoice_date, pi.subtotal, pi.tax, pi.total, pi.status,
      pi.supplier_id, s.name AS supplier_name, pi.seller_name, pi.created_at,
      (pi.seller_name IS NOT NULL) AS is_individual,
      COALESCE((SELECT SUM(a.amount) FROM payment_allocations a
                 WHERE a.doc_type = 'purchase_invoice' AND a.doc_id = pi.id), 0) AS paid,
      COALESCE((SELECT SUM(pr.total_refund) FROM purchase_returns pr
                 WHERE pr.purchase_invoice_id = pi.id), 0) AS returned,
      COALESCE((SELECT SUM(pr.debt_reduction) FROM purchase_returns pr
                 WHERE pr.purchase_invoice_id = pi.id), 0) AS returned_debt
    FROM purchase_invoices pi LEFT JOIN suppliers s ON s.id = pi.supplier_id
    WHERE ${filter} ORDER BY ${orderPrefix}pi.invoice_date DESC, pi.id DESC LIMIT ? OFFSET ?
  `,
    )
    .all(...params, ...orderParams, input.pageSize, offset) as Array<Record<string, unknown>>;
  return {
    items,
    page: input.page,
    page_size: input.pageSize,
    total,
    has_unposted: hasUnposted > 0,
  };
}

/** Read-only cards for the purchases page. Dates are already Cairo calendar days. */
export function purchaseOverview(
  db: Db,
  from: string,
  to: string,
  today: string,
): {
  month_purchases: number;
  month_invoice_count: number;
  month_returns: number;
  payable: number;
  overdue_count: number;
  overdue_amount: number;
} {
  return db
    .prepare(
      `SELECT
        (SELECT COALESCE(SUM(total), 0) FROM purchase_invoices
          WHERE status = 'posted' AND invoice_date >= @from AND invoice_date <= @to) AS month_purchases,
        (SELECT COUNT(*) FROM purchase_invoices
          WHERE status = 'posted' AND invoice_date >= @from AND invoice_date <= @to) AS month_invoice_count,
        (SELECT COALESCE(SUM(total_refund), 0) FROM purchase_returns
          WHERE return_date >= @from AND return_date <= @to) AS month_returns,
        (SELECT COALESCE(SUM(pi.total
                              - COALESCE((SELECT SUM(a.amount) FROM payment_allocations a
                                           WHERE a.doc_type = 'purchase_invoice' AND a.doc_id = pi.id), 0)
                              - COALESCE((SELECT SUM(pr.debt_reduction) FROM purchase_returns pr
                                           WHERE pr.purchase_invoice_id = pi.id), 0)), 0)
           FROM purchase_invoices pi
          WHERE pi.status <> 'void' AND pi.supplier_id IS NOT NULL) AS payable,
        (SELECT COUNT(*) FROM supplier_payment_schedule
          WHERE status = 'scheduled' AND due_date < @today) AS overdue_count,
        (SELECT COALESCE(SUM(amount), 0) FROM supplier_payment_schedule
          WHERE status = 'scheduled' AND due_date < @today) AS overdue_amount`,
    )
    .get({ from, to, today }) as {
    month_purchases: number;
    month_invoice_count: number;
    month_returns: number;
    payable: number;
    overdue_count: number;
    overdue_amount: number;
  };
}

export function getPurchase(
  db: Db,
  id: number,
): Record<string, unknown> | undefined {
  return db
    .prepare(
      `
    SELECT pi.id, pi.number, pi.request_id, pi.kind, pi.supplier_id, s.name AS supplier_name,
      pi.invoice_date, pi.subtotal, pi.discount, pi.tax_rate_bp, pi.tax, pi.total, pi.notes, pi.status, pi.created_at,
      (pi.seller_name IS NOT NULL) AS is_individual
    FROM purchase_invoices pi LEFT JOIN suppliers s ON s.id = pi.supplier_id
    WHERE pi.id = ?
  `,
    )
    .get(id) as Record<string, unknown> | undefined;
}

export function getPurchaseItems(
  db: Db,
  invoiceId: number,
): Array<Record<string, unknown>> {
  return db
    .prepare(
      `
    SELECT i.id, i.product_id, i.phone_id, i.description, i.qty, i.unit_cost, i.discount, i.line_total,
      p.name AS product_name, c.name AS category_name, ph.brand AS phone_brand, ph.model AS phone_model, ph.imei
    FROM purchase_items i
      LEFT JOIN products p ON p.id = i.product_id
      LEFT JOIN categories c ON c.id = p.category_id
      LEFT JOIN phones ph ON ph.id = i.phone_id
    WHERE i.invoice_id = ? ORDER BY i.id
  `,
    )
    .all(invoiceId) as Array<Record<string, unknown>>;
}

export function updatePurchaseHeader(
  db: Db,
  id: number,
  input: { supplier_id: number | null; notes: string | null },
): void {
  db.prepare(
    "UPDATE purchase_invoices SET supplier_id = ?, notes = ? WHERE id = ?",
  ).run(input.supplier_id, input.notes, id);
}

export function countActiveAttachments(db: Db, invoiceId: number): number {
  return (
    db
      .prepare(
        "SELECT COUNT(*) AS c FROM purchase_attachments WHERE invoice_id = ? AND deleted_at IS NULL",
      )
      .get(invoiceId) as { c: number }
  ).c;
}

export function insertAttachment(
  db: Db,
  input: {
    invoice_id: number;
    stored_path: string;
    original_name: string;
    mime: string;
    size: number;
  },
): number {
  return Number(
    db
      .prepare(
        "INSERT INTO purchase_attachments(invoice_id, stored_path, original_name, mime, size) VALUES (@invoice_id, @stored_path, @original_name, @mime, @size)",
      )
      .run(input).lastInsertRowid,
  );
}

export function listAttachments(
  db: Db,
  invoiceId: number,
): Array<Record<string, unknown>> {
  return db
    .prepare(
      "SELECT id, invoice_id, original_name, mime, size, created_at FROM purchase_attachments WHERE invoice_id = ? AND deleted_at IS NULL ORDER BY id",
    )
    .all(invoiceId) as Array<Record<string, unknown>>;
}

export function findAttachment(
  db: Db,
  id: number,
): Record<string, unknown> | undefined {
  return db
    .prepare("SELECT * FROM purchase_attachments WHERE id = ?")
    .get(id) as Record<string, unknown> | undefined;
}

export function markAttachmentDeleted(
  db: Db,
  id: number,
  reason: string,
): void {
  db.prepare(
    "UPDATE purchase_attachments SET deleted_at = datetime('now'), delete_reason = ? WHERE id = ?",
  ).run(reason, id);
}

export function setInvoiceSeller(
  db: Db,
  invoiceId: number,
  seller: { name: string; phone: string; national_id: string },
): void {
  db.prepare(
    "UPDATE purchase_invoices SET seller_name = ?, seller_phone = ?, seller_national_id = ? WHERE id = ?",
  ).run(seller.name, seller.phone, seller.national_id, invoiceId);
}

export function purchaseReturnCount(db: Db, invoiceId: number): number {
  return (
    db
      .prepare(
        "SELECT COUNT(*) AS n FROM purchase_returns WHERE purchase_invoice_id = ?",
      )
      .get(invoiceId) as { n: number }
  ).n;
}
