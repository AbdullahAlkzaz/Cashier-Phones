-- 0029: link sale payments to their invoices (task 001 follow-up).
-- Old cash rows are never touched. One allocation is added per original, non-reversing sale
-- transaction that has no allocation yet, so invoiceRemaining() (allocations + returns) agrees
-- with the cash already collected. Mixed payments produce one allocation per posted split.

INSERT INTO payment_allocations(party_type, doc_type, doc_id, transaction_id, amount)
SELECT 'customer', 'sales_invoice', t.ref_id, t.id, t.amount
FROM transactions t
JOIN sales_invoices si ON si.id = t.ref_id
WHERE t.ref_type = 'sales_invoice'
  AND t.reverses_id IS NULL
  AND si.status <> 'void'
  AND NOT EXISTS (
    SELECT 1 FROM payment_allocations a
    WHERE a.doc_type = 'sales_invoice'
      AND a.doc_id = t.ref_id
      AND a.transaction_id = t.id
  );

CREATE TEMP TABLE z29_check(dummy INTEGER);

CREATE TEMP TRIGGER z29_verify_remaining BEFORE INSERT ON z29_check
WHEN EXISTS (
  SELECT 1 FROM (
    SELECT si.id,
           si.total
             - COALESCE((SELECT SUM(a.amount) FROM payment_allocations a
                         WHERE a.doc_type = 'sales_invoice' AND a.doc_id = si.id), 0)
             - COALESCE((SELECT SUM(sr.debt_reduction) FROM sales_returns sr
                         WHERE sr.sales_invoice_id = si.id), 0) AS remaining,
           si.total
    FROM sales_invoices si
    WHERE si.status <> 'void'
  ) x
  WHERE x.remaining < 0 OR x.remaining > x.total
)
BEGIN
  SELECT RAISE(ABORT, '0029: a sales invoice has remaining < 0 or > total after backfill');
END;

CREATE TEMP TRIGGER z29_verify_no_duplicate BEFORE INSERT ON z29_check
WHEN EXISTS (
  SELECT 1 FROM (
    SELECT doc_type, doc_id, transaction_id
    FROM payment_allocations
    GROUP BY doc_type, doc_id, transaction_id
    HAVING COUNT(*) > 1
  ) d
)
BEGIN
  SELECT RAISE(ABORT, '0029: duplicate payment allocation');
END;

INSERT INTO z29_check(dummy) VALUES (1);

DROP TRIGGER z29_verify_remaining;
DROP TRIGGER z29_verify_no_duplicate;
DROP TABLE z29_check;
