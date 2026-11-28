import type { FastifyReply, FastifyRequest } from "fastify";
import { can } from "@cashier/shared";
import type { Db } from "../db/index.js";
import { isAuthEnforced, requestAuth } from "./requestContext.js";

/**
 * Step 3: one central response filter for cost/profit fields. It runs for every
 * JSON reply, so a route added later cannot leak cost data by forgetting to call
 * a per-route serializer. While auth_enforced = 0 it is inert: old behaviour stays
 * exactly as it was.
 */
const normalizeKey = (key: string): string =>
  key.replace(/([a-z0-9])([A-Z])/g, "$1_$2").toLowerCase();

const SENSITIVE_KEY =
  /(^|_)(cost|costs|profit|profits|margin|margins)(_|$)|\b(stock_value|stock_values|inventory_value|purchase_price|selling_cost|cost_of_goods|cost_of_sales)\b/;

const isSensitiveKey = (key: string): boolean => SENSITIVE_KEY.test(normalizeKey(key));

const isPlainObject = (value: unknown): value is Record<string, unknown> => {
  if (typeof value !== "object" || value === null) return false;
  const proto = Object.getPrototypeOf(value) as object | null;
  return proto === Object.prototype || proto === null;
};

/** Returns a new value; never mutates objects shared with services or tests. */
export function redactCostFields(value: unknown): unknown {
  const seen = new WeakMap<object, unknown>();

  function copy(current: unknown): unknown {
    if (Array.isArray(current)) {
      const cached = seen.get(current);
      if (cached) return cached;
      const result: unknown[] = [];
      seen.set(current, result);
      for (const item of current) result.push(copy(item));
      return result;
    }
    if (!isPlainObject(current)) return current;
    const cached = seen.get(current);
    if (cached) return cached;
    const result: Record<string, unknown> = {};
    seen.set(current, result);
    for (const [key, nested] of Object.entries(current)) {
      if (!isSensitiveKey(key)) result[key] = copy(nested);
    }
    return result;
  }

  return copy(value);
}

export function createCostRedactionHook(db: Db) {
  return async (
    req: FastifyRequest,
    _reply: FastifyReply,
    payload: unknown,
  ): Promise<unknown> => {
    if (!isAuthEnforced(db)) return payload;
    const ctx = requestAuth(req);
    // An owner session (or a staff session elevated with the owner password) sees
    // everything; everyone else needs view.cost explicitly, including no-session
    // PUBLIC requests, which are redacted as a defence in depth measure.
    if (
      ctx &&
      (ctx.isOwnerSession || ctx.elevated || can(ctx.permissions, "view.cost"))
    )
      return payload;
    return redactCostFields(payload);
  };
}
