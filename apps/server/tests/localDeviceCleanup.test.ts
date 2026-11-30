import { describe, expect, it } from "vitest";
import { migrate, openDb, type Db } from "../src/db/index.js";
import { skipMigrations } from "../src/testUtils.js";

const MIGRATION = "0031_cleanup_duplicate_local_devices.sql";

function beforeCleanup(): Db {
  const db = openDb(":memory:");
  skipMigrations(db, [MIGRATION]);
  migrate(db);
  return db;
}

function runCleanup(db: Db): string[] {
  db.prepare("DELETE FROM _migrations WHERE name = ?").run(MIGRATION);
  return migrate(db);
}

function insertDevice(
  db: Db,
  id: number,
  pairedAt: string,
  revokedAt: string | null = null,
): void {
  db.prepare(
    `INSERT INTO devices(id, name, kind, token_hash, paired_at, revoked_at)
     VALUES (?, 'كاشير', 'cashier_pc', ?, ?, ?)`,
  ).run(id, `hash-${id}`, pairedAt, revokedAt);
}

function insertOpenSession(db: Db, deviceId: number): void {
  db.prepare(
    `INSERT INTO user_sessions(token_hash, device_id, created_at, last_active_at, expires_at)
     VALUES (?, ?, '2026-01-01T00:00:00.000Z', '2026-01-01T00:00:00.000Z', '2099-01-01T00:00:00.000Z')`,
  ).run(`session-${deviceId}`, deviceId);
}

function deviceState(db: Db, id: number) {
  return db
    .prepare("SELECT revoked_at FROM devices WHERE id = ?")
    .get(id) as { revoked_at: string | null };
}

function sessionState(db: Db, deviceId: number) {
  return db
    .prepare("SELECT ended_at FROM user_sessions WHERE device_id = ?")
    .get(deviceId) as { ended_at: string | null };
}

describe("0031 duplicate local device cleanup", () => {
  it("keeps one active local device, revokes duplicates and ends their sessions", () => {
    const db = beforeCleanup();

    // Numbers are deliberately not 1: the migration must follow the reuse rule, not an id.
    insertDevice(db, 7, "2026-01-01T01:00:00.000Z");
    insertDevice(db, 9, "2026-01-01T02:00:00.000Z");
    insertDevice(db, 11, "2026-01-01T03:00:00.000Z");
    for (const id of [7, 9, 11]) insertOpenSession(db, id);

    // Paired by an audit record, with an earlier paired_at than the local device.
    insertDevice(db, 4, "2025-12-31T00:00:00.000Z");
    db.prepare(
      `INSERT INTO audit_log(at, action, entity, entity_id)
       VALUES ('2025-12-31T00:00:00.000Z', 'device.paired', 'device', 4)`,
    ).run();
    insertOpenSession(db, 4);

    // Paired by a used code whose timestamp matches paired_at.
    insertDevice(db, 5, "2025-12-31T01:00:00.000Z");
    db.prepare(
      `INSERT INTO pairing_codes(code_hash, kind, expires_at, used_at)
       VALUES ('code-5', 'cashier_pc', '2025-12-31T02:00:00.000Z', '2025-12-31T01:00:00.000Z')`,
    ).run();
    insertOpenSession(db, 5);

    expect(runCleanup(db)).toContain(MIGRATION);

    expect(deviceState(db, 7).revoked_at).toBeNull();
    expect(sessionState(db, 7).ended_at).toBeNull();
    for (const id of [9, 11]) {
      expect(deviceState(db, id).revoked_at).not.toBeNull();
      expect(sessionState(db, id).ended_at).not.toBeNull();
    }
    for (const id of [4, 5]) {
      expect(deviceState(db, id).revoked_at).toBeNull();
      expect(sessionState(db, id).ended_at).toBeNull();
    }

    const activeLocal = (
      db
        .prepare(
          `SELECT COUNT(*) AS n FROM devices d
           WHERE d.kind = 'cashier_pc' AND d.name = 'كاشير' AND d.revoked_at IS NULL
             AND NOT EXISTS (SELECT 1 FROM audit_log a WHERE a.action = 'device.paired'
                             AND a.entity = 'device' AND a.entity_id = d.id)
             AND NOT EXISTS (SELECT 1 FROM pairing_codes p WHERE p.used_at IS NOT NULL
                             AND p.used_at = d.paired_at)`,
        )
        .get() as { n: number }
    ).n;
    expect(activeLocal).toBe(1);
    db.close();
  });

  it("aborts when there is no active local device to keep", () => {
    const db = beforeCleanup();
    insertDevice(db, 3, "2026-01-01T01:00:00.000Z", "2026-01-02T00:00:00.000Z");
    expect(() => runCleanup(db)).toThrow(/0031/);
    db.close();
  });
});
