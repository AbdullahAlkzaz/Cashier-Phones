-- Supplier debts — Part B of task 001 (migration 0015).
-- A. Schema: allocations table + debt_reduction columns on the return docs.
CREATE TABLE payment_allocations (
  id INTEGER PRIMARY KEY,
  party_type TEXT NOT NULL CHECK (party_type IN ('supplier','customer')),
  doc_type TEXT NOT NULL CHECK (doc_type IN ('purchase_invoice','sales_invoice')),
  doc_id INTEGER NOT NULL,
  transaction_id INTEGER NOT NULL REFERENCES transactions(id),
  amount INTEGER NOT NULL CHECK (amount > 0),
  at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX idx_alloc_doc ON payment_allocations(doc_type, doc_id);
CREATE INDEX idx_alloc_tx  ON payment_allocations(transaction_id);
ALTER TABLE purchase_returns ADD COLUMN debt_reduction INTEGER NOT NULL DEFAULT 0;
ALTER TABLE sales_returns    ADD COLUMN debt_reduction INTEGER NOT NULL DEFAULT 0;

-- B. Backfill: old invoices are all fully paid — insert one allocation per original (non-reversing)
-- transaction, linked to the invoice document.
INSERT INTO payment_allocations(party_type, doc_type, doc_id, transaction_id, amount)
SELECT 'supplier', 'purchase_invoice', pi.id, t.id, t.amount
FROM transactions t
JOIN purchase_invoices pi ON pi.id = t.ref_id
WHERE t.ref_type = 'purchase_invoice'
  AND t.reverses_id IS NULL
  AND pi.status <> 'void';
INSERT INTO payment_allocations(party_type, doc_type, doc_id, transaction_id, amount)
SELECT 'customer', 'sales_invoice', si.id, t.id, t.amount
FROM transactions t
JOIN sales_invoices si ON si.id = t.ref_id
WHERE t.ref_type = 'sales_invoice'
  AND t.reverses_id IS NULL
  AND si.status <> 'void';

-- C. Verification: every non-void invoice must have remaining = 0 (total − allocations − return
-- reductions), otherwise abort and list the invoice numbers. (json() throws on the malformed text
-- when the condition holds; the caller rolls the migration back.)
SELECT json(CASE WHEN (SELECT COUNT(*) FROM purchase_invoices pi
                       WHERE pi.status <> 'void'
                         AND (pi.total
                              - COALESCE((SELECT SUM(a.amount) FROM payment_allocations a
                                          WHERE a.doc_type = 'purchase_invoice' AND a.doc_id = pi.id), 0)
                              - COALESCE((SELECT SUM(pr.debt_reduction) FROM purchase_returns pr
                                          WHERE pr.purchase_invoice_id = pi.id), 0)) <> 0) > 0
                 THEN 'MIGRATION_0015_UNSETTLED_PURCHASE_INVOICES:' ||
                      (SELECT group_concat(pi.id, ',') FROM purchase_invoices pi
                       WHERE pi.status <> 'void'
                         AND (pi.total
                              - COALESCE((SELECT SUM(a.amount) FROM payment_allocations a
                                          WHERE a.doc_type = 'purchase_invoice' AND a.doc_id = pi.id), 0)
                              - COALESCE((SELECT SUM(pr.debt_reduction) FROM purchase_returns pr
                                          WHERE pr.purchase_invoice_id = pi.id), 0)) <> 0)
                 ELSE '[]' END);
SELECT json(CASE WHEN (SELECT COUNT(*) FROM sales_invoices si
                       WHERE si.status <> 'void'
                         AND (si.total
                              - COALESCE((SELECT SUM(a.amount) FROM payment_allocations a
                                          WHERE a.doc_type = 'sales_invoice' AND a.doc_id = si.id), 0)
                              - COALESCE((SELECT SUM(sr.debt_reduction) FROM sales_returns sr
                                          WHERE sr.sales_invoice_id = si.id), 0)) <> 0) > 0
                 THEN 'MIGRATION_0015_UNSETTLED_SALES_INVOICES:' ||
                      (SELECT group_concat(si.id, ',') FROM sales_invoices si
                       WHERE si.status <> 'void'
                         AND (si.total
                              - COALESCE((SELECT SUM(a.amount) FROM payment_allocations a
                                          WHERE a.doc_type = 'sales_invoice' AND a.doc_id = si.id), 0)
                              - COALESCE((SELECT SUM(sr.debt_reduction) FROM sales_returns sr
                                          WHERE sr.sales_invoice_id = si.id), 0)) <> 0)
                 ELSE '[]' END);
