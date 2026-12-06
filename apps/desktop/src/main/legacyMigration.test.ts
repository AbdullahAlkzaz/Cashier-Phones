import { describe, expect, it } from "vitest";
import { LEGACY_DEVICE_KEY, LEGACY_SESSION_KEYS, migrateLegacyRendererTokens, type LegacyStorage } from "./legacyMigration.js";
import { memoryStore } from "./testSupport.js";

const TOKEN = "d".repeat(64);

function fakeStorage(initial: { local?: Record<string, string>; session?: Record<string, string> }) {
  const local = new Map(Object.entries(initial.local ?? {}));
  const session = new Map(Object.entries(initial.session ?? {}));
  const removed: string[] = [];
  const storage: LegacyStorage = {
    read: async (key, area) => (area === "local" ? local : session).get(key) ?? null,
    remove: async (key, area) => {
      removed.push(`${area}:${key}`);
      (area === "local" ? local : session).delete(key);
    },
  };
  return { storage, local, session, removed };
}

describe("legacy token migration", () => {
  it("moves the device token, verifies it, then removes the old copy", async () => {
    const store = memoryStore();
    const fake = fakeStorage({ local: { [LEGACY_DEVICE_KEY]: TOKEN } });
    expect(await migrateLegacyRendererTokens(store, fake.storage)).toBe("migrated");
    expect(store.values.get("deviceToken")).toBe(TOKEN);
    expect(fake.local.has(LEGACY_DEVICE_KEY)).toBe(false);
  });

  it("does not delete the old value when storing it fails, so pairing is not lost", async () => {
    const store = memoryStore({ failSet: true });
    const fake = fakeStorage({ local: { [LEGACY_DEVICE_KEY]: TOKEN } });
    await expect(migrateLegacyRendererTokens(store, fake.storage)).rejects.toThrow();
    expect(fake.local.get(LEGACY_DEVICE_KEY)).toBe(TOKEN);
    expect(fake.removed).toEqual([]);
  });

  it("does nothing (and does not block first-run setup) when there is no token", async () => {
    const store = memoryStore();
    const fake = fakeStorage({});
    expect(await migrateLegacyRendererTokens(store, fake.storage)).toBe("none");
    expect(store.setCalls).toBe(0);
  });

  it("keeps both copies when the stored and legacy values differ", async () => {
    const store = memoryStore({ initial: { deviceToken: "e".repeat(64) } });
    const fake = fakeStorage({ local: { [LEGACY_DEVICE_KEY]: TOKEN } });
    expect(await migrateLegacyRendererTokens(store, fake.storage)).toBe("conflict");
    expect(fake.local.get(LEGACY_DEVICE_KEY)).toBe(TOKEN);
    expect(store.values.get("deviceToken")).toBe("e".repeat(64));
  });

  it("ignores a malformed legacy value and clears stale session copies without migrating them", async () => {
    const store = memoryStore();
    const fake = fakeStorage({
      local: { [LEGACY_DEVICE_KEY]: "bad value!" },
      session: { [LEGACY_SESSION_KEYS[0]]: "s", [LEGACY_SESSION_KEYS[1]]: "o" },
    });
    expect(await migrateLegacyRendererTokens(store, fake.storage)).toBe("invalid");
    expect(store.setCalls).toBe(0);
    expect(fake.session.size).toBe(0);
    expect(fake.local.get(LEGACY_DEVICE_KEY)).toBe("bad value!");
  });
});
