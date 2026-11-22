-- Repairs: price changes need the customer's approval; some parts cannot go back to stock.
ALTER TABLE repair_parts ADD COLUMN non_returnable INTEGER NOT NULL DEFAULT 0;

CREATE TABLE repair_price_requests (
  id INTEGER PRIMARY KEY,
  ticket_id INTEGER NOT NULL REFERENCES repair_tickets(id),
  old_price INTEGER,                       -- agreed price when the request was made (NULL = none yet)
  new_price INTEGER NOT NULL CHECK (new_price > 0),
  reason TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','approved','rejected')),
  requested_at TEXT NOT NULL DEFAULT (datetime('now')),
  decided_at TEXT,
  decision_channel TEXT CHECK (decision_channel IN ('phone','in_person','message')),
  decision_note TEXT
);
CREATE INDEX idx_rpr_ticket ON repair_price_requests(ticket_id);
CREATE UNIQUE INDEX idx_rpr_one_pending ON repair_price_requests(ticket_id) WHERE status = 'pending';
