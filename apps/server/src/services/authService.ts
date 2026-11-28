import argon2 from "@node-rs/argon2";
import { toAsciiDigits } from "@cashier/shared";
import { randomBytes, timingSafeEqual, createHash } from "node:crypto";
import type { Db } from "../db/index.js";
import { Errors } from "../errors.js";
import { getSetting, setSetting } from "./settingsService.js";
import { audit } from "./auditService.js";

const ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"; // no 0/O/1/I

export function newRecoveryCode(): string {
  const bytes = randomBytes(16);
  const chars = Array.from(bytes, (b) => ALPHABET[b % ALPHABET.length]).join(
    "",
  );
  return chars.match(/.{4}/g)!.join("-");
}
const normalizeCode = (c: string) => c.toUpperCase().replace(/[^A-Z0-9]/g, "");

export function newLanKey(): string {
  return randomBytes(24).toString("base64url");
}
/** LAN key is a high-entropy random value, so a fast hash is fine. */
export const hashLanKey = (k: string) =>
  createHash("sha256").update(k).digest("hex");
export function lanKeyMatches(db: Db, provided: string | undefined): boolean {
  const stored = getSetting(db, "lan_key_hash");
  if (!stored || !provided) return false;
  const a = Buffer.from(hashLanKey(provided), "hex");
  const b = Buffer.from(stored, "hex");
  return a.length === b.length && timingSafeEqual(a, b);
}

export function isSetup(db: Db): boolean {
  return !!db.prepare("SELECT 1 FROM owner_auth WHERE id = 1").get();
}

/** auto_lock_minutes = 0 disables idle lock; the 16-hour absolute expiry still applies. */
export function autoLockMs(db: Db): number {
  const raw = getSetting(db, "auto_lock_minutes") ?? "10";
  const minutes = Number(raw);
  if (!Number.isFinite(minutes) || minutes < 0) return 10 * 60 * 1000;
  return minutes * 60 * 1000;
}

export async function setupOwner(db: Db, password: string, shopName?: string) {
  if (isSetup(db)) throw Errors.alreadySetup();
  const recoveryCode = newRecoveryCode();
  const lanKey = newLanKey();
  const [passwordHash, recoveryHash] = [
    await argon2.hash(password),
    await argon2.hash(normalizeCode(recoveryCode)),
  ];
  db.transaction(() => {
    db.prepare(
      "INSERT INTO owner_auth(id, password_hash, recovery_hash) VALUES (1,?,?)",
    ).run(passwordHash, recoveryHash);
    setSetting(db, "lan_key_hash", hashLanKey(lanKey));
    if (shopName) setSetting(db, "shop_name", shopName);
    audit(db, { action: "owner.setup", deviceName: "كاشير" });
  })();
  return { recoveryCode, lanKey };
}

export async function verifyOwnerPassword(
  db: Db,
  password: string,
): Promise<boolean> {
  const row = db
    .prepare("SELECT password_hash FROM owner_auth WHERE id = 1")
    .get() as { password_hash: string } | undefined;
  if (!row) throw Errors.notSetup();
  return argon2.verify(row.password_hash, password);
}

const OWNER_PIN_KEY = "owner_pin_hash";

/** PIN is an argon2id hash in the key/value settings table; no migration needed. */
export function hasOwnerPin(db: Db): boolean {
  return Boolean(getSetting(db, OWNER_PIN_KEY));
}

export async function setOwnerPin(db: Db, pin: string): Promise<void> {
  const hash = await argon2.hash(pin);
  db.transaction(() => setSetting(db, OWNER_PIN_KEY, hash))();
}

export async function verifyOwnerPin(db: Db, pin: string): Promise<boolean> {
  const hash = getSetting(db, OWNER_PIN_KEY);
  return hash ? argon2.verify(hash, pin) : false;
}

/** PIN and password are separate modes; a PIN never falls back to the password. */
export async function verifyOwnerCredential(
  db: Db,
  value: string,
  mode: "pin" | "password",
): Promise<boolean> {
  if (mode === "password") return verifyOwnerPassword(db, value);
  const pin = toAsciiDigits(value);
  return /^\d{6}$/.test(pin) && hasOwnerPin(db) && verifyOwnerPin(db, pin);
}

/** Reset via recovery code; rotates the recovery code. */
export async function resetPassword(
  db: Db,
  recoveryCode: string,
  newPassword: string,
) {
  const row = db
    .prepare("SELECT recovery_hash FROM owner_auth WHERE id = 1")
    .get() as { recovery_hash: string } | undefined;
  if (!row) throw Errors.notSetup();
  if (!(await argon2.verify(row.recovery_hash, normalizeCode(recoveryCode))))
    throw Errors.badRecovery();
  const next = newRecoveryCode();
  const [ph, rh] = [
    await argon2.hash(newPassword),
    await argon2.hash(normalizeCode(next)),
  ];
  db.transaction(() => {
    db.prepare(
      "UPDATE owner_auth SET password_hash=?, recovery_hash=?, updated_at=datetime('now') WHERE id=1",
    ).run(ph, rh);
    audit(db, { action: "owner.password_reset" });
  })();
  return { recoveryCode: next };
}
