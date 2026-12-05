-- 0040: idempotent sale creation keys. Additive only; no money/stock rows changed.
CREATE TABLE IF NOT EXISTS idempotency_keys (
  id INTEGER PRIMARY KEY,
  scope TEXT NOT NULL,
  key TEXT NOT NULL,
  route TEXT NOT NULL,
  request_hash TEXT NOT NULL,
  response_json TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  UNIQUE(scope, key)
);

CREATE INDEX IF NOT EXISTS idx_idempotency_keys_created_at
  ON idempotency_keys(created_at);

-- Verification: table and unique scope/key constraint must exist.
CREATE TEMP TABLE _0040_check(ok INTEGER);
CREATE TEMP TRIGGER _0040_verify BEFORE INSERT ON _0040_check
WHEN (SELECT COUNT(*) FROM sqlite_master WHERE type = 'table' AND name = 'idempotency_keys') <> 1
  OR (SELECT COUNT(*) FROM pragma_index_list('idempotency_keys') WHERE "unique" = 1) < 1
BEGIN
  SELECT RAISE(ABORT, '0040: idempotency_keys missing or not unique');
END;
INSERT INTO _0040_check(ok) VALUES (1);
DROP TRIGGER _0040_verify;
DROP TABLE _0040_check;
