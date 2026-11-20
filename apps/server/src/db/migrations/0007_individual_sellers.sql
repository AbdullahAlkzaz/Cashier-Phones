-- Purchases from individuals (used phones): seller details live on the invoice itself.
ALTER TABLE purchase_invoices ADD COLUMN seller_name TEXT;
ALTER TABLE purchase_invoices ADD COLUMN seller_phone TEXT;
ALTER TABLE purchase_invoices ADD COLUMN seller_national_id TEXT;
CREATE INDEX idx_purchase_invoices_seller_phone ON purchase_invoices(seller_phone) WHERE seller_phone IS NOT NULL;
CREATE INDEX idx_purchase_invoices_seller_nid ON purchase_invoices(seller_national_id) WHERE seller_national_id IS NOT NULL;
