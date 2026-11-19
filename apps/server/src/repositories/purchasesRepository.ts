import type { Db } from "../db/index.js";
import type { Page } from "./inventoryRepository.js";

export function listSuppliers(
  db: Db,
  search: string,
): Array<Record<string, unknown>> {
  return db
    .prepare(
      `
    SELECT id, name, phone, notes, is_active
    FROM suppliers WHERE is_active = 1 AND name LIKE ? COLLATE NOCASE
    ORDER BY name COLLATE NOCASE, id LIMIT 100
  `,
    )
    .all(`%${search}%`) as Array<Record<string, unknown>>;
}

export function findSupplier(
  db: Db,
  id: number,
): Record<string, unknown> | undefined {
  return db
    .prepare(
      "SELECT id, name, phone, notes, is_active FROM suppliers WHERE id = ?",
    )
    .get(id) as Record<string, unknown> | undefined;
}

export function insertSupplier(
  db: Db,
  input: { name: string; phone: string | null; notes: string | null },
): number {
  return Number(
    db
      .prepare("INSERT INTO suppliers(name, phone, notes) VALUES (?, ?, ?)")
      .run(input.name, input.phone, input.notes).lastInsertRowid,
  );
}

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
    INSERT INTO purchase_invoices(number, request_id, kind, supplier_id, invoice_date, subtotal, discount, tax_rate_bp, tax, total, notes, status)
    VALUES (@number, @request_id, @kind, @supplier_id, @invoice_date, @subtotal, 0, @tax_rate_bp, @tax, @total, @notes, 'posted')
  `,
      )
      .run(input).lastInsertRowid,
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
    INSERT INTO transactions(account_id, direction, amount, kind, ref_type, ref_id, description)
    VALUES (?, 'out', ?, 'purchase', 'purchase_invoice', ?, ?)
  `,
  ).run(
    input.accountId,
    input.amount,
    input.invoiceId,
    `شراء فاتورة رقم ${input.invoiceNumber}`,
  );
}

export function listPurchases(
  db: Db,
  input: {
    search: string;
    dateFrom?: string;
    dateTo?: string;
    page: number;
    pageSize: number;
  },
): Page<Record<string, unknown>> {
  const where: string[] = ["CAST(pi.number AS TEXT) LIKE ?"];
  const params: Array<string | number> = [`%${input.search}%`];
  if (input.dateFrom !== undefined) {
    where.push("pi.invoice_date >= ?");
    params.push(input.dateFrom);
  }
  if (input.dateTo !== undefined) {
    where.push("pi.invoice_date <= ?");
    params.push(input.dateTo);
  }
  const filter = where.join(" AND ");
  const total = (
    db
      .prepare(
        `SELECT COUNT(*) AS count FROM purchase_invoices pi WHERE ${filter}`,
      )
      .get(...params) as { count: number }
  ).count;
  const offset = (input.page - 1) * input.pageSize;
  const items = db
    .prepare(
      `
    SELECT pi.id, pi.number, pi.kind, pi.invoice_date, pi.subtotal, pi.tax, pi.total, pi.status,
      pi.supplier_id, s.name AS supplier_name, pi.created_at
    FROM purchase_invoices pi LEFT JOIN suppliers s ON s.id = pi.supplier_id
    WHERE ${filter} ORDER BY pi.invoice_date DESC, pi.id DESC LIMIT ? OFFSET ?
  `,
    )
    .all(...params, input.pageSize, offset) as Array<Record<string, unknown>>;
  return { items, page: input.page, page_size: input.pageSize, total };
}

export function getPurchase(
  db: Db,
  id: number,
): Record<string, unknown> | undefined {
  return db
    .prepare(
      `
    SELECT pi.id, pi.number, pi.request_id, pi.kind, pi.supplier_id, s.name AS supplier_name,
      pi.invoice_date, pi.subtotal, pi.discount, pi.tax_rate_bp, pi.tax, pi.total, pi.notes, pi.status, pi.created_at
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
      p.name AS product_name, ph.brand AS phone_brand, ph.model AS phone_model, ph.imei
    FROM purchase_items i
      LEFT JOIN products p ON p.id = i.product_id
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
