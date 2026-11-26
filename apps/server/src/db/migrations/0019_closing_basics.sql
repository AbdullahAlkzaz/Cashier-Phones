-- 0019: closing denominations, cash-variance ref types, same-day reopening.
-- Every pre-0019 closing row is preserved verbatim in an archive table; the new table only
-- adds two columns and replaces the full (account_id, closing_date) UNIQUE with a partial one,
-- so a voided closing no longer blocks closing the same day again.
ALTER TABLE daily_closings RENAME TO daily_closings_pre0019;
DROP INDEX IF EXISTS idx_closings_unreviewed;

CREATE TABLE daily_closings (
  id INTEGER PRIMARY KEY,
  account_id INTEGER NOT NULL REFERENCES accounts(id),
  closing_date TEXT NOT NULL,
  expected_cash INTEGER NOT NULL, actual_cash INTEGER NOT NULL,
  difference INTEGER NOT NULL, notes TEXT,
  closed_at TEXT NOT NULL DEFAULT (datetime('now')),
  closed_by_owner INTEGER NOT NULL DEFAULT 0,
  adjustment_tx_id INTEGER REFERENCES transactions(id),
  reviewed_at TEXT,
  service_closing_id INTEGER REFERENCES service_closings(id),
  is_opening INTEGER NOT NULL DEFAULT 0,
  denominations TEXT,   -- 0019: JSON from the denomination counter, nullable
  voided_at TEXT        -- 0019: reopened closings stay as history, never deleted
);
-- One active closing per account per Cairo day; voided rows stay as history.
CREATE UNIQUE INDEX idx_closings_active_day ON daily_closings(account_id, closing_date)
  WHERE voided_at IS NULL;
CREATE INDEX idx_closings_unreviewed ON daily_closings(closed_at)
  WHERE reviewed_at IS NULL AND difference != 0;

INSERT INTO daily_closings(id, account_id, closing_date, expected_cash, actual_cash, difference, notes,
                           closed_at, closed_by_owner, adjustment_tx_id, reviewed_at, service_closing_id, is_opening)
SELECT id, account_id, closing_date, expected_cash, actual_cash, difference, notes,
       closed_at, closed_by_owner, adjustment_tx_id, reviewed_at, service_closing_id, is_opening
FROM daily_closings_pre0019;

-- Verification: no closing row lost or changed by the copy. Aborts inside the migration transaction.
CREATE TEMP TABLE z18_check(dummy INTEGER);
CREATE TEMP TRIGGER z18_verify BEFORE INSERT ON z18_check
WHEN (SELECT COUNT(*) FROM daily_closings) <> (SELECT COUNT(*) FROM daily_closings_pre0019)
  OR EXISTS (SELECT 1 FROM daily_closings_pre0019 o
             WHERE NOT EXISTS (SELECT 1 FROM daily_closings n
                               WHERE n.id = o.id
                                 AND n.account_id = o.account_id
                                 AND n.closing_date = o.closing_date
                                 AND n.expected_cash = o.expected_cash
                                 AND n.actual_cash = o.actual_cash
                                 AND n.difference = o.difference
                                 AND n.closed_at = o.closed_at))
BEGIN
  SELECT RAISE(ABORT, '0019: closing rows lost or changed');
END;
INSERT INTO z18_check(dummy) VALUES (1);
DROP TABLE z18_check;
