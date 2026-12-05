import type { Db } from "../db/index.js";

export interface IdempotencyRow {
  request_hash: string;
  response_json: string;
}

export function findIdempotency(
  db: Db,
  scope: string,
  key: string,
): IdempotencyRow | undefined {
  return db
    .prepare(
      "SELECT request_hash, response_json FROM idempotency_keys WHERE scope = ? AND key = ?",
    )
    .get(scope, key) as IdempotencyRow | undefined;
}

export function insertIdempotency(
  db: Db,
  row: {
    scope: string;
    key: string;
    route: string;
    requestHash: string;
    responseJson: string;
  },
): void {
  db.prepare(
    `INSERT INTO idempotency_keys(scope, key, route, request_hash, response_json)
     VALUES (?, ?, ?, ?, ?)`,
  ).run(row.scope, row.key, row.route, row.requestHash, row.responseJson);
}
