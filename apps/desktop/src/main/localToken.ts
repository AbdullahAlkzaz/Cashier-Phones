import { randomBytes } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import type { SecretStore } from "./secretStore.js";

const LEGACY_FILE = "cashier-local-token";
const TOKEN_RE = /^[a-f0-9]{64}$/;

function readLegacy(file: string): string | undefined {
  let raw: string;
  try {
    raw = fs.readFileSync(file, "utf8").trim();
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return undefined;
    throw error;
  }
  if (!TOKEN_RE.test(raw))
    throw new Error("ملف التوكن المحلي غير صالح. احذفه وأعد تشغيل Cashier");
  return raw;
}

/**
 * The local Electron token identifies the embedded Cashier PC device. It must survive app
 * restarts; otherwise every boot creates another cashier_pc row in the devices table.
 * It is kept only in the encrypted secret store. An old plaintext file is migrated:
 * the plaintext copy is removed only after the encrypted copy was written and verified.
 */
export async function loadOrCreateLocalSetupToken(
  userDataDir: string,
  store: SecretStore,
): Promise<string> {
  const stored = await store.get("localSetupToken");
  if (stored !== undefined) {
    if (!TOKEN_RE.test(stored)) throw new Error("التوكن المحلي المخزن غير صالح");
    return stored;
  }

  const legacyFile = path.join(userDataDir, LEGACY_FILE);
  const legacy = readLegacy(legacyFile);
  if (legacy !== undefined) {
    await store.set("localSetupToken", legacy); // throws, keeping the old file, if it cannot be verified
    try {
      fs.rmSync(legacyFile, { force: true });
    } catch {
      console.warn("Cashier: could not remove the legacy local token file");
    }
    return legacy;
  }

  const token = randomBytes(32).toString("hex");
  await store.set("localSetupToken", token);
  return token;
}
