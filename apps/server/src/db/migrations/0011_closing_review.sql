-- Daily closing: who closed it, the adjustment it posted, and whether the owner reviewed a difference.
ALTER TABLE daily_closings ADD COLUMN closed_by_owner INTEGER NOT NULL DEFAULT 0;
ALTER TABLE daily_closings ADD COLUMN adjustment_tx_id INTEGER REFERENCES transactions(id);
ALTER TABLE daily_closings ADD COLUMN reviewed_at TEXT;   -- NULL + difference != 0 => shown to the owner as an alert
CREATE INDEX idx_closings_unreviewed ON daily_closings(closed_at)
  WHERE reviewed_at IS NULL AND difference != 0;
