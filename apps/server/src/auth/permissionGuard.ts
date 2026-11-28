import type { FastifyRequest } from "fastify";
import type { Db } from "../db/index.js";

/**
 * Rollout guard. While auth_enforced = 0 the server must behave exactly as today,
 * so this is deliberately a no-op; the per-route permission is stored as metadata
 * for the later enforcement step. Existing requireOwner guards stay in place.
 */
export function createRequirePermission(db: Db) {
  return async function requirePermission(_req: FastifyRequest): Promise<void> {
    const row = db
      .prepare("SELECT value FROM settings WHERE key='auth_enforced'")
      .get() as { value: string } | undefined;
    if (row?.value === "0") return;
    // auth_enforced = 1 is not enabled in Step 2B; no behavior change here.
  };
}
