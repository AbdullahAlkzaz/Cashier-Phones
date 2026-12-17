-- Mobile Shop System — SQLite schema (v1)
-- Money = INTEGER piasters. Dates = UTC ISO-8601 TEXT.
PRAGMA foreign_keys = ON;

-- ───────── Core / settings / security ─────────
CREATE TABLE settings (
  key TEXT PRIMARY KEY, value TEXT NOT NULL
);                                   -- shop_name, phone, receipt_footer, printers JSON, warranty text...

CREATE TABLE owner_auth (            -- single row
  id INTEGER PRIMARY KEY CHECK (id = 1),
  password_hash TEXT NOT NULL,
  recovery_hash TEXT NOT NULL,
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE audit_log (
  id INTEGER PRIMARY KEY,
  at TEXT NOT NULL DEFAULT (datetime('now')),
  device_name TEXT,                 -- sent by client ("كاشير"/"الصيانة")
  action TEXT NOT NULL,              -- 'invoice.void', 'price.update', 'owner.login_failed'...
  entity TEXT, entity_id INTEGER,
  before_json TEXT, after_json TEXT
);
CREATE INDEX idx_audit_at ON audit_log(at);

-- 0023: staff users, paired devices and sessions (task 004).
-- PINs and tokens are stored only as hashes; plaintext is never stored.
CREATE TABLE users (
  id INTEGER PRIMARY KEY,
  name TEXT NOT NULL UNIQUE,
  role TEXT NOT NULL CHECK (role IN ('cashier','technician','owner')),  -- 0028: owner is an actor identity, never a PIN account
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
  user_id INTEGER REFERENCES users(id),          -- NULL = legacy owner session; new owner sessions use settings.owner_user_id
  device_id INTEGER NOT NULL REFERENCES devices(id),
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  last_active_at TEXT NOT NULL DEFAULT (datetime('now')),
  expires_at TEXT NOT NULL,                      -- absolute: 16 hours
  ended_at TEXT
);

-- 0024: per-user permissions. A row means allowed; there is no allowed column.
-- Roles are default templates copied at creation; changing role never edits these rows.
CREATE TABLE user_permissions (
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  permission TEXT NOT NULL,                       -- catalog: packages/shared/src/permissions.ts
  PRIMARY KEY (user_id, permission)
);

CREATE TABLE counters (              -- gap-free numbering, updated inside transactions
  name TEXT PRIMARY KEY,             -- 'purchase','sale','repair'
  last_value INTEGER NOT NULL DEFAULT 0
);
INSERT INTO counters(name) VALUES ('purchase'),('sale'),('repair'),('sale_return'),('purchase_return'),('deposit'),('purchase_order'); -- 0020, 0043

-- Tax: OFF for now. Turn on later from settings (owner only); rate in basis points (1400 = 14%).
INSERT INTO settings(key,value) VALUES ('tax_enabled','0'),('tax_rate_bp','1400');

-- Shop identity (editable from Settings screen, owner only)
INSERT INTO settings(key,value) VALUES
 ('app_name','Cashier'),
 ('shop_name',''),            -- اسم المحل
 ('shop_phone',''),
 ('shop_phone2',''),
 ('shop_address',''),
 ('logo_path',''),            -- file under data/images/, printed at top of receipt
 ('receipt_footer','شكراً لزيارتكم'),
 ('warranty_text',''),
 ('qr_enabled','0'),          -- print QR on sales receipt
 ('qr_value',''),             -- any text/URL: WhatsApp link, Facebook page, Google Maps...
 ('qr_caption','تواصل معنا'), -- small text under the QR
 ('auth_enforced','0'),       -- 0023: login rollout switch; owner enables it only after a cashier and a paired repair device exist,
 ('auto_lock_minutes','10'),  -- 0024: 0 disables idle lock; absolute 16-hour session expiry still applies
  -- 0028: owner_user_id is written by the migration from the owner row; no static seed.
  -- owner_pin_hash: optional 6-digit owner PIN (argon2id hash only, written at runtime by POST /auth/owner-pin).
  -- No migration: settings(key,value) accepts it; it is a secret and is never returned by GET /settings.
 -- Printers (Xprinter). connection: 'lan' | 'usb'. LAN uses host:port (default 9100).
 ('receipt_printer_connection','lan'), ('receipt_printer_host',''), ('receipt_printer_port','9100'),
 ('receipt_printer_usb_name',''),      -- Windows printer name for USB fallback (RAW)
 ('receipt_paper_dots','576'),          -- XP-Q807K: 576 (or 512 if text is cut)
 ('label_printer_connection','lan'), ('label_printer_host',''), ('label_printer_port','9100'),
 ('label_printer_usb_name',''),
 ('label_width_mm','30'), ('label_height_mm','40'), ('label_gap_mm','2'),  -- repair sticker 3x4 cm
 ('label_density','8'), ('label_speed','4'), ('label_direction','0'),  -- 0018: TSPL DENSITY/SPEED/DIRECTION
 ('label_offset_x','0'), ('label_offset_y','0');  -- 0018: TSPL REFERENCE signed dots, -80..80

-- ───────── Master data ─────────
CREATE TABLE categories (
  id INTEGER PRIMARY KEY, name TEXT NOT NULL UNIQUE,
  is_active INTEGER NOT NULL DEFAULT 1
);

CREATE TABLE suppliers (
  id INTEGER PRIMARY KEY, name TEXT NOT NULL, phone TEXT, notes TEXT,
  is_active INTEGER NOT NULL DEFAULT 1
);
CREATE INDEX idx_suppliers_name ON suppliers(name);
-- 0027: CSV of phones/accessories/parts; NULL for existing suppliers (no backfill).
-- ALTER TABLE suppliers ADD COLUMN categories TEXT;

CREATE TABLE customers (
  id INTEGER PRIMARY KEY, name TEXT NOT NULL, phone TEXT, notes TEXT,
  is_active INTEGER NOT NULL DEFAULT 1,
  credit_limit INTEGER DEFAULT NULL CHECK (credit_limit IS NULL OR credit_limit >= 0), -- 0034: NULL = no limit, 0 = no credit, positive = max remaining debt
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX idx_customers_phone ON customers(phone);
CREATE INDEX idx_customers_name  ON customers(name);
CREATE INDEX idx_customers_active_name ON customers(is_active, name);

-- 0034: opening debt is a document, never a cash transaction. Immutable.
CREATE TABLE customer_openings (
  id INTEGER PRIMARY KEY,
  customer_id INTEGER NOT NULL REFERENCES customers(id),
  opening_date TEXT NOT NULL,
  total INTEGER NOT NULL CHECK (total > 0),
  notes TEXT,
  created_by INTEGER REFERENCES users(id),
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX idx_customer_openings_customer ON customer_openings(customer_id, opening_date, id);

-- ───────── Inventory ─────────
-- Regular items: accessories + spare parts (quantity based)
CREATE TABLE products (
  id INTEGER PRIMARY KEY,
  name TEXT NOT NULL,
  sku TEXT UNIQUE, barcode TEXT UNIQUE,
  type TEXT NOT NULL DEFAULT 'accessory' CHECK (type IN ('accessory','spare_part')),
  category_id INTEGER REFERENCES categories(id),
  cost_price INTEGER NOT NULL DEFAULT 0,     -- last/avg cost
  sale_price INTEGER NOT NULL DEFAULT 0,
  qty INTEGER NOT NULL DEFAULT 0,            -- cached; truth = SUM(stock_movements)
  min_qty INTEGER NOT NULL DEFAULT 0,
  image_path TEXT, thumb_path TEXT,
  is_active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX idx_products_name ON products(name);
CREATE INDEX idx_products_cat  ON products(category_id);

-- Phones: one row per physical device (IMEI)
CREATE TABLE phones (
  id INTEGER PRIMARY KEY,
  brand TEXT NOT NULL, model TEXT NOT NULL,
  storage TEXT, color TEXT,
  serial TEXT,                              -- optional per-device serial number
  imei TEXT NOT NULL UNIQUE, imei2 TEXT,
  condition TEXT NOT NULL CHECK (condition IN ('new','used')),
  condition_notes TEXT,                      -- used: battery %, scratches, repaired parts
  cost_price INTEGER NOT NULL,
  sale_price INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'in_stock' CHECK (status IN ('in_stock','sold','returned_to_supplier','damaged','reserved')),
  image_path TEXT, thumb_path TEXT,
  purchase_item_id INTEGER,                  -- FK added below (circular)
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX idx_phones_status ON phones(status);
CREATE INDEX idx_phones_model  ON phones(brand, model);

-- Multi-photo storage for each phone device
CREATE TABLE phone_images (
  id INTEGER PRIMARY KEY,
  phone_id INTEGER NOT NULL REFERENCES phones(id),
  path TEXT NOT NULL,
  thumb_path TEXT NOT NULL,
  ordinal INTEGER NOT NULL DEFAULT 0,
  at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX idx_phone_images_phone ON phone_images(phone_id);

CREATE TABLE stock_movements (               -- every qty change for products
  id INTEGER PRIMARY KEY,
  product_id INTEGER NOT NULL REFERENCES products(id),
  qty_change INTEGER NOT NULL,               -- + in, - out
  reason TEXT NOT NULL CHECK (reason IN
    ('purchase','sale','purchase_void','sale_void','sale_return','purchase_return','repair_use','adjustment','stocktake',
     'import_opening','opening_balance','import_reversal')),
  ref_type TEXT, ref_id INTEGER,
  unit_cost INTEGER,
  at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX idx_stockmov_product ON stock_movements(product_id);
-- 0030: read-only indexes for the dashboard, ledger and payment lookups.
CREATE INDEX idx_stockmov_product_qty ON stock_movements(product_id, qty_change);
CREATE INDEX idx_stockmov_at_id ON stock_movements(at, id);
CREATE INDEX idx_stockmov_reason_at_id ON stock_movements(reason, at, id);
CREATE INDEX idx_stockmov_product_at_id ON stock_movements(product_id, at, id);

-- ───────── Stocktake (جرد) ─────────
-- Flow: open session -> scan/count -> review differences -> owner confirms -> adjustments posted.
CREATE TABLE stock_counts (
  id INTEGER PRIMARY KEY,
  count_date TEXT NOT NULL,
  scope TEXT NOT NULL DEFAULT 'all' CHECK (scope IN ('all','products','phones')),
  status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open','completed','cancelled')),
  notes TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')), completed_at TEXT
);

CREATE TABLE stock_count_items (
  id INTEGER PRIMARY KEY,
  count_id INTEGER NOT NULL REFERENCES stock_counts(id),
  product_id INTEGER REFERENCES products(id),
  phone_id   INTEGER REFERENCES phones(id),
  system_qty INTEGER NOT NULL,                -- snapshot when the session opened
  counted_qty INTEGER,                        -- NULL = not counted yet; phones: 1 found / 0 missing
  difference INTEGER GENERATED ALWAYS AS (counted_qty - system_qty) VIRTUAL,
  CHECK ((product_id IS NOT NULL) <> (phone_id IS NOT NULL)),
  UNIQUE(count_id, product_id), UNIQUE(count_id, phone_id)
);
CREATE INDEX idx_sci_count ON stock_count_items(count_id);

-- ───────── Shortages (النواقص) ─────────
-- 0042: saved/manual shortage list. Automatic shortages are computed (qty <= min_qty); this table stores manual/open items.
CREATE TABLE shortage_items (
  id INTEGER PRIMARY KEY,
  product_id INTEGER NOT NULL REFERENCES products(id),
  qty_needed INTEGER NOT NULL CHECK (qty_needed > 0),
  supplier_id INTEGER REFERENCES suppliers(id),
  note TEXT,
  status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'ordered')),
  created_by INTEGER REFERENCES users(id),
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  ordered_at TEXT
);
CREATE UNIQUE INDEX idx_shortage_items_open_product ON shortage_items(product_id) WHERE status = 'open';
CREATE INDEX idx_shortage_items_status_product ON shortage_items(status, product_id);
CREATE INDEX idx_shortage_items_supplier ON shortage_items(supplier_id);

-- ───────── Money accounts (two cashboxes) ─────────
CREATE TABLE accounts (
  id INTEGER PRIMARY KEY, code TEXT NOT NULL UNIQUE, name TEXT NOT NULL,
  type TEXT NOT NULL DEFAULT 'cash' CHECK (type IN ('cash','wallet','instapay')),   -- 0012
  identifier TEXT,                       -- wallet number / InstaPay address
  brand TEXT,                            -- 0016: optional brand (vodafone/etisalat/orange/we/instapay/fawry/other)
  holder_name TEXT,                      -- 0017: optional holder name (wallets / InstaPay)
  is_active INTEGER NOT NULL DEFAULT 1,
  is_service INTEGER NOT NULL DEFAULT 0, -- 1 = part of the wallet-service float (closed together, see service_closings)
  parent_id INTEGER REFERENCES accounts(id),   -- main cash box -> sub boxes / wallets
  closes_daily INTEGER NOT NULL DEFAULT 1      -- 0 = a safe, not counted in the daily closing
);
INSERT INTO accounts(code,name) VALUES ('shop','خزنة المحل'),('repair','خزنة الصيانة');
INSERT INTO accounts(code,name,type,closes_daily) VALUES ('main','الخزنة الرئيسية','cash',0);
INSERT INTO accounts(code,name,type,is_service) VALUES ('services','خزنة الخدمات','cash',1);
UPDATE accounts SET parent_id = (SELECT id FROM accounts WHERE code = 'main') WHERE code IN ('shop','repair','services');

CREATE TABLE expense_categories (
  id INTEGER PRIMARY KEY, name TEXT NOT NULL UNIQUE,   -- إيجار، كهرباء، إنترنت، مرتبات، متنوعة، مسحوبات المالك
  is_recurring INTEGER NOT NULL DEFAULT 0,
  affects_profit INTEGER NOT NULL DEFAULT 1            -- 0 = owner draw, never an expense in profit
);
INSERT INTO expense_categories(name,is_recurring,affects_profit) VALUES
 ('إيجار',1,1),('كهرباء',1,1),('إنترنت',1,1),('مرتبات',1,1),('متنوعة',0,1),('مسحوبات المالك',0,0);

-- Recurring expenses: definitions and one row per handled period (0022).
-- Status is computed (never stored) in packages/shared/src/recurring.ts.
CREATE TABLE recurring_expenses (
  id INTEGER PRIMARY KEY,
  name TEXT NOT NULL,
  category_id INTEGER NOT NULL REFERENCES expense_categories(id),
  amount INTEGER NOT NULL CHECK (amount >= 0),       -- estimate when is_variable = 1
  is_variable INTEGER NOT NULL DEFAULT 0,
  period TEXT NOT NULL CHECK (period IN ('weekly','monthly','yearly')),
  due_day INTEGER NOT NULL,                          -- weekly 0-6, monthly 1-28, yearly 1-28
  due_month INTEGER,                                 -- yearly only, 1-12
  default_account TEXT,                              -- account code, e.g. 'main'
  business_unit TEXT NOT NULL DEFAULT 'shop',
  remind_days_before INTEGER NOT NULL DEFAULT 3,
  start_date TEXT NOT NULL,                          -- first period that can be due (YYYY-MM-DD, Africa/Cairo)
  is_active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE recurring_expense_payments (
  id INTEGER PRIMARY KEY,
  recurring_id INTEGER NOT NULL REFERENCES recurring_expenses(id),
  period_key TEXT NOT NULL,                          -- '2026-12' monthly, '2026-W49' weekly, '2026' yearly
  transaction_id INTEGER REFERENCES transactions(id),-- NULL when the period was skipped
  skipped INTEGER NOT NULL DEFAULT 0,
  amount INTEGER NOT NULL DEFAULT 0,
  paid_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE (recurring_id, period_key)
);
CREATE INDEX idx_recurring_payments_item ON recurring_expense_payments(recurring_id);

-- Single source of truth for cash balance
CREATE TABLE transactions (
  id INTEGER PRIMARY KEY,
  account_id INTEGER NOT NULL REFERENCES accounts(id),
  direction TEXT NOT NULL CHECK (direction IN ('in','out')),
  amount INTEGER NOT NULL CHECK (amount > 0),
  kind TEXT NOT NULL CHECK (kind IN
    ('sale','purchase','sale_return','purchase_return','expense','salary',
     'repair_deposit','repair_final','repair_refund','transfer','adjustment')),
  expense_category_id INTEGER REFERENCES expense_categories(id),
  ref_type TEXT, ref_id INTEGER,
  description TEXT,
  reverses_id INTEGER REFERENCES transactions(id),   -- for voids
  business_unit TEXT CHECK (business_unit IN ('shop','repair','service')),  -- 0012: which business, independent of the account
  at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX idx_tx_account_at ON transactions(account_id, at);
CREATE INDEX idx_tx_ref ON transactions(ref_type, ref_id);

CREATE TABLE daily_closings (
  id INTEGER PRIMARY KEY,
  account_id INTEGER NOT NULL REFERENCES accounts(id),
  closing_date TEXT NOT NULL,
  expected_cash INTEGER NOT NULL, actual_cash INTEGER NOT NULL,
  difference INTEGER NOT NULL, notes TEXT,
  closed_at TEXT NOT NULL DEFAULT (datetime('now')),
  closed_by_owner INTEGER NOT NULL DEFAULT 0,        -- 0011: staff closings with a difference alert the owner
  adjustment_tx_id INTEGER REFERENCES transactions(id),
  reviewed_at TEXT,
  service_closing_id INTEGER REFERENCES service_closings(id),  -- 0012
  is_opening INTEGER NOT NULL DEFAULT 0,                       -- first closing of an account = opening balance, not profit
  denominations TEXT,                                          -- 0019: JSON from the denomination counter, nullable
  voided_at TEXT                                               -- 0019: reopened closing kept as history
);
CREATE UNIQUE INDEX idx_closings_active_day ON daily_closings(account_id, closing_date)
  WHERE voided_at IS NULL;                                     -- 0019: one active closing per day

-- 0020: main-safe counts. daily_closings allows only one active row per account per day,
-- so the owner's optional main-safe counts have their own append-only table (many per day).
CREATE TABLE safe_counts (
  id INTEGER PRIMARY KEY,
  account_id INTEGER NOT NULL REFERENCES accounts(id),
  counted_date TEXT NOT NULL,                  -- Cairo day
  expected_cash INTEGER NOT NULL, actual_cash INTEGER NOT NULL, difference INTEGER NOT NULL,
  notes TEXT,
  counted_by_owner INTEGER NOT NULL DEFAULT 1,
  is_opening INTEGER NOT NULL DEFAULT 0,       -- first count = opening balance, no shortage alert
  denominations TEXT,                          -- JSON from the denomination counter, nullable
  adjustment_tx_id INTEGER REFERENCES transactions(id),
  counted_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX idx_safe_counts_date ON safe_counts(counted_date, id);

-- 0020: numbered deposit slips. The number comes from counters('deposit') inside the
-- same transaction as both transfer rows; a failed deposit leaves neither a slip nor a movement.
CREATE TABLE cash_deposits (
  id INTEGER PRIMARY KEY,
  number INTEGER NOT NULL UNIQUE,
  from_account TEXT NOT NULL,                  -- shop or repair
  amount INTEGER NOT NULL CHECK (amount > 0),
  out_tx_id INTEGER NOT NULL REFERENCES transactions(id),
  in_tx_id INTEGER NOT NULL REFERENCES transactions(id),
  note TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX idx_cash_deposits_created ON cash_deposits(created_at, id);

-- 0012: wallet-service reconciliation. net > 0 = fee profit, net < 0 = shortage.
CREATE TABLE service_closings (
  id INTEGER PRIMARY KEY,
  closing_date TEXT NOT NULL,
  net INTEGER NOT NULL,
  notes TEXT,
  closed_by_owner INTEGER NOT NULL DEFAULT 0,
  closed_at TEXT NOT NULL DEFAULT (datetime('now')),
  reviewed_at TEXT
);

-- ───────── Purchases ─────────
CREATE TABLE purchase_invoices (
  id INTEGER PRIMARY KEY,
  number INTEGER NOT NULL UNIQUE,
  request_id TEXT UNIQUE,                    -- idempotency
  kind TEXT NOT NULL CHECK (kind IN ('products','phones')),
  supplier_id INTEGER REFERENCES suppliers(id),
  invoice_date TEXT NOT NULL,
  subtotal INTEGER NOT NULL, discount INTEGER NOT NULL DEFAULT 0,
  tax_rate_bp INTEGER NOT NULL DEFAULT 0,   -- snapshot; 0 while tax is disabled
  tax INTEGER NOT NULL DEFAULT 0, total INTEGER NOT NULL,
  notes TEXT,
  status TEXT NOT NULL DEFAULT 'posted' CHECK (status IN ('draft','posted','void')),
  created_at TEXT NOT NULL DEFAULT (datetime('now')), voided_at TEXT,
  purchase_order_id INTEGER REFERENCES purchase_orders(id)   -- 0043: nullable link; old invoices untouched
);
CREATE INDEX idx_pi_date ON purchase_invoices(invoice_date);
CREATE INDEX idx_purchase_invoices_order ON purchase_invoices(purchase_order_id);

CREATE TABLE purchase_items (
  id INTEGER PRIMARY KEY,
  invoice_id INTEGER NOT NULL REFERENCES purchase_invoices(id),
  product_id INTEGER REFERENCES products(id),
  phone_id   INTEGER REFERENCES phones(id),
  description TEXT,
  qty INTEGER NOT NULL DEFAULT 1 CHECK (qty > 0),
  unit_cost INTEGER NOT NULL, discount INTEGER NOT NULL DEFAULT 0,
  line_total INTEGER NOT NULL,
  CHECK ((product_id IS NOT NULL) <> (phone_id IS NOT NULL))
);
CREATE INDEX idx_pitems_invoice ON purchase_items(invoice_id);

-- ───────── Sales ─────────
CREATE TABLE sales_invoices (
  id INTEGER PRIMARY KEY,
  number INTEGER NOT NULL UNIQUE,
  request_id TEXT UNIQUE,
  kind TEXT NOT NULL CHECK (kind IN ('products','phones')),
  customer_id INTEGER REFERENCES customers(id),
  invoice_date TEXT NOT NULL,
  subtotal INTEGER NOT NULL, discount INTEGER NOT NULL DEFAULT 0,
  tax_rate_bp INTEGER NOT NULL DEFAULT 0,   -- snapshot; 0 while tax is disabled
  tax INTEGER NOT NULL DEFAULT 0, total INTEGER NOT NULL,
  warranty_days INTEGER NOT NULL DEFAULT 0,
  notes TEXT,
  status TEXT NOT NULL DEFAULT 'posted' CHECK (status IN ('draft','posted','void')),
  created_at TEXT NOT NULL DEFAULT (datetime('now')), voided_at TEXT
);
CREATE INDEX idx_si_date ON sales_invoices(invoice_date);
CREATE INDEX idx_si_date_status_total ON sales_invoices(invoice_date, status, total);
CREATE INDEX idx_si_customer_status_total ON sales_invoices(customer_id, status, total);

CREATE TABLE sales_items (
  id INTEGER PRIMARY KEY,
  invoice_id INTEGER NOT NULL REFERENCES sales_invoices(id),
  product_id INTEGER REFERENCES products(id),
  phone_id   INTEGER REFERENCES phones(id),
  description TEXT,
  qty INTEGER NOT NULL DEFAULT 1 CHECK (qty > 0),
  unit_price INTEGER NOT NULL, unit_cost INTEGER NOT NULL,   -- cost snapshot for profit
  discount INTEGER NOT NULL DEFAULT 0, line_total INTEGER NOT NULL,
  CHECK ((product_id IS NOT NULL) <> (phone_id IS NOT NULL))
);
CREATE INDEX idx_sitems_invoice ON sales_items(invoice_id);
CREATE INDEX idx_sitems_invoice_cost ON sales_items(invoice_id, cost_total, qty, unit_cost);
CREATE INDEX idx_sitems_phone ON sales_items(phone_id);  -- double-sale prevented via phones.status in a transaction (allows return + resale)


-- ───────── Returns ─────────
-- Sales return: customer gives goods back, shop refunds cash (out of 'shop' account).
CREATE TABLE sales_returns (
  id INTEGER PRIMARY KEY,
  number INTEGER NOT NULL UNIQUE,
  request_id TEXT UNIQUE,
  sales_invoice_id INTEGER REFERENCES sales_invoices(id),  -- always set; enforced in service
  customer_id INTEGER REFERENCES customers(id),
  return_date TEXT NOT NULL,
  subtotal INTEGER NOT NULL, tax INTEGER NOT NULL DEFAULT 0, total_refund INTEGER NOT NULL,
  reason TEXT, notes TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX idx_sr_invoice ON sales_returns(sales_invoice_id);

CREATE TABLE sales_return_items (
  id INTEGER PRIMARY KEY,
  return_id INTEGER NOT NULL REFERENCES sales_returns(id),
  sales_item_id INTEGER REFERENCES sales_items(id),        -- link to original line (cap qty to sold - already returned)
  product_id INTEGER REFERENCES products(id),
  phone_id   INTEGER REFERENCES phones(id),
  qty INTEGER NOT NULL DEFAULT 1 CHECK (qty > 0),
  unit_refund INTEGER NOT NULL, unit_cost INTEGER NOT NULL, -- cost snapshot keeps profit correct
  line_total INTEGER NOT NULL,
  restock INTEGER NOT NULL DEFAULT 1,                       -- 0 = damaged, do not return to stock
  CHECK ((product_id IS NOT NULL) <> (phone_id IS NOT NULL))
);
CREATE INDEX idx_sri_return ON sales_return_items(return_id);

-- Purchase return: shop sends goods back to supplier, supplier refunds cash (into 'shop' account).
CREATE TABLE purchase_returns (
  id INTEGER PRIMARY KEY,
  number INTEGER NOT NULL UNIQUE,
  request_id TEXT UNIQUE,
  purchase_invoice_id INTEGER REFERENCES purchase_invoices(id),
  supplier_id INTEGER REFERENCES suppliers(id),
  return_date TEXT NOT NULL,
  subtotal INTEGER NOT NULL, tax INTEGER NOT NULL DEFAULT 0, total_refund INTEGER NOT NULL,
  reason TEXT, notes TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE purchase_return_items (
  id INTEGER PRIMARY KEY,
  return_id INTEGER NOT NULL REFERENCES purchase_returns(id),
  purchase_item_id INTEGER REFERENCES purchase_items(id),
  product_id INTEGER REFERENCES products(id),
  phone_id   INTEGER REFERENCES phones(id),
  qty INTEGER NOT NULL DEFAULT 1 CHECK (qty > 0),
  unit_cost INTEGER NOT NULL, line_total INTEGER NOT NULL,
  CHECK ((product_id IS NOT NULL) <> (phone_id IS NOT NULL))
);
CREATE INDEX idx_pri_return ON purchase_return_items(return_id);

-- ───────── Purchase orders (drafts, no money/stock) ─────────
CREATE TABLE purchase_orders (
  id INTEGER PRIMARY KEY,
  number INTEGER NOT NULL UNIQUE,
  request_id TEXT UNIQUE,                    -- idempotency
  supplier_id INTEGER NOT NULL REFERENCES suppliers(id),
  kind TEXT NOT NULL CHECK (kind IN ('products','phones')),
  status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open','converted','cancelled')),
  note TEXT,
  created_by INTEGER,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  closed_at TEXT
);
CREATE INDEX idx_purchase_orders_supplier_status ON purchase_orders(supplier_id, status);
CREATE INDEX idx_purchase_orders_status_created ON purchase_orders(status, created_at, id);

CREATE TABLE purchase_order_items (
  id INTEGER PRIMARY KEY,
  order_id INTEGER NOT NULL REFERENCES purchase_orders(id) ON DELETE CASCADE,
  product_id INTEGER REFERENCES products(id),
  device_model_id INTEGER REFERENCES device_models(id),
  description TEXT,                          -- phone snapshot (brand/model)
  qty_ordered INTEGER NOT NULL CHECK (qty_ordered > 0),
  qty_received INTEGER NOT NULL DEFAULT 0 CHECK (qty_received >= 0),
  note TEXT,
  CHECK ((product_id IS NOT NULL AND device_model_id IS NULL) OR (product_id IS NULL AND device_model_id IS NOT NULL)),
  CHECK (qty_received <= qty_ordered)
);
CREATE UNIQUE INDEX idx_purchase_order_items_product ON purchase_order_items(order_id, product_id) WHERE product_id IS NOT NULL;
CREATE UNIQUE INDEX idx_purchase_order_items_model ON purchase_order_items(order_id, device_model_id) WHERE device_model_id IS NOT NULL;
CREATE INDEX idx_purchase_order_items_order ON purchase_order_items(order_id);

-- ───────── Repairs (own cashbox: account 'repair') ─────────
CREATE TABLE repair_tickets (
  id INTEGER PRIMARY KEY,
  number INTEGER NOT NULL UNIQUE,
  customer_name TEXT NOT NULL, customer_phone TEXT NOT NULL,
  device_model TEXT NOT NULL,
  fault TEXT NOT NULL,
  accessories TEXT,                            -- شريحة، كفر، شاحن...
  lock_code TEXT,                              -- optional (encrypt at rest recommended)
  -- 0037: none (no lock) | text (PIN/password) | pattern (gesture "1-5-9-8", dots 1..9 top-right→bottom-left)
  lock_type TEXT NOT NULL DEFAULT 'text' CHECK (lock_type IN ('none','text','pattern')),
  status TEXT NOT NULL DEFAULT 'received'
    CHECK (status IN ('received','in_progress','ready','delivered','cancelled')),
  estimated_price INTEGER, final_price INTEGER,
  received_at TEXT NOT NULL DEFAULT (datetime('now')),
  ready_at TEXT, delivered_at TEXT,
  related_ticket_id INTEGER REFERENCES repair_tickets(id),  -- optional: same device/issue came back
  notes TEXT
);
CREATE INDEX idx_rt_status ON repair_tickets(status);
CREATE INDEX idx_rt_phone  ON repair_tickets(customer_phone);

CREATE TABLE repair_parts (
  id INTEGER PRIMARY KEY,
  ticket_id INTEGER NOT NULL REFERENCES repair_tickets(id),
  product_id INTEGER REFERENCES products(id),  -- from shop stock => internal transfer at cost
  -- 0025: stock | customer (with the device: no stock/cost/money) | external (cost filled by owner later)
  source TEXT NOT NULL DEFAULT 'stock' CHECK (source IN ('stock','customer','external')),
  description TEXT, qty INTEGER NOT NULL DEFAULT 1, unit_cost INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE repair_payments (
  id INTEGER PRIMARY KEY,
  ticket_id INTEGER NOT NULL REFERENCES repair_tickets(id),
  type TEXT NOT NULL CHECK (type IN ('deposit','final','refund')),
  amount INTEGER NOT NULL CHECK (amount > 0),
  transaction_id INTEGER REFERENCES transactions(id),
  paid_at TEXT NOT NULL DEFAULT (datetime('now'))
);

-- circular FK helper for phones.purchase_item_id is enforced in the service layer

-- 0008: FIFO cost lots (regular products)
CREATE TABLE stock_lots (
  id INTEGER PRIMARY KEY,
  product_id INTEGER NOT NULL REFERENCES products(id),
  purchase_item_id INTEGER REFERENCES purchase_items(id),
  received_at TEXT NOT NULL,
  qty_in INTEGER NOT NULL CHECK (qty_in > 0),
  qty_remaining INTEGER NOT NULL CHECK (qty_remaining >= 0 AND qty_remaining <= qty_in),
  unit_cost INTEGER NOT NULL CHECK (unit_cost >= 0)
);
CREATE INDEX idx_stock_lots_product_fifo ON stock_lots(product_id, received_at, purchase_item_id, id) WHERE qty_remaining > 0;

-- 0033: Excel import batches. The batch number is the id; no counter row is seeded.
CREATE TABLE import_batches (
  id INTEGER PRIMARY KEY,
  file_name TEXT NOT NULL, file_hash TEXT NOT NULL,
  mode TEXT NOT NULL CHECK (mode IN ('create_only','create_update')),
  create_categories INTEGER NOT NULL DEFAULT 0,
  new_count INTEGER NOT NULL DEFAULT 0, updated_count INTEGER NOT NULL DEFAULT 0,
  skipped_count INTEGER NOT NULL DEFAULT 0, error_count INTEGER NOT NULL DEFAULT 0,
  warning_count INTEGER NOT NULL DEFAULT 0,
  opening_value INTEGER NOT NULL DEFAULT 0 CHECK (opening_value >= 0),
  created_by_user_id INTEGER REFERENCES users(id),
  created_by_device_id INTEGER REFERENCES devices(id),
  created_at TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'completed' CHECK (status IN ('completed','cancelled')),
  cancelled_at TEXT, cancelled_by_user_id INTEGER REFERENCES users(id)
);
CREATE INDEX idx_import_batches_created ON import_batches(created_at, id);
CREATE INDEX idx_import_batches_hash ON import_batches(file_hash);

CREATE TABLE import_batch_items (
  id INTEGER PRIMARY KEY,
  batch_id INTEGER NOT NULL REFERENCES import_batches(id) ON DELETE CASCADE,
  product_id INTEGER NOT NULL REFERENCES products(id),
  action TEXT NOT NULL CHECK (action IN ('new','updated')),
  lot_id INTEGER REFERENCES stock_lots(id),
  opening_qty INTEGER NOT NULL DEFAULT 0, unit_cost INTEGER NOT NULL DEFAULT 0,
  notes TEXT
);
CREATE INDEX idx_import_batch_items_batch ON import_batch_items(batch_id);
CREATE INDEX idx_import_batch_items_product ON import_batch_items(product_id);

CREATE TABLE sale_item_lots (
  id INTEGER PRIMARY KEY,
  sales_item_id INTEGER NOT NULL REFERENCES sales_items(id),
  lot_id INTEGER REFERENCES stock_lots(id),
  qty INTEGER NOT NULL CHECK (qty > 0),
  unit_cost INTEGER NOT NULL
);
CREATE INDEX idx_sale_item_lots_item ON sale_item_lots(sales_item_id);
-- sales_items.cost_total INTEGER (added by 0008): exact cost of the line; unit_cost is a rounded average.
-- ───────── Supplier debts (Part B) ─────────
CREATE TABLE payment_allocations (
  id INTEGER PRIMARY KEY,
  party_type TEXT NOT NULL CHECK (party_type IN ('supplier','customer')),
  doc_type TEXT NOT NULL CHECK (doc_type IN ('purchase_invoice','sales_invoice','customer_opening')),  -- 0034
  doc_id INTEGER NOT NULL,
  transaction_id INTEGER NOT NULL REFERENCES transactions(id),
  amount INTEGER NOT NULL CHECK (amount > 0),
  at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX idx_alloc_doc ON payment_allocations(doc_type, doc_id);
CREATE INDEX idx_alloc_tx  ON payment_allocations(transaction_id);
CREATE INDEX idx_alloc_party_doc ON payment_allocations(party_type, doc_type, doc_id);
-- 0029: createSale allocates every posted payment in the same transaction; the backfill adds
-- one allocation per old original sale transaction that had none. Sales dashboard keeps its
-- transactions+allocations dedup for legacy rows.
-- 0015: a return first reduces the invoice's remaining debt; the rest is cash.
ALTER TABLE purchase_returns ADD COLUMN debt_reduction INTEGER NOT NULL DEFAULT 0;
ALTER TABLE sales_returns    ADD COLUMN debt_reduction INTEGER NOT NULL DEFAULT 0;
CREATE INDEX idx_returns_invoice_reduction ON sales_returns(sales_invoice_id, debt_reduction);

-- 0023: nullable actor columns. Old rows are never backfilled (the UI shows "—").
-- closed_by_owner / counted_by_owner remain the old boolean flags; closed_by is the actor.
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

-- 0026: optional invoice photo on an expense transaction (relative path under data/images/expenses).
ALTER TABLE transactions ADD COLUMN expense_image_path TEXT;

-- 0027: scheduled supplier payments. A plan only — no transactions row, no balance change.
CREATE TABLE supplier_payment_schedule (
  id INTEGER PRIMARY KEY,
  supplier_id INTEGER NOT NULL REFERENCES suppliers(id),
  due_date TEXT NOT NULL,                       -- current (possibly postponed) Cairo day (YYYY-MM-DD)
  original_due_date TEXT NOT NULL,              -- first due day, never changed by postpone
  postpone_count INTEGER NOT NULL DEFAULT 0,
  amount INTEGER NOT NULL CHECK (amount > 0),   -- piasters
  note TEXT,
  status TEXT NOT NULL DEFAULT 'scheduled' CHECK (status IN ('scheduled','paid','cancelled')),
  payment_transaction_id INTEGER REFERENCES transactions(id),
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  created_by INTEGER                             -- 0023 actor column, nullable
);
CREATE INDEX idx_supplier_schedule_due ON supplier_payment_schedule(due_date, status);
CREATE INDEX idx_supplier_schedule_supplier ON supplier_payment_schedule(supplier_id, status);
ALTER TABLE suppliers ADD COLUMN categories TEXT;




-- 0036: advanced search index (FTS5 trigram) + Arabic/Latin normalizer in SQL.
-- FTS5 is built into better-sqlite3; no custom functions are registered.

CREATE VIRTUAL TABLE search_fts USING fts5(
  entity_type UNINDEXED,
  entity_id UNINDEXED,
  is_active UNINDEXED,
  text,
  tokenize='trigram'
);

CREATE VIEW search_source AS
SELECT 'product' AS entity_type,
       p.id AS entity_id,
       p.is_active AS is_active,
       COALESCE(p.name, '') || ' ' ||
       COALESCE(p.sku, '') || ' ' ||
       COALESCE(p.barcode, '') AS raw_text
FROM products p
UNION ALL
SELECT 'phone',
       ph.id,
       1,
       COALESCE(ph.brand, '') || ' ' ||
       COALESCE(ph.model, '') || ' ' ||
       COALESCE(ph.serial, '') || ' ' ||
       COALESCE(ph.imei, '') || ' ' ||
       COALESCE(ph.imei2, '')
FROM phones ph
UNION ALL
SELECT 'customer',
       c.id,
       c.is_active,
       COALESCE(c.name, '') || ' ' || COALESCE(c.phone, '')
FROM customers c
UNION ALL
SELECT 'supplier',
       s.id,
       s.is_active,
       COALESCE(s.name, '') || ' ' ||
       COALESCE(s.phone, '') || ' ' ||
       COALESCE(s.business, '')
FROM suppliers s;

CREATE VIEW search_documents AS
SELECT entity_type,
       entity_id,
       is_active,
       trim(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(lower(raw_text), 'أ', 'ا'), 'إ', 'ا'), 'آ', 'ا'), 'ٱ', 'ا'), 'ى', 'ي'), 'ئ', 'ي'), 'ؤ', 'و'), 'ة', 'ه'), 'ً', ''), 'ٌ', ''), 'ٍ', ''), 'َ', ''), 'ُ', ''), 'ِ', ''), 'ّ', ''), 'ْ', ''), 'ٰ', ''), 'ـ', ''), '٠', '0'), '١', '1'), '٢', '2'), '٣', '3'), '٤', '4'), '٥', '5'), '٦', '6'), '٧', '7'), '٨', '8'), '٩', '9'), '۰', '0'), '۱', '1'), '۲', '2'), '۳', '3'), '۴', '4'), '۵', '5'), '۶', '6'), '۷', '7'), '۸', '8'), '۹', '9'), '	', ' '), '
', ' '), '
', ' '), '  ', ' '), '  ', ' '), '  ', ' '), '  ', ' '), '  ', ' ')) AS text
FROM search_source;

INSERT INTO search_fts(rowid, entity_type, entity_id, is_active, text)
SELECT CASE entity_type
         WHEN 'product' THEN 1000000000000 + entity_id
         WHEN 'phone' THEN 2000000000000 + entity_id
         WHEN 'customer' THEN 3000000000000 + entity_id
         WHEN 'supplier' THEN 4000000000000 + entity_id
       END,
       entity_type, entity_id, is_active, text
FROM search_documents;

CREATE TRIGGER search_products_ai AFTER INSERT ON products BEGIN
  INSERT INTO search_fts(rowid, entity_type, entity_id, is_active, text)
  VALUES (1000000000000 + NEW.id, 'product', NEW.id, NEW.is_active, trim(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(lower(COALESCE(NEW.name, '') || ' ' || COALESCE(NEW.sku, '') || ' ' || COALESCE(NEW.barcode, '')), 'أ', 'ا'), 'إ', 'ا'), 'آ', 'ا'), 'ٱ', 'ا'), 'ى', 'ي'), 'ئ', 'ي'), 'ؤ', 'و'), 'ة', 'ه'), 'ً', ''), 'ٌ', ''), 'ٍ', ''), 'َ', ''), 'ُ', ''), 'ِ', ''), 'ّ', ''), 'ْ', ''), 'ٰ', ''), 'ـ', ''), '٠', '0'), '١', '1'), '٢', '2'), '٣', '3'), '٤', '4'), '٥', '5'), '٦', '6'), '٧', '7'), '٨', '8'), '٩', '9'), '۰', '0'), '۱', '1'), '۲', '2'), '۳', '3'), '۴', '4'), '۵', '5'), '۶', '6'), '۷', '7'), '۸', '8'), '۹', '9'), '	', ' '), '
', ' '), '
', ' '), '  ', ' '), '  ', ' '), '  ', ' '), '  ', ' '), '  ', ' ')));
END;

CREATE TRIGGER search_products_ad AFTER DELETE ON products BEGIN
  DELETE FROM search_fts WHERE rowid = 1000000000000 + OLD.id;
END;

CREATE TRIGGER search_products_au AFTER UPDATE OF name, sku, barcode, is_active ON products BEGIN
  DELETE FROM search_fts WHERE rowid = 1000000000000 + OLD.id;
  INSERT INTO search_fts(rowid, entity_type, entity_id, is_active, text)
  VALUES (1000000000000 + NEW.id, 'product', NEW.id, NEW.is_active, trim(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(lower(COALESCE(NEW.name, '') || ' ' || COALESCE(NEW.sku, '') || ' ' || COALESCE(NEW.barcode, '')), 'أ', 'ا'), 'إ', 'ا'), 'آ', 'ا'), 'ٱ', 'ا'), 'ى', 'ي'), 'ئ', 'ي'), 'ؤ', 'و'), 'ة', 'ه'), 'ً', ''), 'ٌ', ''), 'ٍ', ''), 'َ', ''), 'ُ', ''), 'ِ', ''), 'ّ', ''), 'ْ', ''), 'ٰ', ''), 'ـ', ''), '٠', '0'), '١', '1'), '٢', '2'), '٣', '3'), '٤', '4'), '٥', '5'), '٦', '6'), '٧', '7'), '٨', '8'), '٩', '9'), '۰', '0'), '۱', '1'), '۲', '2'), '۳', '3'), '۴', '4'), '۵', '5'), '۶', '6'), '۷', '7'), '۸', '8'), '۹', '9'), '	', ' '), '
', ' '), '
', ' '), '  ', ' '), '  ', ' '), '  ', ' '), '  ', ' '), '  ', ' ')));
END;

CREATE TRIGGER search_phones_ai AFTER INSERT ON phones BEGIN
  INSERT INTO search_fts(rowid, entity_type, entity_id, is_active, text)
  VALUES (2000000000000 + NEW.id, 'phone', NEW.id, 1, trim(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(lower(COALESCE(NEW.brand, '') || ' ' || COALESCE(NEW.model, '') || ' ' || COALESCE(NEW.serial, '') || ' ' || COALESCE(NEW.imei, '') || ' ' || COALESCE(NEW.imei2, '')), 'أ', 'ا'), 'إ', 'ا'), 'آ', 'ا'), 'ٱ', 'ا'), 'ى', 'ي'), 'ئ', 'ي'), 'ؤ', 'و'), 'ة', 'ه'), 'ً', ''), 'ٌ', ''), 'ٍ', ''), 'َ', ''), 'ُ', ''), 'ِ', ''), 'ّ', ''), 'ْ', ''), 'ٰ', ''), 'ـ', ''), '٠', '0'), '١', '1'), '٢', '2'), '٣', '3'), '٤', '4'), '٥', '5'), '٦', '6'), '٧', '7'), '٨', '8'), '٩', '9'), '۰', '0'), '۱', '1'), '۲', '2'), '۳', '3'), '۴', '4'), '۵', '5'), '۶', '6'), '۷', '7'), '۸', '8'), '۹', '9'), '	', ' '), '
', ' '), '
', ' '), '  ', ' '), '  ', ' '), '  ', ' '), '  ', ' '), '  ', ' ')));
END;

CREATE TRIGGER search_phones_ad AFTER DELETE ON phones BEGIN
  DELETE FROM search_fts WHERE rowid = 2000000000000 + OLD.id;
END;

CREATE TRIGGER search_phones_au AFTER UPDATE OF brand, model, serial, imei, imei2 ON phones BEGIN
  DELETE FROM search_fts WHERE rowid = 2000000000000 + OLD.id;
  INSERT INTO search_fts(rowid, entity_type, entity_id, is_active, text)
  VALUES (2000000000000 + NEW.id, 'phone', NEW.id, 1, trim(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(lower(COALESCE(NEW.brand, '') || ' ' || COALESCE(NEW.model, '') || ' ' || COALESCE(NEW.serial, '') || ' ' || COALESCE(NEW.imei, '') || ' ' || COALESCE(NEW.imei2, '')), 'أ', 'ا'), 'إ', 'ا'), 'آ', 'ا'), 'ٱ', 'ا'), 'ى', 'ي'), 'ئ', 'ي'), 'ؤ', 'و'), 'ة', 'ه'), 'ً', ''), 'ٌ', ''), 'ٍ', ''), 'َ', ''), 'ُ', ''), 'ِ', ''), 'ّ', ''), 'ْ', ''), 'ٰ', ''), 'ـ', ''), '٠', '0'), '١', '1'), '٢', '2'), '٣', '3'), '٤', '4'), '٥', '5'), '٦', '6'), '٧', '7'), '٨', '8'), '٩', '9'), '۰', '0'), '۱', '1'), '۲', '2'), '۳', '3'), '۴', '4'), '۵', '5'), '۶', '6'), '۷', '7'), '۸', '8'), '۹', '9'), '	', ' '), '
', ' '), '
', ' '), '  ', ' '), '  ', ' '), '  ', ' '), '  ', ' '), '  ', ' ')));
END;

CREATE TRIGGER search_customers_ai AFTER INSERT ON customers BEGIN
  INSERT INTO search_fts(rowid, entity_type, entity_id, is_active, text)
  VALUES (3000000000000 + NEW.id, 'customer', NEW.id, NEW.is_active, trim(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(lower(COALESCE(NEW.name, '') || ' ' || COALESCE(NEW.phone, '')), 'أ', 'ا'), 'إ', 'ا'), 'آ', 'ا'), 'ٱ', 'ا'), 'ى', 'ي'), 'ئ', 'ي'), 'ؤ', 'و'), 'ة', 'ه'), 'ً', ''), 'ٌ', ''), 'ٍ', ''), 'َ', ''), 'ُ', ''), 'ِ', ''), 'ّ', ''), 'ْ', ''), 'ٰ', ''), 'ـ', ''), '٠', '0'), '١', '1'), '٢', '2'), '٣', '3'), '٤', '4'), '٥', '5'), '٦', '6'), '٧', '7'), '٨', '8'), '٩', '9'), '۰', '0'), '۱', '1'), '۲', '2'), '۳', '3'), '۴', '4'), '۵', '5'), '۶', '6'), '۷', '7'), '۸', '8'), '۹', '9'), '	', ' '), '
', ' '), '
', ' '), '  ', ' '), '  ', ' '), '  ', ' '), '  ', ' '), '  ', ' ')));
END;

CREATE TRIGGER search_customers_ad AFTER DELETE ON customers BEGIN
  DELETE FROM search_fts WHERE rowid = 3000000000000 + OLD.id;
END;

CREATE TRIGGER search_customers_au AFTER UPDATE OF name, phone, is_active ON customers BEGIN
  DELETE FROM search_fts WHERE rowid = 3000000000000 + OLD.id;
  INSERT INTO search_fts(rowid, entity_type, entity_id, is_active, text)
  VALUES (3000000000000 + NEW.id, 'customer', NEW.id, NEW.is_active, trim(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(lower(COALESCE(NEW.name, '') || ' ' || COALESCE(NEW.phone, '')), 'أ', 'ا'), 'إ', 'ا'), 'آ', 'ا'), 'ٱ', 'ا'), 'ى', 'ي'), 'ئ', 'ي'), 'ؤ', 'و'), 'ة', 'ه'), 'ً', ''), 'ٌ', ''), 'ٍ', ''), 'َ', ''), 'ُ', ''), 'ِ', ''), 'ّ', ''), 'ْ', ''), 'ٰ', ''), 'ـ', ''), '٠', '0'), '١', '1'), '٢', '2'), '٣', '3'), '٤', '4'), '٥', '5'), '٦', '6'), '٧', '7'), '٨', '8'), '٩', '9'), '۰', '0'), '۱', '1'), '۲', '2'), '۳', '3'), '۴', '4'), '۵', '5'), '۶', '6'), '۷', '7'), '۸', '8'), '۹', '9'), '	', ' '), '
', ' '), '
', ' '), '  ', ' '), '  ', ' '), '  ', ' '), '  ', ' '), '  ', ' ')));
END;

CREATE TRIGGER search_suppliers_ai AFTER INSERT ON suppliers BEGIN
  INSERT INTO search_fts(rowid, entity_type, entity_id, is_active, text)
  VALUES (4000000000000 + NEW.id, 'supplier', NEW.id, NEW.is_active, trim(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(lower(COALESCE(NEW.name, '') || ' ' || COALESCE(NEW.phone, '') || ' ' || COALESCE(NEW.business, '')), 'أ', 'ا'), 'إ', 'ا'), 'آ', 'ا'), 'ٱ', 'ا'), 'ى', 'ي'), 'ئ', 'ي'), 'ؤ', 'و'), 'ة', 'ه'), 'ً', ''), 'ٌ', ''), 'ٍ', ''), 'َ', ''), 'ُ', ''), 'ِ', ''), 'ّ', ''), 'ْ', ''), 'ٰ', ''), 'ـ', ''), '٠', '0'), '١', '1'), '٢', '2'), '٣', '3'), '٤', '4'), '٥', '5'), '٦', '6'), '٧', '7'), '٨', '8'), '٩', '9'), '۰', '0'), '۱', '1'), '۲', '2'), '۳', '3'), '۴', '4'), '۵', '5'), '۶', '6'), '۷', '7'), '۸', '8'), '۹', '9'), '	', ' '), '
', ' '), '
', ' '), '  ', ' '), '  ', ' '), '  ', ' '), '  ', ' '), '  ', ' ')));
END;

CREATE TRIGGER search_suppliers_ad AFTER DELETE ON suppliers BEGIN
  DELETE FROM search_fts WHERE rowid = 4000000000000 + OLD.id;
END;

CREATE TRIGGER search_suppliers_au AFTER UPDATE OF name, phone, business, is_active ON suppliers BEGIN
  DELETE FROM search_fts WHERE rowid = 4000000000000 + OLD.id;
  INSERT INTO search_fts(rowid, entity_type, entity_id, is_active, text)
  VALUES (4000000000000 + NEW.id, 'supplier', NEW.id, NEW.is_active, trim(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(lower(COALESCE(NEW.name, '') || ' ' || COALESCE(NEW.phone, '') || ' ' || COALESCE(NEW.business, '')), 'أ', 'ا'), 'إ', 'ا'), 'آ', 'ا'), 'ٱ', 'ا'), 'ى', 'ي'), 'ئ', 'ي'), 'ؤ', 'و'), 'ة', 'ه'), 'ً', ''), 'ٌ', ''), 'ٍ', ''), 'َ', ''), 'ُ', ''), 'ِ', ''), 'ّ', ''), 'ْ', ''), 'ٰ', ''), 'ـ', ''), '٠', '0'), '١', '1'), '٢', '2'), '٣', '3'), '٤', '4'), '٥', '5'), '٦', '6'), '٧', '7'), '٨', '8'), '٩', '9'), '۰', '0'), '۱', '1'), '۲', '2'), '۳', '3'), '۴', '4'), '۵', '5'), '۶', '6'), '۷', '7'), '۸', '8'), '۹', '9'), '	', ' '), '
', ' '), '
', ' '), '  ', ' '), '  ', ' '), '  ', ' '), '  ', ' '), '  ', ' ')));
END;

-- Verification: backfill count must equal the total number of source rows.
CREATE TEMP TABLE z36_check(dummy INTEGER);

CREATE TEMP TRIGGER z36_verify_count BEFORE INSERT ON z36_check
WHEN (SELECT COUNT(*) FROM search_fts) <> (
  (SELECT COUNT(*) FROM products) +
  (SELECT COUNT(*) FROM phones) +
  (SELECT COUNT(*) FROM customers) +
  (SELECT COUNT(*) FROM suppliers)
)
BEGIN
  SELECT RAISE(ABORT, '0036: search_fts backfill count mismatch');
END;

INSERT INTO z36_check(dummy) VALUES (1);
DROP TABLE z36_check;


-- 0040: idempotent sale creation (additive; keys pruned after 7 days, invoices never deleted)
CREATE TABLE IF NOT EXISTS idempotency_keys (
  id INTEGER PRIMARY KEY,
  scope TEXT NOT NULL,              -- device/user scope
  key TEXT NOT NULL,                -- client UUID
  route TEXT NOT NULL,
  request_hash TEXT NOT NULL,
  response_json TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  UNIQUE(scope, key)
);
CREATE INDEX IF NOT EXISTS idx_idempotency_keys_created_at ON idempotency_keys(created_at);

-- 0041: repair device catalog. Seed data is synced from a bundled JSON at server startup.
CREATE TABLE device_brands (
  id INTEGER PRIMARY KEY,
  name TEXT NOT NULL,
  name_norm TEXT NOT NULL UNIQUE,
  aliases TEXT NOT NULL DEFAULT '[]', -- JSON array of normalized/display aliases
  source TEXT NOT NULL DEFAULT 'seed' CHECK (source IN ('seed', 'owner')),
  is_active INTEGER NOT NULL DEFAULT 1 CHECK (is_active IN (0, 1))
);

CREATE TABLE device_models (
  id INTEGER PRIMARY KEY,
  brand_id INTEGER NOT NULL REFERENCES device_brands(id),
  name TEXT NOT NULL,
  name_norm TEXT NOT NULL,
  device_type TEXT NOT NULL CHECK (device_type IN ('phone', 'tablet', 'other')),
  release_year INTEGER,
  aliases TEXT NOT NULL DEFAULT '[]', -- JSON array
  search_text TEXT NOT NULL DEFAULT '', -- normalized brand + model + aliases
  source TEXT NOT NULL DEFAULT 'seed' CHECK (source IN ('seed', 'owner')),
  is_active INTEGER NOT NULL DEFAULT 1 CHECK (is_active IN (0, 1)),
  UNIQUE (brand_id, name_norm)
);

CREATE INDEX idx_device_models_search_text ON device_models(search_text);
CREATE INDEX idx_device_models_brand_id ON device_models(brand_id);

-- 0041: optional link from a repair ticket to a catalog model (snapshot text stays in device_model).
ALTER TABLE repair_tickets ADD COLUMN catalog_model_id INTEGER REFERENCES device_models(id);
