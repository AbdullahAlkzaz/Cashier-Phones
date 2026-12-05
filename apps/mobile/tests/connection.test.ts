import { describe, expect, it } from "vitest";
import {
  CONNECTION_KEYS,
  loadConnectionUrls,
  normalizeBaseUrl,
  saveConnectionUrls,
  selectConnection,
  type FetchLike,
  type FetchResponseLike,
  type KeyValueStore,
} from "../src/lib/connection";

function response(ok: boolean, body: unknown = { ok }): FetchResponseLike {
  return {
    ok,
    status: ok ? 200 : 503,
    json: async () => body,
  };
}

function memoryStore(initial: Record<string, string> = {}): KeyValueStore & {
  values: Map<string, string>;
} {
  const values = new Map(Object.entries(initial));
  return {
    values,
    getItem: async (key) => values.get(key) ?? null,
    setItem: async (key, value) => {
      values.set(key, value);
    },
    removeItem: async (key) => {
      values.delete(key);
    },
  };
}

describe("connection URLs", () => {
  it("accepts HTTP only for LAN and HTTPS only for remote", () => {
    expect(normalizeBaseUrl("http://192.168.1.5:3000/", "lan")).toBe(
      "http://192.168.1.5:3000",
    );
    expect(normalizeBaseUrl("https://shop.example.com", "remote")).toBe(
      "https://shop.example.com",
    );
    expect(() => normalizeBaseUrl("https://shop.example.com", "lan")).toThrow();
    expect(() => normalizeBaseUrl("http://shop.example.com", "remote")).toThrow();
  });

  it("saves and clears the optional remote URL", async () => {
    const store = memoryStore();
    await saveConnectionUrls(store, {
      lan: "http://192.168.1.5:3000",
      remote: "https://shop.example.com",
    });
    expect(await loadConnectionUrls(store)).toEqual({
      lan: "http://192.168.1.5:3000",
      remote: "https://shop.example.com",
    });

    await saveConnectionUrls(store, { lan: "http://192.168.1.5:3000" });
    expect(store.values.has(CONNECTION_KEYS.remote)).toBe(false);
    expect(await loadConnectionUrls(store)).toEqual({
      lan: "http://192.168.1.5:3000",
    });
  });
});

describe("selectConnection", () => {
  it("uses LAN first and does not probe remote when LAN answers", async () => {
    const calls: string[] = [];
    const fetcher: FetchLike = async (url) => {
      calls.push(url);
      return response(url.startsWith("http://lan"));
    };

    await expect(
      selectConnection(fetcher, {
        lan: "http://lan",
        remote: "https://remote",
      }),
    ).resolves.toBe("lan");
    expect(calls).toEqual(["http://lan/api/v1/health"]);
  });

  it("falls back to HTTPS remote when LAN is unreachable", async () => {
    const calls: string[] = [];
    const fetcher: FetchLike = async (url) => {
      calls.push(url);
      return response(url.startsWith("https://remote"));
    };

    await expect(
      selectConnection(fetcher, {
        lan: "http://lan",
        remote: "https://remote",
      }),
    ).resolves.toBe("remote");
    expect(calls).toEqual([
      "http://lan/api/v1/health",
      "https://remote/api/v1/health",
    ]);
  });

  it("reports none when neither endpoint answers", async () => {
    const fetcher: FetchLike = async () => response(false);
    await expect(
      selectConnection(fetcher, {
        lan: "http://lan",
        remote: "https://remote",
      }),
    ).resolves.toBe("none");
  });

  it("requires both HTTP success and body.ok true", async () => {
    const fetcher: FetchLike = async () => response(true, { ok: false });
    await expect(
      selectConnection(fetcher, { lan: "http://lan" }),
    ).resolves.toBe("none");
  });
});
