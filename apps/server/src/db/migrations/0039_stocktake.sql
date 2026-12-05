-- 0039: stocktake workflow (open -> count -> review -> owner approves).
-- stock_counts / stock_count_items already exist from 0001 and nothing wrote to them before, so this only
-- ADDs columns and one table. No stock, phone or cash row is changed by this migration.
-- "In review" is counting_closed_at IS NOT NULL while status stays 'open', so the status CHECK is untouched.

ALTER TABLE stock_counts ADD COLUMN counting_closed_at TEXT;
ALTER TABLE stock_counts ADD COLUMN cancelled_at TEXT;
ALTER TABLE stock_counts ADD COLUMN cancel_reason TEXT;
ALTER TABLE stock_counts ADD COLUMN shortage_cost INTEGER NOT NULL DEFAULT 0;   -- piasters, set at approval
ALTER TABLE stock_counts ADD COLUMN surplus_cost INTEGER NOT NULL DEFAULT 0;    -- piasters, set at approval

ALTER TABLE stock_count_items ADD COLUMN counted_at TEXT;
ALTER TABLE stock_count_items ADD COLUMN unit_cost INTEGER;      -- cost used when the difference was applied
ALTER TABLE stock_count_items ADD COLUMN applied_delta INTEGER;  -- stock quantity actually posted (products)
ALTER TABLE stock_count_items ADD COLUMN resolution TEXT CHECK (resolution IS NULL OR resolution IN (
  'applied', 'unchanged', 'skipped_changed', 'skipped_uncounted',
  'found', 'missing_marked', 'skipped_not_in_stock', 'anomaly_noted'
));

-- A scanned IMEI that matches no phone: kept for the owner to investigate, never turned into a phone.
CREATE TABLE stock_count_unknowns (
  id INTEGER PRIMARY KEY,
  count_id INTEGER NOT NULL REFERENCES stock_counts(id),
  imei TEXT NOT NULL,
  at TEXT NOT NULL,
  UNIQUE(count_id, imei)
);

-- Only one session may be open at a time, so two counts never compare against moving stock together.
CREATE UNIQUE INDEX uq_stock_counts_one_open ON stock_counts(status) WHERE status = 'open';
CREATE INDEX idx_sci_product ON stock_count_items(product_id) WHERE product_id IS NOT NULL;
CREATE INDEX idx_sci_phone ON stock_count_items(phone_id) WHERE phone_id IS NOT NULL;
