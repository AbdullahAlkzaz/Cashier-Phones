CREATE INDEX IF NOT EXISTS idx_pi_supplier_date ON purchase_invoices(supplier_id, invoice_date);
CREATE INDEX IF NOT EXISTS idx_purchase_items_invoice ON purchase_items(invoice_id);
CREATE INDEX IF NOT EXISTS idx_purchase_items_product ON purchase_items(product_id);
CREATE INDEX IF NOT EXISTS idx_phones_purchase_item ON phones(purchase_item_id);
