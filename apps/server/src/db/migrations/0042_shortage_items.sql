-- 0042: saved/manual shortage list items (task 010 phase 2). Tables only, no data.
CREATE TABLE shortage_items (
  id INTEGER PRIMARY KEY,
  product_id INTEGER NOT NULL REFERENCES products(id),
  qty_needed INTEGER NOT NULL CHECK (qty_needed > 0),
  supplier_id INTEGER REFERENCES suppliers(id),
  note TEXT,
  status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'ordered')),
  created_by INTEGER REFERENCES users(id),
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  ordered_at TEXT
);
-- One open saved row per product (manual rows can be re-opened after ordered).
CREATE UNIQUE INDEX idx_shortage_items_open_product
  ON shortage_items(product_id)
  WHERE status = 'open';
CREATE INDEX idx_shortage_items_status_product
  ON shortage_items(status, product_id);
CREATE INDEX idx_shortage_items_supplier
  ON shortage_items(supplier_id);
