-- 0024: per-user permissions + configurable auto-lock (task 004 Step 2B).
-- A row in user_permissions means allowed. Roles are templates copied at creation only.
-- No money row is edited or deleted. Owner-only permissions are never seeded to staff.

CREATE TABLE IF NOT EXISTS user_permissions (
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  permission TEXT NOT NULL,
  PRIMARY KEY (user_id, permission)
);

INSERT OR IGNORE INTO settings(key, value) VALUES ('auto_lock_minutes', '10');

-- Seed existing staff from the same templates used by UsersService.create.
WITH template(role, permission) AS (
  VALUES
    ('cashier', 'page.home'),
    ('cashier', 'page.sales'),
    ('cashier', 'page.repairs'),
    ('cashier', 'page.inventory'),
    ('cashier', 'page.accounts'),
    ('cashier', 'tab.sales.list'),
    ('cashier', 'tab.sales.new'),
    ('cashier', 'tab.sales.returns'),
    ('cashier', 'tab.accounts.closing'),
    ('cashier', 'tab.accounts.expenses'),
    ('cashier', 'action.sale.create'),
    ('cashier', 'action.sale.return'),
    ('cashier', 'action.print.sale'),
    ('cashier', 'action.repair.intake'),
    ('cashier', 'action.repair.decidePrice'),
    ('cashier', 'action.repair.deliver'),
    ('cashier', 'action.repair.collectPayment'),
    ('cashier', 'action.print.repair'),
    ('cashier', 'view.repairs.all'),
    ('cashier', 'action.expense.create'),
    ('cashier', 'action.deposit.create'),
    ('cashier', 'action.closing.count'),
    ('cashier', 'action.self.changePin'),
    ('cashier', 'settings.read_minimal'),
    ('technician', 'page.home'),
    ('technician', 'page.repairs'),
    ('technician', 'action.repair.work'),
    ('technician', 'action.repair.status'),
    ('technician', 'action.repair.addPart'),
    ('technician', 'action.repair.requestPrice'),
    ('technician', 'action.print.repair'),
    ('technician', 'action.self.changePin'),
    ('technician', 'settings.read_minimal')
)
INSERT OR IGNORE INTO user_permissions(user_id, permission)
SELECT users.id, template.permission
FROM users
JOIN template ON template.role = users.role;

-- Verification data mirrors packages/shared/src/permissions.ts.
CREATE TEMP TABLE z24_catalog(permission TEXT PRIMARY KEY);
WITH catalog(permission) AS (
  VALUES
    ('page.home'), ('page.setup'), ('page.sales'), ('page.purchases'),
    ('page.inventory'), ('page.repairs'), ('page.accounts'), ('page.suppliers'),
    ('page.settings'), ('tab.inventory.products'), ('tab.inventory.categories'),
    ('tab.inventory.phones'), ('tab.inventory.movements'), ('tab.sales.list'),
    ('tab.sales.new'), ('tab.sales.returns'), ('tab.purchases.list'),
    ('tab.purchases.new'), ('tab.purchases.individual'), ('tab.purchases.returns'),
    ('tab.suppliers.statement'), ('tab.suppliers.purchases'), ('tab.suppliers.products'),
    ('tab.suppliers.phones'), ('tab.suppliers.account'), ('tab.accounts.cashbox'),
    ('tab.accounts.expenses'), ('tab.accounts.recurring'), ('tab.accounts.closing'),
    ('tab.accounts.closings_log'), ('tab.accounts.wallets'), ('tab.settings.shop'),
    ('tab.settings.printing'), ('tab.settings.account'), ('action.sale.create'),
    ('action.sale.return'), ('action.purchase.create'), ('action.purchase.edit'),
    ('action.purchase.void'), ('action.purchase.return'), ('action.purchase.attachment'),
    ('action.category.manage'), ('action.product.manage'), ('action.phone.manage'),
    ('action.repair.intake'), ('action.repair.work'), ('action.repair.status'),
    ('action.repair.addPart'), ('action.repair.voidPart'), ('action.repair.requestPrice'),
    ('action.repair.decidePrice'), ('action.repair.collectPayment'), ('action.repair.deliver'),
    ('action.repair.cancel'), ('action.print.sale'), ('action.print.repair'),
    ('action.print.preview'), ('action.print.calibrate'), ('action.print.test'),
    ('action.deposit.create'), ('action.deposit.create.owner'), ('action.deposit.view'),
    ('action.expense.create'), ('action.cash.adjust'), ('action.cash.transfer'),
    ('action.wallet.manage'), ('action.closing.count'), ('action.closing.view'),
    ('action.closing.review'), ('action.closing.reopen'), ('action.safe.count'),
    ('action.ownerDraw.create'), ('action.recurring.manage'), ('action.recurring.pay'),
    ('action.recurring.skip'), ('action.supplier.manage'), ('action.supplier.pay'),
    ('action.settings.logo'), ('action.settings.manage'), ('action.self.changePin'),
    ('action.user.manage'), ('action.permission.manage'), ('action.device.manage'),
    ('action.backup.manage'), ('action.security.manage'), ('view.cost'),
    ('view.repairs.all'), ('settings.read_minimal')
)
INSERT INTO z24_catalog(permission) SELECT permission FROM catalog;

CREATE TEMP TABLE z24_owner_only(permission TEXT PRIMARY KEY);
INSERT INTO z24_owner_only(permission) VALUES
  ('action.user.manage'), ('action.permission.manage'), ('action.device.manage'),
  ('action.backup.manage'), ('action.security.manage');

-- Verification: RAISE() is only valid in a trigger, so use the project's temp-trigger pattern.
CREATE TEMP TABLE z24_check(dummy INTEGER);

CREATE TEMP TRIGGER z24_verify_table BEFORE INSERT ON z24_check
WHEN NOT EXISTS (
  SELECT 1 FROM sqlite_master WHERE type='table' AND name='user_permissions'
)
BEGIN
  SELECT RAISE(ABORT, '0024: user_permissions missing');
END;

CREATE TEMP TRIGGER z24_verify_settings BEFORE INSERT ON z24_check
WHEN (SELECT value FROM settings WHERE key='auto_lock_minutes') <> '10'
  OR (SELECT value FROM settings WHERE key='auth_enforced') <> '0'
BEGIN
  SELECT RAISE(ABORT, '0024: settings verification failed');
END;

CREATE TEMP TRIGGER z24_verify_seeded BEFORE INSERT ON z24_check
WHEN EXISTS (
  SELECT 1 FROM users
  WHERE NOT EXISTS (
    SELECT 1 FROM user_permissions p WHERE p.user_id = users.id
  )
)
BEGIN
  SELECT RAISE(ABORT, '0024: a staff user has no template permissions');
END;

CREATE TEMP TRIGGER z24_verify_catalog BEFORE INSERT ON z24_check
WHEN EXISTS (
  SELECT 1 FROM user_permissions p
  LEFT JOIN z24_catalog c ON c.permission = p.permission
  WHERE c.permission IS NULL
)
BEGIN
  SELECT RAISE(ABORT, '0024: unknown permission name');
END;

CREATE TEMP TRIGGER z24_verify_owner_only BEFORE INSERT ON z24_check
WHEN EXISTS (
  SELECT 1 FROM user_permissions p
  JOIN z24_owner_only o ON o.permission = p.permission
)
BEGIN
  SELECT RAISE(ABORT, '0024: owner-only permission granted to staff');
END;

INSERT INTO z24_check(dummy) VALUES (1);
DROP TABLE z24_check;
DROP TABLE z24_catalog;
DROP TABLE z24_owner_only;
