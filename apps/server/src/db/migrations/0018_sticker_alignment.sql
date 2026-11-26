-- 0018_sticker_alignment: repair sticker alignment + TSPL output settings.
-- Additive only: no existing rows are rewritten or deleted.

INSERT OR IGNORE INTO settings(key, value) VALUES
  ('label_offset_x', '0'),
  ('label_offset_y', '0'),
  ('label_direction', '0'),
  ('label_density', '8'),
  ('label_speed', '4');

-- Verification: abort if any required key is missing. json() throws on malformed text when the condition holds.
SELECT json(CASE WHEN (
         SELECT COUNT(*) FROM settings
         WHERE key IN ('label_offset_x','label_offset_y','label_direction','label_density','label_speed')
       ) = 5
                 THEN '[]' ELSE 'MIGRATION_0018_MISSING_STICKER_SETTINGS' END);
