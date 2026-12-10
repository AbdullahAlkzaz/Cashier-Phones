import { afterEach, describe, expect, it } from "vitest";
import {
  CONNECTION_KEYS,
  loadConnectionUrls,
  refreshConnection,
  setLanDiscoverer,
  type FetchLike,
  type FetchResponseLike,
  type KeyValueStore,
} from "../src/lib/connection";
import { hmacSha256Hex, sha256Hex } from "../src/lib/sha256";

const DEVICE_TOKEN_KEY = "cashier.secret.deviceToken";

function res(ok: boolean): FetchResponseLike {
  return { ok, status: ok ? 200 : 503, json: async () => ({ ok }) };
}

function memoryStore(initial: Record<string, string>): KeyValueStore {
  const values = new Map(Object.entries(initial));
  return {
    getItem: async (k) => values.get(k) ?? null,
    setItem: async (k, v) => void values.set(k, v),
    removeItem: async (k) => void values.delete(k),
  };
}

function pairedStore(extra: Record<string, string> = {}) {
  return memoryStore({
    [CONNECTION_KEYS.lan]: "http://192.168.1.20:4800",
    [DEVICE_TOKEN_KEY]: "tok",
    ...extra,
  });
}

/** Paired candidates are verified, so a reachable fake must answer /health and /server-proof. */
function serverAt(prefix: string): FetchLike {
  return async (url, init) => {
    if (!url.startsWith(prefix)) return res(false);
    if (url.endsWith("/server-proof")) {
      const { nonce } = JSON.parse(String(init?.body)) as { nonce: string };
      return {
        ok: true,
        status: 200,
        json: async () => ({ proof: hmacSha256Hex(sha256Hex("tok"), `server:${nonce}`) }),
      };
    }
    return res(true);
  };
}

afterEach(() => setLanDiscoverer(undefined));

describe("refreshConnection with LAN discovery", () => {
  it("keeps the saved LAN address when it still answers and never scans", async () => {
    let scans = 0;
    setLanDiscoverer(async () => (scans++, undefined));
    const fetcher = serverAt("http://192.168.1.20");
    const { mode } = await refreshConnection(pairedStore(), fetcher);
    expect(mode).toBe("lan");
    expect(scans).toBe(0);
  });

  it("switches to the discovered address and saves it for next time", async () => {
    setLanDiscoverer(async () => "http://192.168.0.77:4800");
    const store = pairedStore();
    const { mode, urls } = await refreshConnection(store, async () => res(false));
    expect(mode).toBe("lan");
    expect(urls.lan).toBe("http://192.168.0.77:4800");
    expect((await loadConnectionUrls(store)).lan).toBe("http://192.168.0.77:4800");
  });

  it("falls back to remote in the same pass when nothing is found", async () => {
    setLanDiscoverer(async () => undefined);
    const store = pairedStore({ [CONNECTION_KEYS.remote]: "https://shop.example.com" });
    const fetcher = serverAt("https://shop");
    const { mode } = await refreshConnection(store, fetcher);
    expect(mode).toBe("remote");
  });

  it("passes force through and survives a failing discoverer", async () => {
    let seen: boolean | undefined;
    setLanDiscoverer(async (r) => {
      seen = r.force;
      throw new Error("boom");
    });
    const { mode } = await refreshConnection(pairedStore(), async () => res(false), 1000, {
      force: true,
    });
    expect(seen).toBe(true);
    expect(mode).toBe("none");
  });

  it("behaves exactly as before when no discoverer is registered", async () => {
    const { mode } = await refreshConnection(pairedStore(), async () => res(false));
    expect(mode).toBe("none");
  });
});
