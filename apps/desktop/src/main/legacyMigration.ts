import type { SecretStore } from "./secretStore.js";

export const LEGACY_DEVICE_KEY = "cashier.device.token";
/** Session and owner tokens only ever lived for one app run; they are cleaned up, not migrated. */
export const LEGACY_SESSION_KEYS = ["cashier.session.token", "cashier.owner.token"] as const;

const VALID_TOKEN = /^[A-Za-z0-9_-]{16,256}$/;

export interface LegacyStorage {
  read(key: string, area: "local" | "session"): Promise<string | null>;
  remove(key: string, area: "local" | "session"): Promise<void>;
}

export type MigrationOutcome = "none" | "migrated" | "conflict" | "invalid";

/**
 * Moves the paired-device token from the Renderer's localStorage into the secret
 * store. The old copy is removed only after the new one was written and verified;
 * on any failure the old copy stays and pairing is not lost.
 */
export async function migrateLegacyRendererTokens(
  store: SecretStore,
  storage: LegacyStorage,
): Promise<MigrationOutcome> {
  let outcome: MigrationOutcome = "none";
  const legacy = await storage.read(LEGACY_DEVICE_KEY, "local");
  if (legacy !== null && legacy !== "") {
    if (!VALID_TOKEN.test(legacy)) {
      outcome = "invalid";
    } else {
      const existing = await store.get("deviceToken");
      if (existing === undefined) {
        await store.set("deviceToken", legacy); // verified inside; throws before anything is removed
        await storage.remove(LEGACY_DEVICE_KEY, "local");
        outcome = "migrated";
      } else if (existing === legacy) {
        await storage.remove(LEGACY_DEVICE_KEY, "local");
        outcome = "migrated";
      } else {
        outcome = "conflict"; // two different values: keep both, decide nothing silently
      }
    }
  }
  for (const key of LEGACY_SESSION_KEYS) await storage.remove(key, "session");
  return outcome;
}
