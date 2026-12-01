-- cashier:foreign_keys=off
-- 0035: allow NULL credit_limit on customers (NULL = no limit, 0 = forbidden, positive = cap).
-- 0034 shipped with credit_limit NOT NULL DEFAULT 0 and may already be applied on user DBs.
-- Never edit 0034 after commit; rebuild customers here and copy every row unchanged.

CREATE TEMP TABLE z35_before(n INTEGER, ids TEXT, ck TEXT);
INSERT INTO z35_before(n, ids, ck)
SELECT COUNT(*),
       COALESCE(GROUP_CONCAT(id, ','), ''),
       COALESCE(SUM(CHECKSUM), 0)
FROM (
  SELECT id,
         (id * 131
          + COALESCE(LENGTH(name), 0) * 17
          + COALESCE(LENGTH(phone), 0) * 19
          + COALESCE(LENGTH(notes), 0) * 23
          + COALESCE(is_active, 0) * 29
          + COALESCE(credit_limit, -1) * 31) AS CHECKSUM
  FROM customers
  ORDER BY id
);

CREATE TABLE customers_new (
  id INTEGER PRIMARY KEY,
  name TEXT NOT NULL,
  phone TEXT,
  notes TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  is_active INTEGER NOT NULL DEFAULT 1,
  credit_limit INTEGER DEFAULT NULL CHECK (credit_limit IS NULL OR credit_limit >= 0)
);

INSERT INTO customers_new(id, name, phone, notes, created_at, is_active, credit_limit)
SELECT id, name, phone, notes, created_at, is_active, credit_limit
FROM customers
ORDER BY id;

DROP TABLE customers;
ALTER TABLE customers_new RENAME TO customers;

CREATE INDEX idx_customers_name ON customers(name);
CREATE INDEX idx_customers_phone ON customers(phone);
CREATE INDEX idx_customers_active_name ON customers(is_active, name);

CREATE TEMP TABLE z35_check(dummy INTEGER);
CREATE TEMP TRIGGER z35_verify_rows BEFORE INSERT ON z35_check
WHEN (SELECT COUNT(*) FROM customers) <> (SELECT n FROM z35_before)
  OR (SELECT COALESCE(GROUP_CONCAT(id, ','), '') FROM (SELECT id FROM customers ORDER BY id))
     <> (SELECT ids FROM z35_before)
  OR (SELECT COALESCE(SUM(CHECKSUM), 0) FROM (
        SELECT (id * 131
          + COALESCE(LENGTH(name), 0) * 17
          + COALESCE(LENGTH(phone), 0) * 19
          + COALESCE(LENGTH(notes), 0) * 23
          + COALESCE(is_active, 0) * 29
          + COALESCE(credit_limit, -1) * 31) AS CHECKSUM
        FROM customers
      )) <> (SELECT ck FROM z35_before)
BEGIN
  SELECT RAISE(ABORT, '0035: customer rows changed during credit_limit rebuild');
END;
CREATE TEMP TRIGGER z35_verify_fk BEFORE INSERT ON z35_check
WHEN EXISTS (SELECT 1 FROM pragma_foreign_key_check)
BEGIN
  SELECT RAISE(ABORT, '0035: foreign key check failed after credit_limit rebuild');
END;
CREATE TEMP TRIGGER z35_verify_schema BEFORE INSERT ON z35_check
WHEN NOT EXISTS (
  SELECT 1 FROM pragma_table_info('customers')
  WHERE name = 'credit_limit' AND "notnull" = 0
)
  OR NOT EXISTS (
  SELECT 1 FROM sqlite_master WHERE type='table' AND name='customers'
    AND sql LIKE '%credit_limit INTEGER DEFAULT NULL CHECK (credit_limit IS NULL OR credit_limit >= 0)%'
)
BEGIN
  SELECT RAISE(ABORT, '0035: customers.credit_limit schema mismatch');
END;
INSERT INTO z35_check(dummy) VALUES (1);
DROP TRIGGER z35_verify_rows;
DROP TRIGGER z35_verify_fk;
DROP TRIGGER z35_verify_schema;
DROP TABLE z35_check;
DROP TABLE z35_before;
