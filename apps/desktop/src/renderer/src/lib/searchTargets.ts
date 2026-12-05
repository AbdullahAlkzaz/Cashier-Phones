/** Where a global-search result opens. Pure, so it is unit-tested. */
export const OPEN_SEARCH_EVENT = "cashier:open-search";

export type OpenTarget = { type: string; id: number };

const TYPE_PAGE: Record<string, string> = {
  product: "inventory",
  phone: "inventory",
  customer: "customers",
  supplier: "suppliers",
  sale: "sales",
  purchase: "purchases",
  repair: "repairs",
};

export function resolveSearchTarget(hit: {
  type: string;
  id: number;
  route: string;
}): { page: string; focus: OpenTarget | null } {
  const page = TYPE_PAGE[hit.type];
  if (!page) return { page: hit.route, focus: null };
  return { page, focus: { type: hit.type, id: hit.id } };
}
