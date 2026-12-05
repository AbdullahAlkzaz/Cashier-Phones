import type { Db } from "../db/index.js";
import { requestAuth } from "../auth/requestContext.js";
import type { FastifyRequest } from "fastify";
import * as repo from "../repositories/searchRepository.js";
import { normalizeSearchText } from "@cashier/shared";

export type SearchType = repo.SearchType;

export interface SearchInput {
  q: string;
  types: SearchType[];
  limit: number;
  sellable?: boolean;
}

export interface SearchResponse {
  query: string;
  normalized: string;
  groups: Record<SearchType, repo.SearchResult[]>;
  items: repo.SearchResult[];
  total: number;
}

const ALL_TYPES: SearchType[] = [
  "product",
  "phone",
  "customer",
  "supplier",
  "sale",
  "purchase",
  "repair",
];

export function allSearchTypes(): SearchType[] {
  return [...ALL_TYPES];
}

export function search(
  db: Db,
  req: FastifyRequest,
  input: SearchInput,
): SearchResponse {
  const ctx = requestAuth(req);
  const isOwner = ctx?.isOwnerSession ?? true;
  const permissions = ctx?.permissions ?? [];
  const userId = ctx?.userId ?? null;
  const canViewAllRepairs =
    isOwner || permissions.includes("view.repairs.all");

  const requested = input.types.length ? input.types : ALL_TYPES;
  const results = repo.search(db, {
    q: input.q,
    types: requested,
    limit: input.limit,
    sellable: input.sellable,
    ctx: { isOwner, permissions, userId, canViewAllRepairs },
  });

  const groups = ALL_TYPES.reduce(
    (acc, type) => {
      acc[type] = [];
      return acc;
    },
    {} as Record<SearchType, repo.SearchResult[]>,
  );
  for (const result of results) groups[result.type].push(result);

  // Keep per-group limits stable even when the repository returns extras.
  for (const type of ALL_TYPES) {
    groups[type] = groups[type].slice(0, input.limit);
  }
  const items = ALL_TYPES.flatMap((type) => groups[type]);

  return {
    query: input.q,
    normalized: normalizeSearchText(input.q),
    groups,
    items,
    total: items.length,
  };
}
