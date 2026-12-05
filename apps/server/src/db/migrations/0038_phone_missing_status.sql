-- cashier:foreign_keys=off
-- 0038: allow phones.status = 'missing' (used by the stocktake when a counted-out device is not found).
-- Schema only: no phone row is changed. The table is rebuilt because SQLite cannot ALTER a CHECK.
-- legacy_alter_table keeps views that read phones (search_source) valid while the table is swapped;
-- the three search_phones_* triggers die with the old table, so they are recreated verbatim from 0036.

PRAGMA legacy_alter_table = ON;

CREATE TABLE phones_new (
  id INTEGER PRIMARY KEY,
  brand TEXT NOT NULL, model TEXT NOT NULL,
  storage TEXT, color TEXT,
  imei TEXT NOT NULL UNIQUE, imei2 TEXT,
  condition TEXT NOT NULL CHECK (condition IN ('new','used')),
  condition_notes TEXT,
  cost_price INTEGER NOT NULL,
  sale_price INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'in_stock' CHECK (status IN ('in_stock','sold','returned_to_supplier','damaged','reserved','missing')),
  image_path TEXT, thumb_path TEXT,
  purchase_item_id INTEGER,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  serial TEXT,                               -- 0002
  min_sale_price INTEGER NOT NULL DEFAULT 0  -- 0003
);

CREATE TEMP TABLE z38_before(n INTEGER, id_sum INTEGER, cost_sum INTEGER, status_sum TEXT);
INSERT INTO z38_before
SELECT (SELECT COUNT(*) FROM phones),
       (SELECT COALESCE(SUM(id), 0) FROM phones),
       (SELECT COALESCE(SUM(cost_price), 0) FROM phones),
       (SELECT COALESCE(group_concat(status || ':' || n, ','), '')
          FROM (SELECT status, COUNT(*) AS n FROM phones GROUP BY status ORDER BY status));

INSERT INTO phones_new(id, brand, model, storage, color, imei, imei2, condition, condition_notes,
  cost_price, sale_price, status, image_path, thumb_path, purchase_item_id, created_at, serial, min_sale_price)
SELECT id, brand, model, storage, color, imei, imei2, condition, condition_notes,
  cost_price, sale_price, status, image_path, thumb_path, purchase_item_id, created_at, serial, min_sale_price
FROM phones;

DROP TABLE phones;
ALTER TABLE phones_new RENAME TO phones;

CREATE INDEX idx_phones_status ON phones(status);
CREATE INDEX idx_phones_model  ON phones(brand, model);
CREATE INDEX idx_phones_purchase_item ON phones(purchase_item_id);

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

PRAGMA legacy_alter_table = OFF;

CREATE TEMP TABLE z38_check(dummy INTEGER);
CREATE TEMP TRIGGER z38_verify BEFORE INSERT ON z38_check
WHEN (SELECT COUNT(*) FROM phones) <> (SELECT n FROM z38_before)
  OR (SELECT COALESCE(SUM(id), 0) FROM phones) <> (SELECT id_sum FROM z38_before)
  OR (SELECT COALESCE(SUM(cost_price), 0) FROM phones) <> (SELECT cost_sum FROM z38_before)
  OR (SELECT COALESCE(group_concat(status || ':' || n, ','), '')
        FROM (SELECT status, COUNT(*) AS n FROM phones GROUP BY status ORDER BY status))
     <> (SELECT status_sum FROM z38_before)
  OR (SELECT COUNT(*) FROM sqlite_master WHERE type = 'trigger' AND name IN
        ('search_phones_ai', 'search_phones_ad', 'search_phones_au')) <> 3
  OR (SELECT COUNT(*) FROM sqlite_master WHERE type = 'view' AND name = 'search_source') <> 1
BEGIN
  SELECT RAISE(ABORT, '0038: phones rows or search objects changed while rebuilding the status check');
END;
INSERT INTO z38_check(dummy) VALUES (1);
DROP TRIGGER z38_verify;
DROP TABLE z38_check;
DROP TABLE z38_before;
