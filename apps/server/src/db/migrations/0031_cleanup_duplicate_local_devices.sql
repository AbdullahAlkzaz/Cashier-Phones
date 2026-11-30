-- 0031: clean up duplicate embedded Cashier PC devices created before the local token was stable.
-- No rows are deleted. The current device is selected by the same reuse rule as
-- DevicesService.ensureLocal(): the oldest active local cashier_pc named "كاشير" that was not
-- created by a real pairing code. Devices paired with a code are never touched.

CREATE TEMP TABLE z31_current(id INTEGER PRIMARY KEY);

INSERT INTO z31_current(id)
SELECT d.id
FROM devices d
WHERE d.kind = 'cashier_pc'
  AND d.name = 'كاشير'
  AND d.revoked_at IS NULL
  AND NOT EXISTS (
    SELECT 1 FROM audit_log a
    WHERE a.action = 'device.paired' AND a.entity = 'device' AND a.entity_id = d.id
  )
  AND NOT EXISTS (
    SELECT 1 FROM pairing_codes p
    WHERE p.used_at IS NOT NULL AND p.used_at = d.paired_at
  )
ORDER BY d.paired_at, d.id
LIMIT 1;

UPDATE devices
SET revoked_at = datetime('now')
WHERE kind = 'cashier_pc'
  AND name = 'كاشير'
  AND revoked_at IS NULL
  AND id NOT IN (SELECT id FROM z31_current)
  AND NOT EXISTS (
    SELECT 1 FROM audit_log a
    WHERE a.action = 'device.paired'
      AND a.entity = 'device'
      AND a.entity_id = devices.id
  )
  AND NOT EXISTS (
    SELECT 1 FROM pairing_codes p
    WHERE p.used_at IS NOT NULL AND p.used_at = devices.paired_at
  );

UPDATE user_sessions
SET ended_at = datetime('now')
WHERE ended_at IS NULL
  AND device_id IN (
    SELECT d.id
    FROM devices d
    WHERE d.kind = 'cashier_pc'
      AND d.name = 'كاشير'
      AND d.revoked_at IS NOT NULL
      AND d.id NOT IN (SELECT id FROM z31_current)
      AND NOT EXISTS (
        SELECT 1 FROM audit_log a
        WHERE a.action = 'device.paired' AND a.entity = 'device' AND a.entity_id = d.id
      )
      AND NOT EXISTS (
        SELECT 1 FROM pairing_codes p
        WHERE p.used_at IS NOT NULL AND p.used_at = d.paired_at
      )
  );

CREATE TEMP TABLE z31_check(dummy INTEGER);

CREATE TEMP TRIGGER z31_verify_current BEFORE INSERT ON z31_check
WHEN EXISTS (
  SELECT 1 FROM devices WHERE kind = 'cashier_pc' AND name = 'كاشير'
)
AND NOT EXISTS (
  SELECT 1 FROM z31_current
  WHERE id IN (SELECT id FROM devices WHERE revoked_at IS NULL)
)
BEGIN
  SELECT RAISE(ABORT, '0031: current local device is missing or revoked');
END;

CREATE TEMP TRIGGER z31_verify_one_local BEFORE INSERT ON z31_check
WHEN (
  SELECT COUNT(*)
  FROM devices
  WHERE kind = 'cashier_pc'
    AND name = 'كاشير'
    AND revoked_at IS NULL
    AND NOT EXISTS (
      SELECT 1 FROM audit_log
      WHERE audit_log.action = 'device.paired'
        AND audit_log.entity = 'device'
        AND audit_log.entity_id = devices.id
    )
    AND NOT EXISTS (
      SELECT 1 FROM pairing_codes
      WHERE pairing_codes.used_at IS NOT NULL
        AND pairing_codes.used_at = devices.paired_at
    )
) > 1
BEGIN
  SELECT RAISE(ABORT, '0031: more than one active local device');
END;

CREATE TEMP TRIGGER z31_verify_sessions BEFORE INSERT ON z31_check
WHEN EXISTS (
  SELECT 1 FROM user_sessions
  WHERE ended_at IS NULL
    AND device_id IN (
      SELECT id FROM devices
      WHERE kind = 'cashier_pc'
        AND name = 'كاشير'
        AND revoked_at IS NOT NULL
        AND id NOT IN (SELECT id FROM z31_current)
        AND NOT EXISTS (
          SELECT 1 FROM audit_log
          WHERE audit_log.action = 'device.paired'
            AND audit_log.entity = 'device'
            AND audit_log.entity_id = devices.id
        )
        AND NOT EXISTS (
          SELECT 1 FROM pairing_codes
          WHERE pairing_codes.used_at IS NOT NULL
            AND pairing_codes.used_at = devices.paired_at
        )
    )
)
BEGIN
  SELECT RAISE(ABORT, '0031: a revoked local device still has an open session');
END;

INSERT INTO z31_check(dummy) VALUES (1);

DROP TRIGGER z31_verify_current;
DROP TRIGGER z31_verify_one_local;
DROP TRIGGER z31_verify_sessions;
DROP TABLE z31_check;
DROP TABLE z31_current;
