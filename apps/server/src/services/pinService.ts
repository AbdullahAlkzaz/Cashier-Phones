import argon2 from "@node-rs/argon2";
import { toAsciiDigits } from "@cashier/shared";
import type { Db } from "../db/index.js";
import * as repo from "../repositories/authRepository.js";
import { getSetting } from "./settingsService.js";

const OWNER_PIN_KEY = "owner_pin_hash";

/**
 * PINs are hashed, so uniqueness is checked by verifying the candidate against
 * every active staff PIN and the owner PIN. Inactive users may reuse a PIN.
 */
export async function pinInUse(
  db: Db,
  pin: string,
  options: { exceptUserId?: number; skipOwner?: boolean } = {},
): Promise<boolean> {
  const candidate = toAsciiDigits(pin);
  if (!options.skipOwner) {
    const ownerHash = getSetting(db, OWNER_PIN_KEY);
    if (ownerHash && (await argon2.verify(ownerHash, candidate))) return true;
  }
  for (const user of repo.listActiveUsers(db)) {
    if (user.id === options.exceptUserId || user.role === "owner") continue;
    if (await argon2.verify(user.pin_hash, candidate)) return true;
  }
  return false;
}
