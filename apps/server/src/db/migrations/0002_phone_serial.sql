-- Phone extras: per-device serial number (phones.serial) and multi-photo storage (phone_images).
ALTER TABLE phones ADD COLUMN serial TEXT;
CREATE TABLE phone_images (
  id INTEGER PRIMARY KEY,
  phone_id INTEGER NOT NULL REFERENCES phones(id),
  path TEXT NOT NULL,
  thumb_path TEXT NOT NULL,
  ordinal INTEGER NOT NULL DEFAULT 0,
  at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX idx_phone_images_phone ON phone_images(phone_id);
