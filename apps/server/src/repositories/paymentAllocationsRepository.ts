import type { Db } from "../db/index.js";

export type DocType = "purchase_invoice" | "sales_invoice";

export type PaymentAllocationRow = {
  id: number;
  transaction_id: number;
  amount: number;
};

export type SupplierStatementInvoice = {
  id: number;
  number: number;
  invoice_date: string;
  total: number;
  paid: number;
  returned: number;
  remaining: number;
  payments: Array<{ id: number; at: string; amount: number }>;
  returns: Array<{
    id: number;
    number: number;
    return_date: string;
    total_refund: number;
    debt_reduction: number;
  }>;
};

export function insertAllocation(
  db: Db,
  input: {
    partyType: "supplier" | "customer";
    docType: DocType;
    docId: number;
    transactionId: number;
    amount: number;
  },
): void {
  db.prepare(
    "INSERT INTO payment_allocations(party_type, doc_type, doc_id, transaction_id, amount) VALUES (?, ?, ?, ?, ?)",
  ).run(
    input.partyType,
    input.docType,
    input.docId,
    input.transactionId,
    input.amount,
  );
}

export function allocationsOf(
  db: Db,
  docType: DocType,
  docId: number,
): PaymentAllocationRow[] {
  return db
    .prepare(
      "SELECT id, transaction_id, amount FROM payment_allocations WHERE doc_type = ? AND doc_id = ? ORDER BY id",
    )
    .all(docType, docId) as PaymentAllocationRow[];
}

/** Signed document debt: total − Σ allocations − Σ return reductions. Never stored — computed.
 * Cancelled documents are excluded: their allocations stay in history but don't count. */
export function invoiceRemaining(db: Db, docType: DocType, docId: number): number {
  const doc = (
    docType === "purchase_invoice"
      ? db.prepare("SELECT total, status FROM purchase_invoices WHERE id = ?").get(docId)
      : db.prepare("SELECT total, status FROM sales_invoices WHERE id = ?").get(docId)
  ) as { total: number; status: string } | undefined;
  if (!doc) return 0;
  if (doc.status === "void") return 0;
  const allocated = (
    db
      .prepare(
        "SELECT COALESCE(SUM(amount), 0) AS n FROM payment_allocations WHERE doc_type = ? AND doc_id = ?",
      )
      .get(docType, docId) as { n: number }
  ).n;
  const reduced = (
    db
      .prepare(
        docType === "purchase_invoice"
          ? "SELECT COALESCE(SUM(debt_reduction), 0) AS n FROM purchase_returns WHERE purchase_invoice_id = ?"
          : "SELECT COALESCE(SUM(debt_reduction), 0) AS n FROM sales_returns WHERE sales_invoice_id = ?",
      )
      .get(docId) as { n: number }
  ).n;
  return doc.total - allocated - reduced;
}

/** Sum of invoice remainings for a supplier's open (non-void) purchase invoices. */
export function supplierRemaining(db: Db, supplierId: number): number {
  return (
    db
      .prepare(
        `SELECT COALESCE(SUM(pi.total
                              - COALESCE((SELECT SUM(a.amount) FROM payment_allocations a
                                          WHERE a.doc_type = 'purchase_invoice' AND a.doc_id = pi.id), 0)
                              - COALESCE((SELECT SUM(pr.debt_reduction) FROM purchase_returns pr
                                          WHERE pr.purchase_invoice_id = pi.id), 0)), 0) AS n
         FROM purchase_invoices pi
         WHERE pi.supplier_id = ? AND pi.status <> 'void'`,
      )
      .get(supplierId) as { n: number }
  ).n;
}

/** Open supplier invoices with their current remaining, oldest first. */
export function openInvoicesBySupplier(
  db: Db,
  supplierId: number,
): Array<{ id: number; number: number; invoice_date: string; total: number; paid: number; returned: number; remaining: number }> {
  return db
    .prepare(
      `SELECT pi.id, pi.number, pi.invoice_date, pi.total,
              COALESCE((SELECT SUM(a.amount) FROM payment_allocations a WHERE a.doc_type = 'purchase_invoice' AND a.doc_id = pi.id), 0) AS paid,
              COALESCE((SELECT SUM(pr.debt_reduction) FROM purchase_returns pr WHERE pr.purchase_invoice_id = pi.id), 0) AS returned,
              pi.total
              - COALESCE((SELECT SUM(a.amount) FROM payment_allocations a WHERE a.doc_type = 'purchase_invoice' AND a.doc_id = pi.id), 0)
              - COALESCE((SELECT SUM(pr.debt_reduction) FROM purchase_returns pr WHERE pr.purchase_invoice_id = pi.id), 0) AS remaining
       FROM purchase_invoices pi
       WHERE pi.supplier_id = ? AND pi.status = 'posted'
         AND pi.total
             - COALESCE((SELECT SUM(a.amount) FROM payment_allocations a WHERE a.doc_type = 'purchase_invoice' AND a.doc_id = pi.id), 0)
             - COALESCE((SELECT SUM(pr.debt_reduction) FROM purchase_returns pr WHERE pr.purchase_invoice_id = pi.id), 0) > 0
       ORDER BY pi.invoice_date ASC, pi.id ASC`,
    )
    .all(supplierId) as Array<{
    id: number;
    number: number;
    invoice_date: string;
    total: number;
    paid: number;
    returned: number;
    remaining: number;
  }>;
}

/** Supplier statement: invoices with running remaining + the payments and returns per invoice. */
export function supplierStatement(
  db: Db,
  supplierId: number,
): {
  supplier: { id: number; name: string };
  invoices: SupplierStatementInvoice[];
  total_remaining: number;
} {
  const supplier = (
    db.prepare("SELECT id, name FROM suppliers WHERE id = ?").get(supplierId) as
      | { id: number; name: string }
      | undefined
  );
  if (!supplier) throw new Error("SUPPLIER_NOT_FOUND");
  const invoices = openInvoicesBySupplier(db, supplierId).map((inv) => ({
    ...inv,
    payments: invoicePayments(db, inv.id),
    returns: invoiceReturns(db, inv.id),
  }));
  return {
    supplier,
    invoices,
    total_remaining: invoices.reduce((sum, inv) => sum + inv.remaining, 0),
  };
}

function invoicePayments(db: Db, invoiceId: number): SupplierStatementInvoice["payments"] {
  return db
    .prepare(
      `SELECT DISTINCT t.id, t.at, t.amount
       FROM transactions t
       JOIN payment_allocations a ON a.transaction_id = t.id
       WHERE a.doc_type = 'purchase_invoice' AND a.doc_id = ?
       ORDER BY t.id`,
    )
    .all(invoiceId) as SupplierStatementInvoice["payments"];
}

function invoiceReturns(db: Db, invoiceId: number): SupplierStatementInvoice["returns"] {
  return db
    .prepare(
      "SELECT id, number, return_date, total_refund, debt_reduction FROM purchase_returns WHERE purchase_invoice_id = ? ORDER BY id",
    )
    .all(invoiceId) as SupplierStatementInvoice["returns"];
}

export type SupplierStatementEvent = {
  key: string;
  at: string;
  type: "purchase" | "payment" | "return" | "schedule";
  number: number | null;
  /** Signed piasters: a purchase raises what we owe, a payment or debt-reducing return lowers it. */
  amount: number;
  /** Invoice creation time / actual refund / payment origin — read-only display fields. */
  created_at: string | null;
  refund_amount: number | null;
  /** Read-only return document number and the part that reduced the invoice debt. */
  return_number: number | null;
  debt_reduction: number | null;
  /** Read-only piece count for a zero-value return. */
  item_count: number | null;
  /** transactions.ref_type: "purchase_invoice" marks a payment made at invoice creation. */
  origin: string | null;
  account_name: string | null;
  /** Stable account identity for display labels; never compared by Arabic name. */
  account_code: string | null;
  recorder: string | null;
  schedule_due_date: string | null;
  /** Final remaining of the invoice this line belongs to; NULL for planning-only rows. */
  doc_remaining: number | null;
  notes: string | null;
};

/**
 * One read-only query for the whole supplier timeline. Scheduled rows are included for context
 * but carry amount 0, so they never change the running balance. Drawer/wallet comes from
 * transactions.account_id -> accounts (there is no payment-method column in the schema).
 */
export function supplierStatementEvents(
  db: Db,
  supplierId: number,
): SupplierStatementEvent[] {
  return db
    .prepare(
      `WITH doc AS (
         SELECT pi.id, pi.number, pi.invoice_date, pi.total, pi.created_by, pi.created_at,
                pi.total
                - COALESCE((SELECT SUM(a.amount) FROM payment_allocations a
                            WHERE a.doc_type = 'purchase_invoice' AND a.doc_id = pi.id), 0)
                - COALESCE((SELECT SUM(pr.debt_reduction) FROM purchase_returns pr
                            WHERE pr.purchase_invoice_id = pi.id), 0) AS remaining
         FROM purchase_invoices pi
         WHERE pi.supplier_id = @sid AND pi.status <> 'void'
       ),
       events AS (
         SELECT 'purchase' AS type, 'p' || d.id AS key, d.number, d.invoice_date AS at,
                d.total AS amount, d.created_at AS created_at, NULL AS refund_amount,
                NULL AS return_number, NULL AS debt_reduction,
                NULL AS item_count, NULL AS origin, NULL AS account_name, NULL AS account_code, u.name AS recorder,
                NULL AS schedule_due_date, d.remaining AS doc_remaining, NULL AS notes, 0 AS sort
         FROM doc d LEFT JOIN users u ON u.id = d.created_by
         UNION ALL
         SELECT 'return', 'r' || pr.id, d.number, pr.return_date, -pr.debt_reduction,
                d.created_at, pr.total_refund, pr.number AS return_number, pr.debt_reduction,
                (SELECT SUM(pri.qty) FROM purchase_return_items pri WHERE pri.return_id = pr.id),
                NULL,
                (SELECT acc.name FROM transactions t
                   LEFT JOIN accounts acc ON acc.id = t.account_id
                  WHERE t.ref_type = 'purchase_return' AND t.ref_id = pr.id
                    AND t.direction = 'in' AND t.reverses_id IS NULL LIMIT 1),
                (SELECT acc.code FROM transactions t
                   LEFT JOIN accounts acc ON acc.id = t.account_id
                  WHERE t.ref_type = 'purchase_return' AND t.ref_id = pr.id
                    AND t.direction = 'in' AND t.reverses_id IS NULL LIMIT 1),
                ru.name, NULL, d.remaining, pr.reason, 1
         FROM purchase_returns pr
         JOIN doc d ON d.id = pr.purchase_invoice_id
         LEFT JOIN users ru ON ru.id = pr.created_by
         UNION ALL
         SELECT 'payment', 'a' || a.id, d.number, t.at, -a.amount,
                d.created_at, NULL, NULL, NULL, NULL, t.ref_type,
                acc.name, acc.code, tu.name, sc.due_date, d.remaining, t.description, 2
         FROM payment_allocations a
         JOIN doc d ON d.id = a.doc_id AND a.doc_type = 'purchase_invoice'
         JOIN transactions t ON t.id = a.transaction_id
         LEFT JOIN accounts acc ON acc.id = t.account_id
         LEFT JOIN users tu ON tu.id = t.user_id
         LEFT JOIN supplier_payment_schedule sc ON sc.payment_transaction_id = t.id
         UNION ALL
         SELECT 'schedule', 's' || sc.id, NULL, sc.due_date, 0,
                NULL, NULL, NULL, NULL, NULL,
                NULL, NULL, NULL, su.name, sc.due_date, NULL, sc.note, 3
         FROM supplier_payment_schedule sc
         LEFT JOIN users su ON su.id = sc.created_by
         WHERE sc.supplier_id = @sid
       )
       SELECT key, at, type, number, amount, created_at, refund_amount, return_number,
              debt_reduction, item_count, origin, account_name, account_code, recorder, schedule_due_date,
              doc_remaining, notes
       FROM events
       ORDER BY substr(at, 1, 10), sort, CAST(substr(key, 2) AS INTEGER)`,
    )
    .all({ sid: supplierId }) as SupplierStatementEvent[];
}

/** Suppliers with debt, largest first, with the oldest open invoice date. */
export function supplierDebts(db: Db): Array<{
  id: number;
  name: string;
  remaining: number;
  oldest_invoice_date: string | null;
}> {
  return db
    .prepare(
      `SELECT id, name, remaining, oldest_invoice_date FROM (
         SELECT s.id, s.name,
                (SELECT COALESCE(SUM(pi.total
                                      - COALESCE((SELECT SUM(a.amount) FROM payment_allocations a WHERE a.doc_type = 'purchase_invoice' AND a.doc_id = pi.id), 0)
                                      - COALESCE((SELECT SUM(pr.debt_reduction) FROM purchase_returns pr WHERE pr.purchase_invoice_id = pi.id), 0)), 0)
                 FROM purchase_invoices pi
                 WHERE pi.supplier_id = s.id AND pi.status <> 'void') AS remaining,
                (SELECT MIN(pi.invoice_date) FROM purchase_invoices pi
                 WHERE pi.supplier_id = s.id AND pi.status = 'posted'
                   AND pi.total
                       - COALESCE((SELECT SUM(a.amount) FROM payment_allocations a WHERE a.doc_type = 'purchase_invoice' AND a.doc_id = pi.id), 0)
                       - COALESCE((SELECT SUM(pr.debt_reduction) FROM purchase_returns pr WHERE pr.purchase_invoice_id = pi.id), 0) > 0) AS oldest_invoice_date
         FROM suppliers s
         WHERE s.is_active = 1
       ) WHERE remaining > 0
       ORDER BY remaining DESC, oldest_invoice_date, id`,
    )
    .all() as Array<{ id: number; name: string; remaining: number; oldest_invoice_date: string | null }>;
}

/**
 * Has any allocation beyond the first payment? The first payment's allocations point to the
 * document's original transactions (ref_type = docType); anything else (e.g., supplier payments)
 * means the supplier paid extra — voiding is blocked while these exist.
 */
export function hasLaterAllocations(db: Db, docType: DocType, docId: number): boolean {
  return (
    db
      .prepare(
        `SELECT 1 FROM payment_allocations a
         WHERE a.doc_type = ? AND a.doc_id = ?
           AND NOT EXISTS (SELECT 1 FROM transactions t WHERE t.id = a.transaction_id AND t.ref_type = ?)
         LIMIT 1`,
      )
      .get(docType, docId, docType) !== undefined
  );
}
