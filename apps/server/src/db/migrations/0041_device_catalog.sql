-- 0041: repair device catalog (brands/models). Schema only; data is synced at server startup.
-- 0 rows touched (DDL only). catalog_model_id is nullable and never backfilled.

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

ALTER TABLE repair_tickets ADD COLUMN catalog_model_id INTEGER REFERENCES device_models(id);
