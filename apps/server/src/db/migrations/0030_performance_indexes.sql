-- 0030: read-only indexes for slow dashboard/list queries.
-- No rows are changed; every statement is safe to re-run.

CREATE INDEX IF NOT EXISTS idx_stockmov_product_qty ON stock_movements(product_id, qty_change);
CREATE INDEX IF NOT EXISTS idx_stockmov_at_id ON stock_movements(at, id);
CREATE INDEX IF NOT EXISTS idx_stockmov_reason_at_id ON stock_movements(reason, at, id);
CREATE INDEX IF NOT EXISTS idx_stockmov_product_at_id ON stock_movements(product_id, at, id);
CREATE INDEX IF NOT EXISTS idx_sitems_invoice_cost ON sales_items(invoice_id, cost_total, qty, unit_cost);
CREATE INDEX IF NOT EXISTS idx_si_date_status_total ON sales_invoices(invoice_date, status, total);
CREATE INDEX IF NOT EXISTS idx_si_customer_status_total ON sales_invoices(customer_id, status, total);
CREATE INDEX IF NOT EXISTS idx_returns_invoice_reduction ON sales_returns(sales_invoice_id, debt_reduction);
