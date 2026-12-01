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
', ' '), '', ' '), '  ', ' '), '  ', ' '), '  ', ' '), '  ', ' '), '  ', ' ')) AS text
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
', ' '), '', ' '), '  ', ' '), '  ', ' '), '  ', ' '), '  ', ' '), '  ', ' ')));
END;

CREATE TRIGGER search_products_ad AFTER DELETE ON products BEGIN
  DELETE FROM search_fts WHERE rowid = 1000000000000 + OLD.id;
END;

CREATE TRIGGER search_products_au AFTER UPDATE OF name, sku, barcode, is_active ON products BEGIN
  DELETE FROM search_fts WHERE rowid = 1000000000000 + OLD.id;
  INSERT INTO search_fts(rowid, entity_type, entity_id, is_active, text)
  VALUES (1000000000000 + NEW.id, 'product', NEW.id, NEW.is_active, trim(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(lower(COALESCE(NEW.name, '') || ' ' || COALESCE(NEW.sku, '') || ' ' || COALESCE(NEW.barcode, '')), 'أ', 'ا'), 'إ', 'ا'), 'آ', 'ا'), 'ٱ', 'ا'), 'ى', 'ي'), 'ئ', 'ي'), 'ؤ', 'و'), 'ة', 'ه'), 'ً', ''), 'ٌ', ''), 'ٍ', ''), 'َ', ''), 'ُ', ''), 'ِ', ''), 'ّ', ''), 'ْ', ''), 'ٰ', ''), 'ـ', ''), '٠', '0'), '١', '1'), '٢', '2'), '٣', '3'), '٤', '4'), '٥', '5'), '٦', '6'), '٧', '7'), '٨', '8'), '٩', '9'), '۰', '0'), '۱', '1'), '۲', '2'), '۳', '3'), '۴', '4'), '۵', '5'), '۶', '6'), '۷', '7'), '۸', '8'), '۹', '9'), '	', ' '), '
', ' '), '', ' '), '  ', ' '), '  ', ' '), '  ', ' '), '  ', ' '), '  ', ' ')));
END;

CREATE TRIGGER search_phones_ai AFTER INSERT ON phones BEGIN
  INSERT INTO search_fts(rowid, entity_type, entity_id, is_active, text)
  VALUES (2000000000000 + NEW.id, 'phone', NEW.id, 1, trim(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(lower(COALESCE(NEW.brand, '') || ' ' || COALESCE(NEW.model, '') || ' ' || COALESCE(NEW.serial, '') || ' ' || COALESCE(NEW.imei, '') || ' ' || COALESCE(NEW.imei2, '')), 'أ', 'ا'), 'إ', 'ا'), 'آ', 'ا'), 'ٱ', 'ا'), 'ى', 'ي'), 'ئ', 'ي'), 'ؤ', 'و'), 'ة', 'ه'), 'ً', ''), 'ٌ', ''), 'ٍ', ''), 'َ', ''), 'ُ', ''), 'ِ', ''), 'ّ', ''), 'ْ', ''), 'ٰ', ''), 'ـ', ''), '٠', '0'), '١', '1'), '٢', '2'), '٣', '3'), '٤', '4'), '٥', '5'), '٦', '6'), '٧', '7'), '٨', '8'), '٩', '9'), '۰', '0'), '۱', '1'), '۲', '2'), '۳', '3'), '۴', '4'), '۵', '5'), '۶', '6'), '۷', '7'), '۸', '8'), '۹', '9'), '	', ' '), '
', ' '), '', ' '), '  ', ' '), '  ', ' '), '  ', ' '), '  ', ' '), '  ', ' ')));
END;

CREATE TRIGGER search_phones_ad AFTER DELETE ON phones BEGIN
  DELETE FROM search_fts WHERE rowid = 2000000000000 + OLD.id;
END;

CREATE TRIGGER search_phones_au AFTER UPDATE OF brand, model, serial, imei, imei2 ON phones BEGIN
  DELETE FROM search_fts WHERE rowid = 2000000000000 + OLD.id;
  INSERT INTO search_fts(rowid, entity_type, entity_id, is_active, text)
  VALUES (2000000000000 + NEW.id, 'phone', NEW.id, 1, trim(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(lower(COALESCE(NEW.brand, '') || ' ' || COALESCE(NEW.model, '') || ' ' || COALESCE(NEW.serial, '') || ' ' || COALESCE(NEW.imei, '') || ' ' || COALESCE(NEW.imei2, '')), 'أ', 'ا'), 'إ', 'ا'), 'آ', 'ا'), 'ٱ', 'ا'), 'ى', 'ي'), 'ئ', 'ي'), 'ؤ', 'و'), 'ة', 'ه'), 'ً', ''), 'ٌ', ''), 'ٍ', ''), 'َ', ''), 'ُ', ''), 'ِ', ''), 'ّ', ''), 'ْ', ''), 'ٰ', ''), 'ـ', ''), '٠', '0'), '١', '1'), '٢', '2'), '٣', '3'), '٤', '4'), '٥', '5'), '٦', '6'), '٧', '7'), '٨', '8'), '٩', '9'), '۰', '0'), '۱', '1'), '۲', '2'), '۳', '3'), '۴', '4'), '۵', '5'), '۶', '6'), '۷', '7'), '۸', '8'), '۹', '9'), '	', ' '), '
', ' '), '', ' '), '  ', ' '), '  ', ' '), '  ', ' '), '  ', ' '), '  ', ' ')));
END;

CREATE TRIGGER search_customers_ai AFTER INSERT ON customers BEGIN
  INSERT INTO search_fts(rowid, entity_type, entity_id, is_active, text)
  VALUES (3000000000000 + NEW.id, 'customer', NEW.id, NEW.is_active, trim(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(lower(COALESCE(NEW.name, '') || ' ' || COALESCE(NEW.phone, '')), 'أ', 'ا'), 'إ', 'ا'), 'آ', 'ا'), 'ٱ', 'ا'), 'ى', 'ي'), 'ئ', 'ي'), 'ؤ', 'و'), 'ة', 'ه'), 'ً', ''), 'ٌ', ''), 'ٍ', ''), 'َ', ''), 'ُ', ''), 'ِ', ''), 'ّ', ''), 'ْ', ''), 'ٰ', ''), 'ـ', ''), '٠', '0'), '١', '1'), '٢', '2'), '٣', '3'), '٤', '4'), '٥', '5'), '٦', '6'), '٧', '7'), '٨', '8'), '٩', '9'), '۰', '0'), '۱', '1'), '۲', '2'), '۳', '3'), '۴', '4'), '۵', '5'), '۶', '6'), '۷', '7'), '۸', '8'), '۹', '9'), '	', ' '), '
', ' '), '', ' '), '  ', ' '), '  ', ' '), '  ', ' '), '  ', ' '), '  ', ' ')));
END;

CREATE TRIGGER search_customers_ad AFTER DELETE ON customers BEGIN
  DELETE FROM search_fts WHERE rowid = 3000000000000 + OLD.id;
END;

CREATE TRIGGER search_customers_au AFTER UPDATE OF name, phone, is_active ON customers BEGIN
  DELETE FROM search_fts WHERE rowid = 3000000000000 + OLD.id;
  INSERT INTO search_fts(rowid, entity_type, entity_id, is_active, text)
  VALUES (3000000000000 + NEW.id, 'customer', NEW.id, NEW.is_active, trim(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(lower(COALESCE(NEW.name, '') || ' ' || COALESCE(NEW.phone, '')), 'أ', 'ا'), 'إ', 'ا'), 'آ', 'ا'), 'ٱ', 'ا'), 'ى', 'ي'), 'ئ', 'ي'), 'ؤ', 'و'), 'ة', 'ه'), 'ً', ''), 'ٌ', ''), 'ٍ', ''), 'َ', ''), 'ُ', ''), 'ِ', ''), 'ّ', ''), 'ْ', ''), 'ٰ', ''), 'ـ', ''), '٠', '0'), '١', '1'), '٢', '2'), '٣', '3'), '٤', '4'), '٥', '5'), '٦', '6'), '٧', '7'), '٨', '8'), '٩', '9'), '۰', '0'), '۱', '1'), '۲', '2'), '۳', '3'), '۴', '4'), '۵', '5'), '۶', '6'), '۷', '7'), '۸', '8'), '۹', '9'), '	', ' '), '
', ' '), '', ' '), '  ', ' '), '  ', ' '), '  ', ' '), '  ', ' '), '  ', ' ')));
END;

CREATE TRIGGER search_suppliers_ai AFTER INSERT ON suppliers BEGIN
  INSERT INTO search_fts(rowid, entity_type, entity_id, is_active, text)
  VALUES (4000000000000 + NEW.id, 'supplier', NEW.id, NEW.is_active, trim(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(lower(COALESCE(NEW.name, '') || ' ' || COALESCE(NEW.phone, '') || ' ' || COALESCE(NEW.business, '')), 'أ', 'ا'), 'إ', 'ا'), 'آ', 'ا'), 'ٱ', 'ا'), 'ى', 'ي'), 'ئ', 'ي'), 'ؤ', 'و'), 'ة', 'ه'), 'ً', ''), 'ٌ', ''), 'ٍ', ''), 'َ', ''), 'ُ', ''), 'ِ', ''), 'ّ', ''), 'ْ', ''), 'ٰ', ''), 'ـ', ''), '٠', '0'), '١', '1'), '٢', '2'), '٣', '3'), '٤', '4'), '٥', '5'), '٦', '6'), '٧', '7'), '٨', '8'), '٩', '9'), '۰', '0'), '۱', '1'), '۲', '2'), '۳', '3'), '۴', '4'), '۵', '5'), '۶', '6'), '۷', '7'), '۸', '8'), '۹', '9'), '	', ' '), '
', ' '), '', ' '), '  ', ' '), '  ', ' '), '  ', ' '), '  ', ' '), '  ', ' ')));
END;

CREATE TRIGGER search_suppliers_ad AFTER DELETE ON suppliers BEGIN
  DELETE FROM search_fts WHERE rowid = 4000000000000 + OLD.id;
END;

CREATE TRIGGER search_suppliers_au AFTER UPDATE OF name, phone, business, is_active ON suppliers BEGIN
  DELETE FROM search_fts WHERE rowid = 4000000000000 + OLD.id;
  INSERT INTO search_fts(rowid, entity_type, entity_id, is_active, text)
  VALUES (4000000000000 + NEW.id, 'supplier', NEW.id, NEW.is_active, trim(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(lower(COALESCE(NEW.name, '') || ' ' || COALESCE(NEW.phone, '') || ' ' || COALESCE(NEW.business, '')), 'أ', 'ا'), 'إ', 'ا'), 'آ', 'ا'), 'ٱ', 'ا'), 'ى', 'ي'), 'ئ', 'ي'), 'ؤ', 'و'), 'ة', 'ه'), 'ً', ''), 'ٌ', ''), 'ٍ', ''), 'َ', ''), 'ُ', ''), 'ِ', ''), 'ّ', ''), 'ْ', ''), 'ٰ', ''), 'ـ', ''), '٠', '0'), '١', '1'), '٢', '2'), '٣', '3'), '٤', '4'), '٥', '5'), '٦', '6'), '٧', '7'), '٨', '8'), '٩', '9'), '۰', '0'), '۱', '1'), '۲', '2'), '۳', '3'), '۴', '4'), '۵', '5'), '۶', '6'), '۷', '7'), '۸', '8'), '۹', '9'), '	', ' '), '
', ' '), '', ' '), '  ', ' '), '  ', ' '), '  ', ' '), '  ', ' '), '  ', ' ')));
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
