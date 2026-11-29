-- 0027: scheduled supplier payments and supplier categories.
-- A schedule row is a plan only: it never creates a transactions row and never changes a supplier balance.
-- Money stays INTEGER piasters; due_date is a Cairo calendar day (YYYY-MM-DD).
-- created_at/created_by follow the actor columns introduced in 0023 (nullable actor, never backfilled).

CREATE TABLE supplier_payment_schedule (
  id INTEGER PRIMARY KEY,
  supplier_id INTEGER NOT NULL REFERENCES suppliers(id),
  due_date TEXT NOT NULL,                       -- the current (possibly postponed) due day
  original_due_date TEXT NOT NULL,              -- first due day; written once at insert, never changed by postpone
  postpone_count INTEGER NOT NULL DEFAULT 0,
  amount INTEGER NOT NULL CHECK (amount > 0),   -- piasters
  note TEXT,
  status TEXT NOT NULL DEFAULT 'scheduled' CHECK (status IN ('scheduled','paid','cancelled')),
  payment_transaction_id INTEGER REFERENCES transactions(id), -- set when a real payment is allocated
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  created_by INTEGER
);
CREATE INDEX idx_supplier_schedule_due ON supplier_payment_schedule(due_date, status);
CREATE INDEX idx_supplier_schedule_supplier ON supplier_payment_schedule(supplier_id, status);

-- NULL means "not categorised"; old suppliers keep their data untouched.
ALTER TABLE suppliers ADD COLUMN categories TEXT;

-- Verification: RAISE() is only valid inside a trigger, so use the project's temp-trigger pattern.
CREATE TEMP TABLE z27_check(dummy INTEGER);

CREATE TEMP TRIGGER z27_verify_table BEFORE INSERT ON z27_check
WHEN NOT EXISTS (
  SELECT 1 FROM pragma_table_info('supplier_payment_schedule')
  WHERE name = 'original_due_date' AND "notnull" = 1
)
BEGIN
  SELECT RAISE(ABORT, '0027: supplier_payment_schedule.original_due_date missing');
END;

CREATE TEMP TRIGGER z27_verify_amount BEFORE INSERT ON z27_check
WHEN NOT EXISTS (
  SELECT 1 FROM pragma_table_info('supplier_payment_schedule')
  WHERE name = 'amount' AND "notnull" = 1
)
BEGIN
  SELECT RAISE(ABORT, '0027: supplier_payment_schedule.amount missing');
END;

CREATE TEMP TRIGGER z27_verify_categories BEFORE INSERT ON z27_check
WHEN NOT EXISTS (
  SELECT 1 FROM pragma_table_info('suppliers')
  WHERE name = 'categories' AND "notnull" = 0 AND dflt_value IS NULL
)
BEGIN
  SELECT RAISE(ABORT, '0027: suppliers.categories missing or not nullable');
END;

INSERT INTO z27_check(dummy) VALUES (1);
DROP TABLE z27_check;
