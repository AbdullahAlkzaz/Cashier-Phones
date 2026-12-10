import { beforeEach, describe, expect, it, vi } from "vitest";

const STORAGE_KEY = "cashier.server.address";
const SERVER_INFO_KEY = "cashier.server.info";

function installLocalStorage() {
  const store = new Map<string, string>();
  const storage = {
    getItem: (key: string) => (store.has(key) ? store.get(key)! : null),
    setItem: (key: string, value: string) => {
      store.set(key, String(value));
    },
    removeItem: (key: string) => {
      store.delete(key);
    },
    clear: () => {
      store.clear();
    },
  };
  Object.defineProperty(globalThis, "localStorage", {
    value: storage,
    configurable: true,
    writable: true,
  });
  return storage;
}

function setWindowApiBase(value: string | undefined) {
  (globalThis as unknown as { window: { cashier?: { apiBase?: string } } }).window =
    { cashier: value === undefined ? undefined : { apiBase: value } };
}

async function loadConnection() {
  vi.resetModules();
  return import("./connection");
}

describe("resolveApiBase", () => {
  beforeEach(() => {
    installLocalStorage();
    setWindowApiBase(undefined);
  });

  it("uses Main embedded address when host has a stale stored address", async () => {
    const { resolveApiBase } = await loadConnection();
    const result = resolveApiBase({
      embeddedBase: "http://192.168.1.229:4800",
      storedAddress: "http://192.168.1.5:4800",
      hasServerInfo: false,
    });

    expect(result).toEqual({
      address: "http://192.168.1.229:4800",
      mode: "embedded-host",
      staleStoredAddress: "http://192.168.1.5:4800",
    });
  });

  it("uses Main embedded address when host has no stored address", async () => {
    const { resolveApiBase } = await loadConnection();
    const result = resolveApiBase({
      embeddedBase: "http://192.168.1.229:4800",
      storedAddress: null,
      hasServerInfo: false,
    });

    expect(result).toEqual({
      address: "http://192.168.1.229:4800",
      mode: "embedded-host",
    });
  });

  it("keeps stored address for a paired remote client", async () => {
    const { resolveApiBase } = await loadConnection();
    const result = resolveApiBase({
      embeddedBase: "http://127.0.0.1:4800",
      storedAddress: "http://192.168.1.10:4800",
      hasServerInfo: true,
    });

    expect(result).toEqual({
      address: "http://192.168.1.10:4800",
      mode: "paired-remote",
    });
  });

  it("falls back safely when stored address is corrupted", async () => {
    const { resolveApiBase } = await loadConnection();
    expect(
      resolveApiBase({
        embeddedBase: "http://192.168.1.229:4800",
        storedAddress: "not a url",
        hasServerInfo: false,
      }),
    ).toEqual({
      address: "http://192.168.1.229:4800",
      mode: "embedded-host",
      staleStoredAddress: "not a url",
    });

    expect(
      resolveApiBase({
        embeddedBase: undefined,
        storedAddress: "not a url",
        hasServerInfo: true,
        fallback: "http://127.0.0.1:4800",
      }),
    ).toEqual({
      address: "http://127.0.0.1:4800",
      mode: "paired-remote",
    });
  });
});

describe("initial connection resolution", () => {
  beforeEach(() => {
    installLocalStorage();
    setWindowApiBase(undefined);
  });


  it("repairs stale stored address for embedded host on boot", async () => {
    localStorage.setItem(STORAGE_KEY, "http://192.168.1.5:4800");
    setWindowApiBase("http://192.168.1.229:4800");

    const mod = await loadConnection();

    expect(mod.getApiBase()).toBe("http://192.168.1.229:4800");
    expect(localStorage.getItem(STORAGE_KEY)).toBe("http://192.168.1.229:4800");
    expect(localStorage.getItem(SERVER_INFO_KEY)).toBeNull();
    expect(mod.connectionMode).toBe("embedded-host");
  });

  it("keeps paired remote address on boot", async () => {
    localStorage.setItem(STORAGE_KEY, "http://192.168.1.10:4800");
    localStorage.setItem(
      SERVER_INFO_KEY,
      JSON.stringify({
        server_id: "srv-1",
        name: "Cashier",
        lan_url: "http://192.168.1.10:4800",
        remote_url: "",
      }),
    );
    setWindowApiBase("http://127.0.0.1:4800");

    const mod = await loadConnection();

    expect(mod.getApiBase()).toBe("http://192.168.1.10:4800");
    expect(localStorage.getItem(STORAGE_KEY)).toBe("http://192.168.1.10:4800");
    expect(mod.connectionMode).toBe("paired-remote");
  });

  it("uses embedded address when no stored address exists", async () => {
    setWindowApiBase("http://192.168.1.229:4800");

    const mod = await loadConnection();

    expect(mod.getApiBase()).toBe("http://192.168.1.229:4800");
    expect(localStorage.getItem(STORAGE_KEY)).toBeNull();
  });

  it("ignores corrupted stored address and keeps app usable", async () => {
    localStorage.setItem(STORAGE_KEY, ":::bad:::");
    setWindowApiBase("http://192.168.1.229:4800");

    const mod = await loadConnection();

    expect(mod.getApiBase()).toBe("http://192.168.1.229:4800");
    // Corrupted stale value is replaced with the current embedded address so the
    // next boot reads a valid value. Only this key is touched.
    expect(localStorage.getItem(STORAGE_KEY)).toBe("http://192.168.1.229:4800");
  });
});
