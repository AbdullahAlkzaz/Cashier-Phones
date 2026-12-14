import { beforeEach, describe, expect, it } from "vitest";
import {
  _cacheStoreForTests,
  cacheAgeLabel,
  cacheKey,
  clearCache,
  getCache,
  getCacheScope,
  invalidateCache,
  setCache,
  setCacheScope,
} from "../src/lib/memoryCache";

describe("memory cache", () => {
  beforeEach(() => {
    clearCache();
    setCacheScope("anon");
    const store = _cacheStoreForTests();
    store.max = 3;
    store.ttlMs = 1000;
  });

  it("builds stable logical keys and scopes stored values by user/session", () => {
    setCacheScope("user:7");
    const key = cacheKey(["products", "abc", 1, null, undefined]);
    expect(key).toBe("products|abc|1||");
    setCache(key, { items: [1] }, 100);
    expect(getCache<{ items: number[] }>(key, 200)?.value.items).toEqual([1]);
    // same logical key in another user scope is isolated
    setCacheScope("user:8");
    expect(getCache(key, 200)).toBeNull();
  });

  it("clears cache when scope/user changes (logout/lock/user switch)", () => {
    setCacheScope("user:1");
    const key = cacheKey(["suppliers", "active", ""]);
    setCache(key, [{ id: 1 }], 0);
    expect(getCache(key, 1)).not.toBeNull();
    setCacheScope("user:2");
    expect(getCacheScope()).toBe("user:2");
    expect(getCache(key, 1)).toBeNull();
  });

  it("expires by TTL and invalidates by prefix", () => {
    const products = cacheKey(["products", "a"]);
    const suppliers = cacheKey(["suppliers", "a"]);
    setCache(products, { a: 1 }, 0);
    setCache(suppliers, { b: 1 }, 0);
    expect(getCache(products, 999)).not.toBeNull();
    expect(getCache(products, 1001)).toBeNull(); // expired
    invalidateCache("suppliers");
    expect(getCache(suppliers, 10)).toBeNull();
  });

  it("enforces max size (drops oldest)", () => {
    setCache("k1", 1, 1);
    setCache("k2", 2, 2);
    setCache("k3", 3, 3);
    setCache("k4", 4, 4); // evicts k1
    expect(getCache("k1", 5)).toBeNull();
    expect(getCache("k2", 5)?.value).toBe(2);
    expect(getCache("k4", 5)?.value).toBe(4);
  });

  it("formats last-updated label", () => {
    expect(cacheAgeLabel(1000, 1000)).toBe("آخر تحديث: الآن");
    expect(cacheAgeLabel(0, 60000)).toBe("آخر تحديث: منذ دقيقة");
    expect(cacheAgeLabel(0, 120000)).toBe("آخر تحديث: منذ دقيقتين");
    expect(cacheAgeLabel(0, 5 * 60000)).toBe("آخر تحديث: منذ 5 دقائق");
  });
});
