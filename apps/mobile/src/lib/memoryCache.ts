/** Read-only in-memory cache (no persistence). Never store tokens/passwords. */
export type CacheEntry<T> = { value: T; storedAt: number; key: string };

type CacheStore = { map: Map<string, CacheEntry<unknown>>; max: number; ttlMs: number; scope: string };

const store: CacheStore = { map: new Map(), max: 40, ttlMs: 2 * 60 * 1000, scope: "anon" };

export function setCacheScope(scope: string): void {
  const next = scope || "anon";
  if (store.scope !== next) {
    store.map.clear();
    store.scope = next;
  }
}

export function getCacheScope(): string {
  return store.scope;
}

export function cacheKey(parts: Array<string | number | null | undefined>): string {
  return parts.map((p) => (p === null || p === undefined ? "" : String(p))).join("|");
}

function scoped(key: string): string {
  return `${store.scope}|${key}`;
}

export function getCache<T>(key: string, now = Date.now()): CacheEntry<T> | null {
  const k = scoped(key);
  const entry = store.map.get(k) as CacheEntry<T> | undefined;
  if (!entry) return null;
  if (now - entry.storedAt > store.ttlMs) {
    store.map.delete(k);
    return null;
  }
  return entry;
}

export function setCache<T>(key: string, value: T, now = Date.now()): void {
  const k = scoped(key);
  if (store.map.has(k)) store.map.delete(k);
  store.map.set(k, { value, storedAt: now, key: k });
  while (store.map.size > store.max) {
    const oldest = store.map.keys().next().value as string | undefined;
    if (!oldest) break;
    store.map.delete(oldest);
  }
}

export function invalidateCache(prefix: string): void {
  const p = scoped(prefix);
  for (const key of Array.from(store.map.keys())) {
    if (key.startsWith(p)) store.map.delete(key);
  }
}

export function clearCache(): void {
  store.map.clear();
}

export function cacheAgeLabel(storedAt: number, now = Date.now()): string {
  const mins = Math.max(0, Math.floor((now - storedAt) / 60000));
  if (mins <= 0) return "آخر تحديث: الآن";
  if (mins === 1) return "آخر تحديث: منذ دقيقة";
  if (mins === 2) return "آخر تحديث: منذ دقيقتين";
  if (mins >= 3 && mins <= 10) return `آخر تحديث: منذ ${mins} دقائق`;
  return `آخر تحديث: منذ ${mins} دقيقة`;
}

export function _cacheStoreForTests() {
  return store;
}
