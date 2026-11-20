-- 0008: FIFO cost lots for regular products.
-- Every purchase line is a lot; a sale line consumes the oldest lots first.
-- stock_movements stays the source of truth for quantity.

CREATE TABLE stock_lots (
  id INTEGER PRIMARY KEY,
  product_id INTEGER NOT NULL REFERENCES products(id),
  purchase_item_id INTEGER REFERENCES purchase_items(id),
  received_at TEXT NOT NULL,                  -- purchase invoice date
  qty_in INTEGER NOT NULL CHECK (qty_in > 0),
  qty_remaining INTEGER NOT NULL CHECK (qty_remaining >= 0 AND qty_remaining <= qty_in),
  unit_cost INTEGER NOT NULL CHECK (unit_cost >= 0)   -- piasters per piece
);
CREATE INDEX idx_stock_lots_product_fifo
  ON stock_lots(product_id, received_at, purchase_item_id, id)
  WHERE qty_remaining > 0;

CREATE TABLE sale_item_lots (
  id INTEGER PRIMARY KEY,
  sales_item_id INTEGER NOT NULL REFERENCES sales_items(id),
  lot_id INTEGER REFERENCES stock_lots(id),   -- NULL = stock without a purchase lot (opening balance)
  qty INTEGER NOT NULL CHECK (qty > 0),
  unit_cost INTEGER NOT NULL
);
CREATE INDEX idx_sale_item_lots_item ON sale_item_lots(sales_item_id);

-- Exact cost of the whole line (sales_items.unit_cost stays a rounded average for display).
ALTER TABLE sales_items ADD COLUMN cost_total INTEGER;

-- Backfill: the current balance of each product is covered by its NEWEST posted
-- purchase lines (FIFO leaves the newest stock). Older balance with no purchase
-- line stays "unlotted" and is consumed first at products.cost_price.
INSERT INTO stock_lots(product_id, purchase_item_id, received_at, qty_in, qty_remaining, unit_cost)
SELECT product_id, purchase_item_id, received_at, qty,
       MIN(qty, balance - before_qty), unit_cost
FROM (
  SELECT pit.product_id AS product_id,
         pit.id AS purchase_item_id,
         pi.invoice_date AS received_at,
         pit.qty AS qty,
         pit.unit_cost AS unit_cost,
         (SELECT COALESCE(SUM(m.qty_change), 0)
            FROM stock_movements m WHERE m.product_id = pit.product_id) AS balance,
         COALESCE(SUM(pit.qty) OVER (
           PARTITION BY pit.product_id
           ORDER BY pi.invoice_date DESC, pit.id DESC
           ROWS BETWEEN UNBOUNDED PRECEDING AND 1 PRECEDING), 0) AS before_qty
  FROM purchase_items pit
  JOIN purchase_invoices pi ON pi.id = pit.invoice_id
  WHERE pit.product_id IS NOT NULL AND pi.status = 'posted'
)
WHERE balance - before_qty > 0
ORDER BY product_id, received_at, purchase_item_id;
