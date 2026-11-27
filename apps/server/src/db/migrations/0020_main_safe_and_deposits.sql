-- 0020: main-safe counts (multiple per day) and numbered deposit slips.
-- daily_closings has a partial UNIQUE (account_id, closing_date) and cannot hold more than
-- one active count per day, so main-safe counts live in their own append-only table.
-- No old money row is edited or deleted; a count posts a new reversing-safe adjustment row.

INSERT INTO counters(name, last_value) VALUES ('deposit', 0);

CREATE TABLE safe_counts (
  id INTEGER PRIMARY KEY,
  account_id INTEGER NOT NULL REFERENCES accounts(id),
  counted_date TEXT NOT NULL,                  -- Cairo day
  expected_cash INTEGER NOT NULL,
  actual_cash INTEGER NOT NULL,
  difference INTEGER NOT NULL,
  notes TEXT,
  counted_by_owner INTEGER NOT NULL DEFAULT 1,
  is_opening INTEGER NOT NULL DEFAULT 0,       -- first-ever count = opening balance, no alert
  denominations TEXT,                          -- JSON from the denomination counter, nullable
  adjustment_tx_id INTEGER REFERENCES transactions(id),
  counted_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX idx_safe_counts_date ON safe_counts(counted_date, id);

CREATE TABLE cash_deposits (
  id INTEGER PRIMARY KEY,
  number INTEGER NOT NULL UNIQUE,              -- from counters(name='deposit'), gap-free
  from_account TEXT NOT NULL,
  amount INTEGER NOT NULL CHECK (amount > 0),
  out_tx_id INTEGER NOT NULL REFERENCES transactions(id),
  in_tx_id INTEGER NOT NULL REFERENCES transactions(id),
  note TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX idx_cash_deposits_created ON cash_deposits(created_at, id);

-- Verification: the new counter starts at zero and the new tables are empty.
-- Raises ABORT inside the migration transaction if anything unexpected is present.
CREATE TEMP TABLE z20_check(dummy INTEGER);
CREATE TEMP TRIGGER z20_verify BEFORE INSERT ON z20_check
WHEN (SELECT last_value FROM counters WHERE name = 'deposit') <> 0
  OR EXISTS (SELECT 1 FROM safe_counts)
  OR EXISTS (SELECT 1 FROM cash_deposits)
BEGIN
  SELECT RAISE(ABORT, '0020: unexpected counter or new-table data');
END;
INSERT INTO z20_check(dummy) VALUES (1);
DROP TABLE z20_check;
