import { useEffect, useMemo, useState } from "react";
import { api, type SearchResult, type SearchType } from "../lib/api";
import { useAuth } from "../state/AuthProvider";

const SEARCH_TYPES: SearchType[] = [
  "product",
  "phone",
  "customer",
  "supplier",
  "sale",
  "purchase",
  "repair",
];

export const GROUP_LABELS: Record<SearchType, string> = {
  product: "منتجات",
  phone: "هواتف",
  customer: "عملاء",
  supplier: "موردون",
  sale: "مبيعات",
  purchase: "مشتريات",
  repair: "صيانة",
};

export function groupResults(items: SearchResult[]) {
  const groups = new Map<SearchType, SearchResult[]>();
  for (const item of items) {
    const list = groups.get(item.type) ?? [];
    list.push(item);
    groups.set(item.type, list);
  }
  return SEARCH_TYPES.filter((type) => groups.has(type)).map((type) => ({
    type,
    items: groups.get(type) ?? [],
  }));
}

/** Global search logic (same behavior as the former home search screen). */
export function useGlobalSearch() {
  const { handleError } = useAuth();
  const [query, setQuery] = useState("");
  const [items, setItems] = useState<SearchResult[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const q = query.trim();
    if (!q) {
      setItems([]);
      setLoading(false);
      setError(null);
      return;
    }

    let cancelled = false;
    setLoading(true);
    setError(null);
    const timer = setTimeout(() => {
      api
        .search(q, 5)
        .then((result) => {
          if (cancelled) return;
          setItems(result.items);
          setLoading(false);
        })
        .catch(async (apiError) => {
          const view = await handleError(apiError);
          if (cancelled) return;
          if (
            view.action === "pairing" ||
            view.action === "reenterKey" ||
            view.action === "clearSession"
          ) {
            return;
          }
          setError(view.message);
          setItems([]);
          setLoading(false);
        });
    }, 250);

    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [query, handleError]);

  const groups = useMemo(() => groupResults(items), [items]);
  const hasQuery = query.trim().length > 0;

  return { query, setQuery, items, loading, error, groups, hasQuery };
}
