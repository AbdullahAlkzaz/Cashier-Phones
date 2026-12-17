-- 0043: purchase orders (drafts). No stock, no transactions, no supplier debt. Tables/counter/nullable link only.
CREATE TABLE purchase_orders (
  id INTEGER PRIMARY KEY,
  number INTEGER NOT NULL UNIQUE,
  request_id TEXT UNIQUE,
  supplier_id INTEGER NOT NULL REFERENCES suppliers(id),
  kind TEXT NOT NULL CHECK (kind IN ('products', 'phones')),
  status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'converted', 'cancelled')),
  note TEXT,
  created_by INTEGER,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  closed_at TEXT
);
CREATE INDEX idx_purchase_orders_supplier_status ON purchase_orders(supplier_id, status);
CREATE INDEX idx_purchase_orders_status_created ON purchase_orders(status, created_at, id);

CREATE TABLE purchase_order_items (
  id INTEGER PRIMARY KEY,
  order_id INTEGER NOT NULL REFERENCES purchase_orders(id) ON DELETE CASCADE,
  product_id INTEGER REFERENCES products(id),
  device_model_id INTEGER REFERENCES device_models(id),
  description TEXT,
  qty_ordered INTEGER NOT NULL CHECK (qty_ordered > 0),
  qty_received INTEGER NOT NULL DEFAULT 0 CHECK (qty_received >= 0),
  note TEXT,
  CHECK ((product_id IS NOT NULL AND device_model_id IS NULL) OR (product_id IS NULL AND device_model_id IS NOT NULL)),
  CHECK (qty_received <= qty_ordered)
);
CREATE UNIQUE INDEX idx_purchase_order_items_product ON purchase_order_items(order_id, product_id) WHERE product_id IS NOT NULL;
CREATE UNIQUE INDEX idx_purchase_order_items_model ON purchase_order_items(order_id, device_model_id) WHERE device_model_id IS NOT NULL;
CREATE INDEX idx_purchase_order_items_order ON purchase_order_items(order_id);

-- Link invoice to the source order (nullable; existing invoices untouched).
ALTER TABLE purchase_invoices ADD COLUMN purchase_order_id INTEGER REFERENCES purchase_orders(id);
CREATE INDEX idx_purchase_invoices_order ON purchase_invoices(purchase_order_id);

-- Separate gap-free counter for purchase order numbers.
INSERT INTO counters(name, last_value) VALUES ('purchase_order', 0);
