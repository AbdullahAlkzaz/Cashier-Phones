-- 0021: owner draws are not an expense.
-- Adds an explicit flag to expense categories instead of reusing `kind`, so future profit
-- reports can exclude the owner's drawings while every existing category keeps affecting profit.
-- No old money row is changed.

ALTER TABLE expense_categories ADD COLUMN affects_profit INTEGER NOT NULL DEFAULT 1;

INSERT INTO expense_categories(name, is_recurring, affects_profit)
VALUES ('مسحوبات المالك', 0, 0);

-- Verification: the new category exists with affects_profit = 0, and every other category has 1.
-- Raises ABORT inside the migration transaction if anything else is found.
CREATE TEMP TABLE z21_check(dummy INTEGER);
CREATE TEMP TRIGGER z21_verify BEFORE INSERT ON z21_check
WHEN (SELECT COUNT(*) FROM expense_categories WHERE name = 'مسحوبات المالك' AND affects_profit = 0) <> 1
  OR EXISTS (SELECT 1 FROM expense_categories WHERE name <> 'مسحوبات المالك' AND affects_profit <> 1)
  OR (SELECT affects_profit FROM expense_categories WHERE name = 'مسحوبات المالك') IS NULL
BEGIN
  SELECT RAISE(ABORT, '0021: owner-draw category verification failed');
END;
INSERT INTO z21_check(dummy) VALUES (1);
DROP TABLE z21_check;
