-- 0026: optional invoice photo for one expense row (expenses are transaction rows, not a separate table).
-- One nullable column only: the relative WebP path under data/images/expenses.
-- The 200px thumbnail path is derived from this name by the service, so no second column is needed.
-- Metadata only: no money row is added, edited or deleted, and old rows stay NULL.

ALTER TABLE transactions ADD COLUMN expense_image_path TEXT;

-- Verification: RAISE() is only valid in a trigger, so use the project's temp-trigger pattern.
CREATE TEMP TABLE z26_check(dummy INTEGER);

CREATE TEMP TRIGGER z26_verify_column BEFORE INSERT ON z26_check
WHEN NOT EXISTS (
  SELECT 1 FROM pragma_table_info('transactions')
  WHERE name = 'expense_image_path' AND "notnull" = 0 AND dflt_value IS NULL
)
BEGIN
  SELECT RAISE(ABORT, '0026: transactions.expense_image_path missing or not nullable');
END;

INSERT INTO z26_check(dummy) VALUES (1);
DROP TABLE z26_check;
