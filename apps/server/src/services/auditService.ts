import type { Db } from "../db/index.js";

export function audit(
  db: Db,
  entry: {
    action: string;
    deviceName?: string;
    entity?: string;
    entityId?: number;
    before?: unknown;
    after?: unknown;
    userId?: number | null;
    deviceId?: number | null;
  },
): void {
  db.prepare(
    `INSERT INTO audit_log(device_name, action, entity, entity_id, before_json, after_json, user_id, device_id)
     VALUES (?,?,?,?,?,?,?,?)`,
  ).run(
    entry.deviceName ?? null,
    entry.action,
    entry.entity ?? null,
    entry.entityId ?? null,
    entry.before === undefined ? null : JSON.stringify(entry.before),
    entry.after === undefined ? null : JSON.stringify(entry.after),
    entry.userId ?? null,
    entry.deviceId ?? null,
  );
}
