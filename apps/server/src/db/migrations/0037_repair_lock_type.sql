-- 0037: explicit lock type for repair tickets (task: lock code as PIN/password or gesture).
-- 'none'    => the device came without a lock.
-- 'text'    => PIN or password kept in lock_code (trimmed, max 32 chars).
-- 'pattern' => gesture kept in lock_code as "1-5-9-8": dot numbers 1..9 on a 3x3 grid,
--              numbered from top-right to bottom-left (RTL): 1=top-right, 3=top-left,
--              7=bottom-right, 9=bottom-left; 4 to 9 dots, no repeats.
-- Metadata only: no money row, invoice, stock movement or payment is touched.

ALTER TABLE repair_tickets ADD COLUMN lock_type TEXT NOT NULL DEFAULT 'text'
  CHECK (lock_type IN ('none', 'text', 'pattern'));

-- Old rows that never had a code are "no lock"; rows with a code stay as before ('text').
UPDATE repair_tickets SET lock_type = 'none' WHERE lock_code IS NULL;

-- Verification: RAISE() is only valid in a trigger, so use the project's temp-trigger pattern.
CREATE TEMP TABLE z37_check(dummy INTEGER);

CREATE TEMP TRIGGER z37_verify_column BEFORE INSERT ON z37_check
WHEN NOT EXISTS (
  SELECT 1 FROM pragma_table_info('repair_tickets') WHERE name = 'lock_type'
)
BEGIN
  SELECT RAISE(ABORT, '0037: repair_tickets.lock_type missing');
END;

CREATE TEMP TRIGGER z37_verify_none BEFORE INSERT ON z37_check
WHEN EXISTS (
  SELECT 1 FROM repair_tickets WHERE lock_type = 'none' AND lock_code IS NOT NULL
)
BEGIN
  SELECT RAISE(ABORT, '0037: none lock carries a code');
END;

CREATE TEMP TRIGGER z37_verify_no_code BEFORE INSERT ON z37_check
WHEN EXISTS (
  SELECT 1 FROM repair_tickets WHERE lock_code IS NULL AND lock_type <> 'none'
)
BEGIN
  SELECT RAISE(ABORT, '0037: ticket without a code is not none');
END;

CREATE TEMP TRIGGER z37_verify_values BEFORE INSERT ON z37_check
WHEN EXISTS (
  SELECT 1 FROM repair_tickets WHERE lock_type NOT IN ('none', 'text', 'pattern')
)
BEGIN
  SELECT RAISE(ABORT, '0037: invalid lock_type');
END;

INSERT INTO z37_check(dummy) VALUES (1);
DROP TABLE z37_check;
