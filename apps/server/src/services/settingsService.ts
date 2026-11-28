import type { Db } from "../db/index.js";

const SECRET_KEYS = new Set(["lan_key_hash", "owner_pin_hash"]);
type Change = { before: string | undefined; after: string };

export function getSetting(db: Db, key: string): string | undefined {
  return (
    db.prepare("SELECT value FROM settings WHERE key = ?").get(key) as
      { value: string } | undefined
  )?.value;
}

export function setSetting(db: Db, key: string, value: string): void {
  db.prepare(
    "INSERT INTO settings(key,value) VALUES (?,?) ON CONFLICT(key) DO UPDATE SET value = excluded.value",
  ).run(key, value);
}

/** All non-secret settings as an object. */
export function getPublicSettings(db: Db): Record<string, string> {
  const rows = db.prepare("SELECT key, value FROM settings").all() as {
    key: string;
    value: string;
  }[];
  return Object.fromEntries(
    rows.filter((r) => !SECRET_KEYS.has(r.key)).map((r) => [r.key, r.value]),
  );
}

export function updateSettings(
  db: Db,
  changes: Record<string, string>,
): Record<string, Change> {
  const diff: Record<string, Change> = {};
  db.transaction(() => {
    for (const [k, v] of Object.entries(changes)) {
      const before = getSetting(db, k);
      if (before !== v) {
        setSetting(db, k, v);
        diff[k] = { before, after: v };
      }
    }
  })();
  return diff;
}
