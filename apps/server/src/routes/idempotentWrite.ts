import { createHash } from "node:crypto";
import type { FastifyRequest } from "fastify";
import { requestActor } from "../auth/requestContext.js";
import type { Db } from "../db/index.js";
import { AppError } from "../errors.js";
import * as repo from "../repositories/idempotencyRepository.js";

export const IDEMPOTENCY_HEADER = "x-idempotency-key";

function stableJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(stableJson).join(",")}]`;
  if (value && typeof value === "object") {
    const object = value as Record<string, unknown>;
    return `{${Object.keys(object)
      .sort()
      .map((key) => `${JSON.stringify(key)}:${stableJson(object[key])}`)
      .join(",")}}`;
  }
  return JSON.stringify(value) ?? "null";
}

/**
 * Runs a money write once per client key. The key row and the write share one transaction,
 * so a repeated request gets the first response and a failed one can be sent again.
 * Previews (dry_run) are never stored.
 */
export function idempotentWrite<T>(db: Db, req: FastifyRequest, run: () => T): T {
  const header = req.headers[IDEMPOTENCY_HEADER];
  const body = req.body as { dry_run?: unknown } | null | undefined;
  if (header === undefined || body?.dry_run === true) return run();
  if (typeof header !== "string" || !/^[A-Za-z0-9-]{16,80}$/.test(header))
    throw new AppError(400, "IDEMPOTENCY_KEY_INVALID", "مفتاح منع التكرار غير صحيح");

  const actor = requestActor(req);
  const scope = `write:${actor.userId ?? "none"}:${actor.deviceId ?? "none"}`;
  const route = `${req.method} ${req.url.split("?")[0]}`;
  const requestHash = createHash("sha256")
    .update(stableJson([route, body ?? null]))
    .digest("hex");

  return db.transaction(() => {
    const existing = repo.findIdempotency(db, scope, header);
    if (existing) {
      if (existing.request_hash !== requestHash)
        throw new AppError(
          409,
          "IDEMPOTENCY_CONFLICT",
          "تم إرسال نفس مفتاح منع التكرار مع بيانات مختلفة",
        );
      return JSON.parse(existing.response_json) as T;
    }
    const result = run();
    repo.insertIdempotency(db, {
      scope,
      key: header,
      route,
      requestHash,
      responseJson: JSON.stringify(result),
    });
    return result;
  })();
}
