-- Payment channels: every wallet number / InstaPay account is an `accounts` row with its own balance
-- (= sum of its transactions). A separate cash pool ('services') + the wallets flagged is_service form the
-- wallet-service float, which is reconciled once a day (service_closings) instead of per operation.

ALTER TABLE accounts ADD COLUMN type TEXT NOT NULL DEFAULT 'cash' CHECK (type IN ('cash','wallet','instapay'));
ALTER TABLE accounts ADD COLUMN identifier TEXT;                          -- wallet number / InstaPay address
ALTER TABLE accounts ADD COLUMN is_active INTEGER NOT NULL DEFAULT 1;
ALTER TABLE accounts ADD COLUMN is_service INTEGER NOT NULL DEFAULT 0;    -- 1 = part of the wallet-service float
ALTER TABLE accounts ADD COLUMN parent_id INTEGER REFERENCES accounts(id); -- main cash box -> sub boxes / wallets
ALTER TABLE accounts ADD COLUMN closes_daily INTEGER NOT NULL DEFAULT 1;  -- 0 = a safe, not counted in the daily closing

INSERT INTO accounts(code, name, type, closes_daily) VALUES ('main', 'الخزنة الرئيسية', 'cash', 0);
INSERT INTO accounts(code, name, type, is_service) VALUES ('services', 'خزنة الخدمات', 'cash', 1);
UPDATE accounts SET parent_id = (SELECT id FROM accounts WHERE code = 'main') WHERE code IN ('shop','repair','services');

-- Which business a movement belongs to, independent of the account that holds the money.
ALTER TABLE transactions ADD COLUMN business_unit TEXT CHECK (business_unit IN ('shop','repair','service'));
UPDATE transactions
   SET business_unit = (SELECT a.code FROM accounts a WHERE a.id = transactions.account_id)
 WHERE account_id IN (SELECT id FROM accounts WHERE code IN ('shop','repair'));
CREATE INDEX idx_tx_unit_at ON transactions(business_unit, at);

-- One row per end-of-day service reconciliation. net > 0 = fee profit, net < 0 = shortage (needs a reason).
CREATE TABLE service_closings (
  id INTEGER PRIMARY KEY,
  closing_date TEXT NOT NULL,
  net INTEGER NOT NULL,
  notes TEXT,
  closed_by_owner INTEGER NOT NULL DEFAULT 0,
  closed_at TEXT NOT NULL DEFAULT (datetime('now')),
  reviewed_at TEXT
);
CREATE INDEX idx_service_closings_date ON service_closings(closing_date);

ALTER TABLE daily_closings ADD COLUMN service_closing_id INTEGER REFERENCES service_closings(id);
ALTER TABLE daily_closings ADD COLUMN is_opening INTEGER NOT NULL DEFAULT 0;  -- first closing of an account: its difference is the opening balance, not profit
