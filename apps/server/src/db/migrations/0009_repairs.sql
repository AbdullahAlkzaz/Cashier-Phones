-- Repairs: idempotency, cancellation, FIFO cost tracking for parts.
ALTER TABLE repair_tickets ADD COLUMN request_id TEXT;
ALTER TABLE repair_tickets ADD COLUMN cancelled_at TEXT;
ALTER TABLE repair_tickets ADD COLUMN cancel_reason TEXT;
CREATE UNIQUE INDEX idx_rt_request_id ON repair_tickets(request_id) WHERE request_id IS NOT NULL;

ALTER TABLE repair_parts ADD COLUMN cost_total INTEGER NOT NULL DEFAULT 0;
ALTER TABLE repair_parts ADD COLUMN voided_at TEXT;
CREATE INDEX idx_rp_ticket ON repair_parts(ticket_id);

ALTER TABLE repair_payments ADD COLUMN request_id TEXT;
CREATE UNIQUE INDEX idx_rpay_request_id ON repair_payments(request_id) WHERE request_id IS NOT NULL;
CREATE INDEX idx_rpay_ticket ON repair_payments(ticket_id);

CREATE TABLE repair_part_lots (
  id INTEGER PRIMARY KEY,
  part_id INTEGER NOT NULL REFERENCES repair_parts(id),
  lot_id INTEGER REFERENCES stock_lots(id),   -- NULL = stock without a purchase lot
  qty INTEGER NOT NULL CHECK (qty > 0),
  unit_cost INTEGER NOT NULL
);
CREATE INDEX idx_rpl_part ON repair_part_lots(part_id);
