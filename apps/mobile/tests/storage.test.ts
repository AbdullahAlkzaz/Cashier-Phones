import { beforeEach, describe, expect, it, vi } from "vitest";

const store = new Map<string, string>();
vi.mock("expo-secure-store", () => ({
  getItemAsync: vi.fn(async (key: string) => store.get(key) ?? null),
  setItemAsync: vi.fn(async (key: string, value: string) => {
    store.set(key, value);
  }),
  deleteItemAsync: vi.fn(async (key: string) => {
    store.delete(key);
  }),
}));

import { clearPairing, STORAGE_KEYS } from "../src/lib/storage";

describe("forget device", () => {
  beforeEach(() => {
    store.clear();
    store.set(STORAGE_KEYS.accessKey, "k");
    store.set(STORAGE_KEYS.deviceToken, "t");
    store.set(STORAGE_KEYS.sessionToken, "s");
    store.set(STORAGE_KEYS.deviceName, "جوال");
    store.set(
      STORAGE_KEYS.server,
      JSON.stringify({ server_id: "1", name: "n", lan_url: "http://x", remote_url: "" }),
    );
  });

  it("clears stored token and server object", async () => {
    await clearPairing();
    expect(store.has(STORAGE_KEYS.deviceToken)).toBe(false);
    expect(store.has(STORAGE_KEYS.server)).toBe(false);
    expect(store.has(STORAGE_KEYS.sessionToken)).toBe(false);
    expect(store.has(STORAGE_KEYS.accessKey)).toBe(false);
    expect(store.has(STORAGE_KEYS.deviceName)).toBe(false);
  });
});
