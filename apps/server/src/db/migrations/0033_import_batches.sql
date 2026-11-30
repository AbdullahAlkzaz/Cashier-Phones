-- 0033: import batches and their product/lot links. Schema only.
-- The batch number is its id; no counter row is inserted by this migration.

CREATE TABLE import_batches (
  id INTEGER PRIMARY KEY,
  file_name TEXT NOT NULL,
  file_hash TEXT NOT NULL,
  mode TEXT NOT NULL CHECK (mode IN ('create_only','create_update')),
  create_categories INTEGER NOT NULL DEFAULT 0,
  new_count INTEGER NOT NULL DEFAULT 0,
  updated_count INTEGER NOT NULL DEFAULT 0,
  skipped_count INTEGER NOT NULL DEFAULT 0,
  error_count INTEGER NOT NULL DEFAULT 0,
  warning_count INTEGER NOT NULL DEFAULT 0,
  opening_value INTEGER NOT NULL DEFAULT 0 CHECK (opening_value >= 0),
  created_by_user_id INTEGER REFERENCES users(id),
  created_by_device_id INTEGER REFERENCES devices(id),
  created_at TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'completed' CHECK (status IN ('completed','cancelled')),
  cancelled_at TEXT,
  cancelled_by_user_id INTEGER REFERENCES users(id)
);
CREATE INDEX idx_import_batches_created ON import_batches(created_at, id);
CREATE INDEX idx_import_batches_hash ON import_batches(file_hash);

CREATE TABLE import_batch_items (
  id INTEGER PRIMARY KEY,
  batch_id INTEGER NOT NULL REFERENCES import_batches(id) ON DELETE CASCADE,
  product_id INTEGER NOT NULL REFERENCES products(id),
  action TEXT NOT NULL CHECK (action IN ('new','updated')),
  lot_id INTEGER REFERENCES stock_lots(id),
  opening_qty INTEGER NOT NULL DEFAULT 0,
  unit_cost INTEGER NOT NULL DEFAULT 0,
  notes TEXT
);
CREATE INDEX idx_import_batch_items_batch ON import_batch_items(batch_id);
CREATE INDEX idx_import_batch_items_product ON import_batch_items(product_id);

CREATE TEMP TABLE z33_check(dummy INTEGER);
CREATE TEMP TRIGGER z33_verify BEFORE INSERT ON z33_check
WHEN NOT EXISTS (SELECT 1 FROM sqlite_master WHERE type='table' AND name='import_batches')
  OR NOT EXISTS (SELECT 1 FROM sqlite_master WHERE type='table' AND name='import_batch_items')
BEGIN
  SELECT RAISE(ABORT, '0033: import batch tables are missing');
END;
INSERT INTO z33_check(dummy) VALUES (1);
DROP TRIGGER z33_verify;
DROP TABLE z33_check;
