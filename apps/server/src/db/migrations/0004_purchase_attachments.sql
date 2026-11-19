CREATE TABLE purchase_attachments (
  id INTEGER PRIMARY KEY,
  invoice_id INTEGER NOT NULL REFERENCES purchase_invoices(id),
  stored_path TEXT NOT NULL,
  original_name TEXT NOT NULL,
  mime TEXT NOT NULL,
  size INTEGER NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  deleted_at TEXT,
  delete_reason TEXT
);
CREATE INDEX idx_pattach_invoice ON purchase_attachments(invoice_id);
