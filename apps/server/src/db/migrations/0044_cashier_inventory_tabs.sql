-- 0044: grant cashier tab.inventory.products + tab.inventory.phones to existing cashiers.
-- Additive only; no money rows touched. INSERT OR IGNORE keeps any existing grants.
INSERT OR IGNORE INTO user_permissions(user_id, permission)
SELECT users.id, 'tab.inventory.products'
FROM users
WHERE users.role = 'cashier';

INSERT OR IGNORE INTO user_permissions(user_id, permission)
SELECT users.id, 'tab.inventory.phones'
FROM users
WHERE users.role = 'cashier';

-- Verification: every cashier must have both tab permissions.
CREATE TEMP TABLE z44_check(dummy INTEGER);
CREATE TEMP TRIGGER z44_verify BEFORE INSERT ON z44_check
WHEN EXISTS (
  SELECT 1 FROM users
  WHERE role = 'cashier'
    AND (
      NOT EXISTS (
        SELECT 1 FROM user_permissions p
        WHERE p.user_id = users.id AND p.permission = 'tab.inventory.products'
      )
      OR NOT EXISTS (
        SELECT 1 FROM user_permissions p
        WHERE p.user_id = users.id AND p.permission = 'tab.inventory.phones'
      )
    )
)
BEGIN
  SELECT RAISE(ABORT, '0044: cashier inventory tab permissions not granted');
END;
INSERT INTO z44_check VALUES (1);
DROP TRIGGER z44_verify;
DROP TABLE z44_check;
