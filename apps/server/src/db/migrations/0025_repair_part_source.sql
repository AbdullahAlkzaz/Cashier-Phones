-- 0025: distinguish three sources of repair parts (task 004 Addendum B / maintenance flow).
-- 'stock'      => taken from shop stock via FIFO (unchanged behaviour).
-- 'customer'   => part supplied with the device: no stock, no cost, no money row.
-- 'external'   => bought outside the shop: owner fills the cost later (old non-stock rows).
-- Metadata only: no money row, invoice or stock movement is edited or deleted.

ALTER TABLE repair_parts ADD COLUMN source TEXT NOT NULL DEFAULT 'stock'
  CHECK (source IN ('stock', 'customer', 'external'));

-- Existing parts with a product came from stock; the rest were written as external parts.
UPDATE repair_parts SET source = 'external' WHERE product_id IS NULL;

-- Verification: RAISE() is only valid in a trigger, so use the project's temp-trigger pattern.
CREATE TEMP TABLE z25_check(dummy INTEGER);

CREATE TEMP TRIGGER z25_verify_column BEFORE INSERT ON z25_check
WHEN NOT EXISTS (
  SELECT 1 FROM pragma_table_info('repair_parts') WHERE name = 'source'
)
BEGIN
  SELECT RAISE(ABORT, '0025: repair_parts.source missing');
END;

CREATE TEMP TRIGGER z25_verify_stock BEFORE INSERT ON z25_check
WHEN EXISTS (
  SELECT 1 FROM repair_parts WHERE source = 'stock' AND product_id IS NULL
)
BEGIN
  SELECT RAISE(ABORT, '0025: stock part without product_id');
END;

CREATE TEMP TRIGGER z25_verify_customer BEFORE INSERT ON z25_check
WHEN EXISTS (
  SELECT 1 FROM repair_parts
  WHERE source = 'customer'
    AND (product_id IS NOT NULL OR unit_cost <> 0 OR cost_total <> 0)
)
BEGIN
  SELECT RAISE(ABORT, '0025: customer part carries stock or cost');
END;

CREATE TEMP TRIGGER z25_verify_external BEFORE INSERT ON z25_check
WHEN EXISTS (
  SELECT 1 FROM repair_parts WHERE source = 'external' AND product_id IS NOT NULL
)
BEGIN
  SELECT RAISE(ABORT, '0025: external part carries product_id');
END;

INSERT INTO z25_check(dummy) VALUES (1);
DROP TABLE z25_check;
