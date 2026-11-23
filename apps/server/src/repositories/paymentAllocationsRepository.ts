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

/** Signed document debt: total − Σ allocations − Σ return reductions. Never stored — computed. */
export function invoiceRemaining(db: Db, docType: DocType, docId: number): number {
  const doc = (
    docType === "purchase_invoice"
      ? db.prepare("SELECT total FROM purchase_invoices WHERE id = ?").get(docId)
      : db.prepare("SELECT total FROM sales_invoices WHERE id = ?").get(docId)
  ) as { total: number } | undefined;
  if (!doc) return 0;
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

export function deleteForDoc(db: Db, docType: DocType, docId: number): void {
  db.prepare("DELETE FROM payment_allocations WHERE doc_type = ? AND doc_id = ?").run(docType, docId);
}
