-- cashier:foreign_keys=off
-- 0032: allow opening stock rows to be recorded as stock movements.
-- Schema only: no row is changed. The table is rebuilt because SQLite cannot ALTER a CHECK.
-- import_opening = opening balance from an Excel batch; opening_balance = single product form.
-- import_reversal = exact reversing row when an import batch is cancelled.

CREATE TABLE stock_movements_new (
  id INTEGER PRIMARY KEY,
  product_id INTEGER NOT NULL REFERENCES products(id),
  qty_change INTEGER NOT NULL,               -- + in, - out
  reason TEXT NOT NULL CHECK (reason IN
    ('purchase','sale','purchase_void','sale_void','sale_return','purchase_return','repair_use','adjustment','stocktake',
     'import_opening','opening_balance','import_reversal')),
  ref_type TEXT, ref_id INTEGER,
  unit_cost INTEGER,
  at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TEMP TABLE z32_before(n INTEGER, qty INTEGER);
INSERT INTO z32_before
SELECT COUNT(*), COALESCE(SUM(qty_change), 0) FROM stock_movements;

INSERT INTO stock_movements_new(id, product_id, qty_change, reason, ref_type, ref_id, unit_cost, at)
SELECT id, product_id, qty_change, reason, ref_type, ref_id, unit_cost, at FROM stock_movements;

DROP TABLE stock_movements;
ALTER TABLE stock_movements_new RENAME TO stock_movements;

CREATE INDEX idx_stockmov_product ON stock_movements(product_id);
CREATE INDEX idx_stockmov_product_qty ON stock_movements(product_id, qty_change);
CREATE INDEX idx_stockmov_at_id ON stock_movements(at, id);
CREATE INDEX idx_stockmov_reason_at_id ON stock_movements(reason, at, id);
CREATE INDEX idx_stockmov_product_at_id ON stock_movements(product_id, at, id);

CREATE TEMP TABLE z32_check(dummy INTEGER);
CREATE TEMP TRIGGER z32_verify BEFORE INSERT ON z32_check
WHEN (SELECT COUNT(*) FROM stock_movements) <> (SELECT n FROM z32_before)
  OR (SELECT COALESCE(SUM(qty_change), 0) FROM stock_movements) <> (SELECT qty FROM z32_before)
  OR EXISTS (
    SELECT 1 FROM stock_movements
    WHERE reason NOT IN
      ('purchase','sale','purchase_void','sale_void','sale_return','purchase_return','repair_use','adjustment','stocktake',
       'import_opening','opening_balance','import_reversal')
  )
BEGIN
  SELECT RAISE(ABORT, '0032: stock movement rows changed while rebuilding reasons');
END;
INSERT INTO z32_check(dummy) VALUES (1);
DROP TRIGGER z32_verify;
DROP TABLE z32_check;
DROP TABLE z32_before;
