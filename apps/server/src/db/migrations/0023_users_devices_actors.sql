-- 0023: staff users, paired devices and nullable actor columns (task 004 Step 1).
-- Nothing is backfilled: old rows keep NULL actors and the UI shows "—".
-- No old money row is edited or deleted.

CREATE TABLE users (
  id INTEGER PRIMARY KEY,
  name TEXT NOT NULL UNIQUE,
  role TEXT NOT NULL CHECK (role IN ('cashier','technician')),
  pin_hash TEXT NOT NULL,
  is_active INTEGER NOT NULL DEFAULT 1,
  failed_attempts INTEGER NOT NULL DEFAULT 0,
  locked_until TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE devices (
  id INTEGER PRIMARY KEY,
  name TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('cashier_pc','repair_pc','mobile')),
  token_hash TEXT NOT NULL UNIQUE,
  paired_at TEXT NOT NULL DEFAULT (datetime('now')),
  last_seen_at TEXT,
  revoked_at TEXT
);

CREATE TABLE pairing_codes (
  id INTEGER PRIMARY KEY,
  code_hash TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('cashier_pc','repair_pc','mobile')),
  expires_at TEXT NOT NULL,
  used_at TEXT
);

CREATE TABLE user_sessions (
  id INTEGER PRIMARY KEY,
  token_hash TEXT NOT NULL UNIQUE,
  user_id INTEGER REFERENCES users(id),          -- NULL = owner session
  device_id INTEGER NOT NULL REFERENCES devices(id),
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  last_active_at TEXT NOT NULL DEFAULT (datetime('now')),
  expires_at TEXT NOT NULL,                      -- absolute: 16 hours
  ended_at TEXT
);

ALTER TABLE audit_log ADD COLUMN user_id INTEGER;
ALTER TABLE audit_log ADD COLUMN device_id INTEGER;
ALTER TABLE transactions ADD COLUMN user_id INTEGER;
ALTER TABLE sales_invoices ADD COLUMN created_by INTEGER;
ALTER TABLE purchase_invoices ADD COLUMN created_by INTEGER;
ALTER TABLE sales_returns ADD COLUMN created_by INTEGER;
ALTER TABLE purchase_returns ADD COLUMN created_by INTEGER;
ALTER TABLE repair_tickets ADD COLUMN received_by INTEGER;
ALTER TABLE repair_tickets ADD COLUMN technician_id INTEGER;
ALTER TABLE repair_tickets ADD COLUMN delivered_by INTEGER;
ALTER TABLE daily_closings ADD COLUMN closed_by INTEGER;
ALTER TABLE service_closings ADD COLUMN closed_by INTEGER;
ALTER TABLE cash_deposits ADD COLUMN created_by INTEGER;
ALTER TABLE recurring_expense_payments ADD COLUMN paid_by INTEGER;

INSERT OR IGNORE INTO settings(key, value) VALUES ('auth_enforced', '0');

-- Verification: the four new tables exist, the rollout switch is off and no old row was backfilled.
-- Raises ABORT inside the migration transaction if anything else is found.
CREATE TEMP TABLE z23_check(dummy INTEGER);
CREATE TEMP TRIGGER z23_verify BEFORE INSERT ON z23_check
WHEN (SELECT COUNT(*) FROM sqlite_master WHERE type='table'
        AND name IN ('users','devices','pairing_codes','user_sessions')) <> 4
  OR (SELECT COUNT(*) FROM settings WHERE key='auth_enforced' AND value='0') <> 1
  OR EXISTS (SELECT 1 FROM audit_log WHERE user_id IS NOT NULL OR device_id IS NOT NULL)
  OR EXISTS (SELECT 1 FROM transactions WHERE user_id IS NOT NULL)
  OR EXISTS (SELECT 1 FROM sales_invoices WHERE created_by IS NOT NULL)
  OR EXISTS (SELECT 1 FROM purchase_invoices WHERE created_by IS NOT NULL)
  OR EXISTS (SELECT 1 FROM sales_returns WHERE created_by IS NOT NULL)
  OR EXISTS (SELECT 1 FROM purchase_returns WHERE created_by IS NOT NULL)
  OR EXISTS (SELECT 1 FROM repair_tickets
             WHERE received_by IS NOT NULL OR technician_id IS NOT NULL OR delivered_by IS NOT NULL)
  OR EXISTS (SELECT 1 FROM daily_closings WHERE closed_by IS NOT NULL)
  OR EXISTS (SELECT 1 FROM service_closings WHERE closed_by IS NOT NULL)
  OR EXISTS (SELECT 1 FROM cash_deposits WHERE created_by IS NOT NULL)
  OR EXISTS (SELECT 1 FROM recurring_expense_payments WHERE paid_by IS NOT NULL)
BEGIN
  SELECT RAISE(ABORT, '0023: users/devices schema verification failed');
END;
INSERT INTO z23_check(dummy) VALUES (1);
DROP TABLE z23_check;
