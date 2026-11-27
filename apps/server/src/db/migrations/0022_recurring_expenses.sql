-- 0022: recurring expenses (rent, electricity, internet, salaries...).
-- Adds definitions and one row per handled period. Status is never stored; it is computed
-- in packages/shared/src/recurring.ts from the Cairo calendar date.
-- No old money row is changed.

CREATE TABLE recurring_expenses (
  id INTEGER PRIMARY KEY,
  name TEXT NOT NULL,
  category_id INTEGER NOT NULL REFERENCES expense_categories(id),
  amount INTEGER NOT NULL CHECK (amount >= 0),       -- estimate when is_variable = 1
  is_variable INTEGER NOT NULL DEFAULT 0,
  period TEXT NOT NULL CHECK (period IN ('weekly','monthly','yearly')),
  due_day INTEGER NOT NULL,                          -- weekly 0-6, monthly 1-28, yearly 1-28
  due_month INTEGER,                                 -- yearly only, 1-12
  default_account TEXT,                              -- account code, e.g. 'main'
  business_unit TEXT NOT NULL DEFAULT 'shop',
  remind_days_before INTEGER NOT NULL DEFAULT 3,
  start_date TEXT NOT NULL,                          -- first period that can be due (YYYY-MM-DD, Africa/Cairo)
  is_active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE recurring_expense_payments (
  id INTEGER PRIMARY KEY,
  recurring_id INTEGER NOT NULL REFERENCES recurring_expenses(id),
  period_key TEXT NOT NULL,                          -- '2026-12' monthly, '2026-W49' weekly, '2026' yearly
  transaction_id INTEGER REFERENCES transactions(id),-- NULL when the period was skipped
  skipped INTEGER NOT NULL DEFAULT 0,
  amount INTEGER NOT NULL DEFAULT 0,
  paid_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE (recurring_id, period_key)
);

CREATE INDEX idx_recurring_payments_item ON recurring_expense_payments(recurring_id);

-- Verification: both tables exist and are empty on a fresh installation.
-- Raises ABORT inside the migration transaction if anything else is found.
CREATE TEMP TABLE z22_check(dummy INTEGER);
CREATE TEMP TRIGGER z22_verify BEFORE INSERT ON z22_check
WHEN (SELECT COUNT(*) FROM sqlite_master WHERE type='table' AND name='recurring_expenses') <> 1
  OR (SELECT COUNT(*) FROM sqlite_master WHERE type='table' AND name='recurring_expense_payments') <> 1
  OR (SELECT COUNT(*) FROM recurring_expenses) <> 0
  OR (SELECT COUNT(*) FROM recurring_expense_payments) <> 0
BEGIN
  SELECT RAISE(ABORT, '0022: recurring expenses verification failed');
END;
INSERT INTO z22_check(dummy) VALUES (1);
DROP TABLE z22_check;
