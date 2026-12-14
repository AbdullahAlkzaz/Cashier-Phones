import { useCallback, useEffect, useRef, useState } from "react";
import { useAuth } from "../state/AuthProvider";
import { getCache, setCache } from "../lib/memoryCache";
import { shouldShowSkeleton } from "../ui/loadingLogic";

export interface PagedResult<T> {
  items: T[];
  total: number;
}

/**
 * Server-paginated list with pull-to-refresh. `fetchPage` must be memoised: a new function
 * (new search/filter) restarts from page 1 and makes older answers irrelevant.
 */
export function usePagedList<T>(
  fetchPage: (page: number) => Promise<PagedResult<T>>,
  options?: { cacheKey?: string | null },
) {
  const { handleError } = useAuth();
  const cacheKey = options?.cacheKey ?? null;
  const cached = cacheKey ? getCache<PagedResult<T>>(cacheKey) : null;
  const [items, setItems] = useState<T[]>(() => cached?.value.items ?? []);
  const [total, setTotal] = useState(() => cached?.value.total ?? 0);
  const [loading, setLoading] = useState(() => !cached);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [version, setVersion] = useState(0);
  const [lastUpdatedAt, setLastUpdatedAt] = useState<number | null>(() => cached?.storedAt ?? null);
  const pageRef = useRef(1);
  const busy = useRef(false);
  const seq = useRef(0);
  const hasDataRef = useRef(items.length > 0);
  hasDataRef.current = items.length > 0;

  const load = useCallback(
    async (page: number) => {
      if (page > 1 && busy.current) return;
      busy.current = true;
      const mine = (seq.current += 1);
      setLoading(true);
      setError(null);
      try {
        const result = await fetchPage(page);
        if (mine !== seq.current) return;
        pageRef.current = page;
        setTotal(result.total);
        setItems(result.items);
        const now = Date.now();
        setLastUpdatedAt(now);
        if (cacheKey && page === 1) setCache(cacheKey, result, now);
      } catch (err) {
        if (mine !== seq.current) return;
        // Keep existing items on revalidation errors; first-load errors show banner/empty state.
        if (!hasDataRef.current) setItems([]);
        const view = await handleError(err);
        if (mine !== seq.current) return;
        if (view.action === "pairing" || view.action === "reenterKey" || view.action === "clearSession") {
          setError(null);
          return;
        }
        setError(view.message);
      } finally {
        if (mine === seq.current) setLoading(false);
        busy.current = false;
      }
    },
    [cacheKey, fetchPage, handleError],
  );

  useEffect(() => {
    // New query (new fetchPage): show cache immediately if present, then revalidate.
    const nextCached = cacheKey ? getCache<PagedResult<T>>(cacheKey) : null;
    if (nextCached) {
      setItems(nextCached.value.items);
      setTotal(nextCached.value.total);
      setLastUpdatedAt(nextCached.storedAt);
      setLoading(true); // revalidate quietly
    } else {
      setLoading(true);
    }
    void load(1);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fetchPage, version, cacheKey]);

  const refresh = useCallback(async () => {
    setRefreshing(true);
    await load(1);
    setRefreshing(false);
  }, [load]);

  const loadMore = useCallback(() => {
    if (loading || items.length >= total) return;
    void load(pageRef.current + 1);
  }, [items.length, load, loading, total]);

  const reload = useCallback(() => setVersion((v) => v + 1), []);

  const hasData = items.length > 0;
  const initialLoading = loading && !hasData;
  const revalidating = loading && hasData;
  const loadingMode = shouldShowSkeleton({ loading, hasData });

  return { items, total, loading, initialLoading, revalidating, loadingMode, refreshing, error, setError, refresh, loadMore, reload, lastUpdatedAt } as const;
}
