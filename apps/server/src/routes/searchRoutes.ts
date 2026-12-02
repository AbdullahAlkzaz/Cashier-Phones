import type { FastifyInstance } from "fastify";
import type { Db } from "../db/index.js";
import * as service from "../services/searchService.js";

const ALL_TYPES = service.allSearchTypes();

function parseTypes(value: unknown): service.SearchType[] {
  if (Array.isArray(value)) return value as service.SearchType[];
  if (typeof value !== "string" || !value.trim()) return ALL_TYPES;
  return value
    .split(",")
    .map((part) => part.trim())
    .filter(Boolean) as service.SearchType[];
}

export function registerSearchRoutes(
  app: FastifyInstance,
  deps: { db: Db },
): void {
  const { db } = deps; // access is enforced by the global route-permission hook (page.home)

  app.get("/api/v1/search", async (request) => {
    const query = request.query as { q?: string; types?: string; limit?: string; sellable?: string };
    const q = typeof query.q === "string" ? query.q : "";
    const types = parseTypes(query.types);
    const limit = Math.min(20, Math.max(1, Number(query.limit) || 5));
    const sellable = query.sellable === "1" || query.sellable === "true";
    return service.search(db, request, { q, types, limit, sellable });
  });
}
