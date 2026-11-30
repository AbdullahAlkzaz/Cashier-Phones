-- cashier:foreign_keys=off
-- 0034: customer debts (schema only). No old money row is edited or deleted.
-- A customer opening is a debt document with no cash transaction; collections are allocated
-- through payment_allocations just like supplier payments. The only table rebuilt is
-- payment_allocations, because SQLite cannot ALTER its doc_type CHECK. Every old row is copied
-- with the same id, transaction and amount, and the copy is verified before the migration ends.

ALTER TABLE customers ADD COLUMN is_active INTEGER NOT NULL DEFAULT 1;
ALTER TABLE customers ADD COLUMN credit_limit INTEGER NOT NULL DEFAULT 0 CHECK (credit_limit >= 0);

CREATE TABLE customer_openings (
  id INTEGER PRIMARY KEY,
  customer_id INTEGER NOT NULL REFERENCES customers(id),
  opening_date TEXT NOT NULL,
  total INTEGER NOT NULL CHECK (total > 0),
  notes TEXT,
  created_by INTEGER REFERENCES users(id),
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX idx_customer_openings_customer ON customer_openings(customer_id, opening_date, id);
CREATE INDEX idx_customers_active_name ON customers(is_active, name);

CREATE TEMP TABLE z34_before(n INTEGER, amount INTEGER);
INSERT INTO z34_before(n, amount)
SELECT COUNT(*), COALESCE(SUM(amount), 0) FROM payment_allocations;

CREATE TABLE payment_allocations_new (
  id INTEGER PRIMARY KEY,
  party_type TEXT NOT NULL CHECK (party_type IN ('supplier','customer')),
  doc_type TEXT NOT NULL CHECK (doc_type IN ('purchase_invoice','sales_invoice','customer_opening')),
  doc_id INTEGER NOT NULL,
  transaction_id INTEGER NOT NULL REFERENCES transactions(id),
  amount INTEGER NOT NULL CHECK (amount > 0),
  at TEXT NOT NULL DEFAULT (datetime('now'))
);

INSERT INTO payment_allocations_new(id, party_type, doc_type, doc_id, transaction_id, amount, at)
SELECT id, party_type, doc_type, doc_id, transaction_id, amount, at FROM payment_allocations;

DROP TABLE payment_allocations;
ALTER TABLE payment_allocations_new RENAME TO payment_allocations;

CREATE INDEX idx_alloc_doc ON payment_allocations(doc_type, doc_id);
CREATE INDEX idx_alloc_tx  ON payment_allocations(transaction_id);
CREATE INDEX idx_alloc_party_doc ON payment_allocations(party_type, doc_type, doc_id);

CREATE TEMP TABLE z34_check(dummy INTEGER);
CREATE TEMP TRIGGER z34_verify_rows BEFORE INSERT ON z34_check
WHEN (SELECT COUNT(*) FROM payment_allocations) <> (SELECT n FROM z34_before)
  OR (SELECT COALESCE(SUM(amount), 0) FROM payment_allocations) <> (SELECT amount FROM z34_before)
BEGIN
  SELECT RAISE(ABORT, '0034: payment allocation rows changed while adding customer_opening');
END;
CREATE TEMP TRIGGER z34_verify_docs BEFORE INSERT ON z34_check
WHEN EXISTS (
  SELECT 1 FROM payment_allocations
  WHERE doc_type NOT IN ('purchase_invoice','sales_invoice','customer_opening')
     OR party_type NOT IN ('supplier','customer')
     OR amount <= 0
)
BEGIN
  SELECT RAISE(ABORT, '0034: invalid payment allocation after rebuild');
END;
INSERT INTO z34_check(dummy) VALUES (1);
DROP TRIGGER z34_verify_rows;
DROP TRIGGER z34_verify_docs;
DROP TABLE z34_check;
DROP TABLE z34_before;
