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
  },
): void {
  db.prepare(
    "INSERT INTO audit_log(device_name, action, entity, entity_id, before_json, after_json) VALUES (?,?,?,?,?,?)",
  ).run(
    entry.deviceName ?? null,
    entry.action,
    entry.entity ?? null,
    entry.entityId ?? null,
    entry.before === undefined ? null : JSON.stringify(entry.before),
    entry.after === undefined ? null : JSON.stringify(entry.after),
  );
}
