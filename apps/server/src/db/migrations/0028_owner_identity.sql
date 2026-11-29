-- cashier:foreign_keys=off
-- 0028: owner identity row (task 004 follow-up).
-- The owner keeps using owner_auth/settings for the password and recovery code. This row is only
-- an actor identity so created_by/user_id/audit_log.user_id can name the owner. The NOT NULL
-- pin_hash column receives a fixed argon2id hash of a 64-hex nonce that is never stored in the DB;
-- the owner row is excluded from every PIN comparison in application code.
-- The rebuild keeps every id and every users index/trigger. sqlite_master showed only the implicit
-- UNIQUE(name) autoindex before the rebuild; no explicit users index/trigger existed.

CREATE TEMP TABLE z28_users_before AS
SELECT id, name, role, pin_hash, is_active, failed_attempts, locked_until, created_at
FROM users ORDER BY id;

CREATE TEMP TABLE z28_master_before AS
SELECT type, name, tbl_name, sql
FROM sqlite_master
WHERE tbl_name = 'users' AND type IN ('index', 'trigger');

CREATE TEMP TABLE z28_precheck(dummy INTEGER);
CREATE TEMP TRIGGER z28_precheck_verify BEFORE INSERT ON z28_precheck
WHEN EXISTS (
  SELECT 1 FROM z28_master_before
  WHERE name NOT LIKE 'sqlite_autoindex_users_%'
)
BEGIN
  SELECT RAISE(ABORT, '0028: unexpected explicit users index/trigger; recreate it before migrating');
END;
INSERT INTO z28_precheck(dummy) VALUES (1);
DROP TRIGGER z28_precheck_verify;
DROP TABLE z28_precheck;

CREATE TABLE users_v2 (
  id INTEGER PRIMARY KEY,
  name TEXT NOT NULL UNIQUE,
  role TEXT NOT NULL CHECK (role IN ('cashier','technician','owner')),
  pin_hash TEXT NOT NULL,
  is_active INTEGER NOT NULL DEFAULT 1,
  failed_attempts INTEGER NOT NULL DEFAULT 0,
  locked_until TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

INSERT INTO users_v2(id, name, role, pin_hash, is_active, failed_attempts, locked_until, created_at)
SELECT id, name, role, pin_hash, is_active, failed_attempts, locked_until, created_at
FROM users;

DROP TABLE users;
ALTER TABLE users_v2 RENAME TO users;

INSERT INTO users(id, name, role, pin_hash, is_active, failed_attempts, locked_until, created_at)
VALUES (
  (SELECT COALESCE(MAX(id), 0) + 1 FROM users),
  'المالك',
  'owner',
  '$argon2id$v=19$m=19456,t=2,p=1$wEieaJQ/SInGSCkeGzLrXA$VNGatx/ecDqMRcRqWCBH9PlqAH5oAgccKkw1Qn7mUWk',
  1, 0, NULL, datetime('now')
);

INSERT INTO settings(key, value)
VALUES ('owner_user_id', (SELECT CAST(id AS TEXT) FROM users WHERE role = 'owner'))
ON CONFLICT(key) DO UPDATE SET value = excluded.value;

CREATE TEMP TABLE z28_check(dummy INTEGER);

CREATE TEMP TRIGGER z28_verify_rows BEFORE INSERT ON z28_check
WHEN EXISTS (
  SELECT id, name, role, pin_hash, is_active, failed_attempts, locked_until, created_at
  FROM z28_users_before
  EXCEPT
  SELECT id, name, role, pin_hash, is_active, failed_attempts, locked_until, created_at
  FROM users WHERE role <> 'owner'
) OR EXISTS (
  SELECT id, name, role, pin_hash, is_active, failed_attempts, locked_until, created_at
  FROM users WHERE role <> 'owner'
  EXCEPT
  SELECT id, name, role, pin_hash, is_active, failed_attempts, locked_until, created_at
  FROM z28_users_before
)
BEGIN
  SELECT RAISE(ABORT, '0028: an old user row or id changed');
END;

CREATE TEMP TRIGGER z28_verify_schema BEFORE INSERT ON z28_check
WHEN EXISTS (
  SELECT type, name, tbl_name, sql FROM z28_master_before
  EXCEPT
  SELECT type, name, tbl_name, sql FROM sqlite_master
  WHERE tbl_name = 'users' AND type IN ('index', 'trigger')
) OR EXISTS (
  SELECT type, name, tbl_name, sql FROM sqlite_master
  WHERE tbl_name = 'users' AND type IN ('index', 'trigger')
  EXCEPT
  SELECT type, name, tbl_name, sql FROM z28_master_before
)
BEGIN
  SELECT RAISE(ABORT, '0028: users indexes/triggers were not recreated verbatim');
END;

CREATE TEMP TRIGGER z28_verify_owner BEFORE INSERT ON z28_check
WHEN (SELECT COUNT(*) FROM users WHERE role = 'owner') <> 1
  OR (SELECT name FROM users WHERE role = 'owner') <> 'المالك'
  OR (SELECT value FROM settings WHERE key = 'owner_user_id') IS NULL
  OR (SELECT value FROM settings WHERE key = 'owner_user_id') <>
     (SELECT CAST(id AS TEXT) FROM users WHERE role = 'owner')
BEGIN
  SELECT RAISE(ABORT, '0028: owner row or owner_user_id is missing/duplicated');
END;

CREATE TEMP TRIGGER z28_verify_fk BEFORE INSERT ON z28_check
WHEN EXISTS (SELECT 1 FROM pragma_foreign_key_check())
BEGIN
  SELECT RAISE(ABORT, '0028: foreign_key_check is not empty');
END;

INSERT INTO z28_check(dummy) VALUES (1);

DROP TRIGGER z28_verify_rows;
DROP TRIGGER z28_verify_schema;
DROP TRIGGER z28_verify_owner;
DROP TRIGGER z28_verify_fk;
DROP TABLE z28_check;
DROP TABLE z28_master_before;
DROP TABLE z28_users_before;
