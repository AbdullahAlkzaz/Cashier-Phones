import type { Db } from "../db/index.js";

export type StaffRole = "cashier" | "technician";
export type UserRole = StaffRole | "owner";
export type DeviceKind = "cashier_pc" | "repair_pc" | "mobile";

export interface UserRow {
  id: number;
  name: string;
  role: UserRole;
  pin_hash: string;
  is_active: number;
  failed_attempts: number;
  locked_until: string | null;
  created_at: string;
}
export interface PublicUser {
  id: number;
  name: string;
  role: StaffRole;
}
export interface ManagedUser extends PublicUser {
  is_active: boolean;
}
export interface DeviceRow {
  id: number;
  name: string;
  kind: DeviceKind;
  token_hash: string;
  paired_at: string;
  last_seen_at: string | null;
  revoked_at: string | null;
}
export interface PairingCodeRow {
  id: number;
  code_hash: string;
  kind: DeviceKind;
  expires_at: string;
  used_at: string | null;
}
export interface SessionRow {
  id: number;
  token_hash: string;
  user_id: number | null;
  device_id: number;
  created_at: string;
  last_active_at: string;
  expires_at: string;
  ended_at: string | null;
}

export function findUserById(db: Db, id: number): UserRow | undefined {
  return db.prepare("SELECT * FROM users WHERE id = ?").get(id) as UserRow | undefined;
}
export function findUserByName(db: Db, name: string): UserRow | undefined {
  return db.prepare("SELECT * FROM users WHERE name = ?").get(name) as UserRow | undefined;
}

/** Owner identity id, written by migration 0028. Never a PIN login account. */
export function ownerUserId(db: Db): number | null {
  const row = db
    .prepare("SELECT value FROM settings WHERE key = 'owner_user_id'")
    .get() as { value: string } | undefined;
  if (!row) return null;
  const id = Number(row.value);
  return Number.isSafeInteger(id) && id > 0 ? id : null;
}

export function findOwnerUser(db: Db): UserRow | undefined {
  const id = ownerUserId(db);
  return id === null ? undefined : findUserById(db, id);
}
export function hasActiveCashierWithPin(db: Db): boolean {
  return Boolean(
    db
      .prepare(
        "SELECT 1 FROM users WHERE is_active = 1 AND role = 'cashier' AND pin_hash <> '' LIMIT 1",
      )
      .get(),
  );
}

export function hasOwnerPassword(db: Db): boolean {
  return Boolean(
    db
      .prepare("SELECT 1 FROM owner_auth WHERE id = 1 AND password_hash <> ''")
      .get(),
  );
}

/** The embedded Cashier PC is registered on first local use; no pairing code. */
export function hasLocalCashierDevice(db: Db): boolean {
  return Boolean(
    db
      .prepare(
        "SELECT 1 FROM devices WHERE kind = 'cashier_pc' AND revoked_at IS NULL LIMIT 1",
      )
      .get(),
  );
}

export function usersWithoutPermissions(db: Db): Array<{ id: number; name: string }> {
  return db
    .prepare(
      `SELECT u.id, u.name FROM users u
       WHERE u.role IN ('cashier','technician')
         AND NOT EXISTS (SELECT 1 FROM user_permissions p WHERE p.user_id = u.id)
       ORDER BY u.id`,
    )
    .all() as Array<{ id: number; name: string }>;
}

export function listPublicUsers(db: Db): PublicUser[] {
  return db
    .prepare("SELECT id, name, role FROM users WHERE is_active = 1 AND role IN ('cashier','technician') ORDER BY name, id")
    .all() as PublicUser[];
}

/** Active users with their PIN hashes, for one-field login and PIN uniqueness checks. */
export function listActiveUsers(db: Db): UserRow[] {
  return db
    .prepare("SELECT * FROM users WHERE is_active = 1 AND role IN ('cashier','technician') ORDER BY id")
    .all() as UserRow[];
}

/** Owner management list: includes disabled users so they can be re-enabled. */
export function listAllUsers(db: Db): ManagedUser[] {
  return (
    db
      .prepare("SELECT id, name, role, is_active FROM users WHERE role IN ('cashier','technician') ORDER BY name, id")
      .all() as Array<Omit<ManagedUser, "is_active"> & { is_active: number }>
  ).map((row) => ({ ...row, is_active: row.is_active === 1 }));
}
export function insertUser(
  db: Db,
  input: { name: string; role: StaffRole; pinHash: string; createdAt: string },
): number {
  const info = db
    .prepare(
      "INSERT INTO users(name, role, pin_hash, created_at) VALUES (?,?,?,?)",
    )
    .run(input.name, input.role, input.pinHash, input.createdAt);
  return Number(info.lastInsertRowid);
}
export function updateUser(
  db: Db,
  id: number,
  input: { name?: string; role?: StaffRole; isActive?: boolean },
): void {
  if (input.name !== undefined)
    db.prepare("UPDATE users SET name = ? WHERE id = ?").run(input.name, id);
  if (input.role !== undefined)
    db.prepare("UPDATE users SET role = ? WHERE id = ?").run(input.role, id);
  if (input.isActive !== undefined)
    db.prepare("UPDATE users SET is_active = ? WHERE id = ?").run(
      input.isActive ? 1 : 0,
      id,
    );
}
export function setUserPin(db: Db, id: number, pinHash: string): void {
  db.prepare("UPDATE users SET pin_hash = ? WHERE id = ?").run(pinHash, id);
}
export function setUserLock(
  db: Db,
  id: number,
  failedAttempts: number,
  lockedUntil: string | null,
): void {
  db.prepare(
    "UPDATE users SET failed_attempts = ?, locked_until = ? WHERE id = ?",
  ).run(failedAttempts, lockedUntil, id);
}

export function listDevices(db: Db): DeviceRow[] {
  return db
    .prepare("SELECT * FROM devices ORDER BY paired_at, id")
    .all() as DeviceRow[];
}
export function findDeviceById(db: Db, id: number): DeviceRow | undefined {
  return db.prepare("SELECT * FROM devices WHERE id = ?").get(id) as DeviceRow | undefined;
}
export function findDeviceByTokenHash(db: Db, hash: string): DeviceRow | undefined {
  return db.prepare("SELECT * FROM devices WHERE token_hash = ?").get(hash) as DeviceRow | undefined;
}
/** The embedded Cashier PC has one device row; the main-process token may rotate, the device must not. */
export function findLocalCashierDevice(db: Db, name: string): DeviceRow | undefined {
  return db
    .prepare(
      "SELECT * FROM devices WHERE kind = 'cashier_pc' AND name = ? AND revoked_at IS NULL ORDER BY paired_at, id LIMIT 1",
    )
    .get(name) as DeviceRow | undefined;
}
export function bindDeviceTokenHash(db: Db, id: number, hash: string): void {
  db.prepare("UPDATE devices SET token_hash = ? WHERE id = ?").run(hash, id);
}
export function insertDevice(
  db: Db,
  input: { name: string; kind: DeviceKind; tokenHash: string; pairedAt: string },
): number {
  const info = db
    .prepare(
      "INSERT INTO devices(name, kind, token_hash, paired_at) VALUES (?,?,?,?)",
    )
    .run(input.name, input.kind, input.tokenHash, input.pairedAt);
  return Number(info.lastInsertRowid);
}
export function touchDevice(db: Db, id: number, at: string): void {
  db.prepare("UPDATE devices SET last_seen_at = ? WHERE id = ?").run(at, id);
}
export function revokeDevice(db: Db, id: number, at: string): void {
  db.prepare("UPDATE devices SET revoked_at = ? WHERE id = ?").run(at, id);
}
export function endSessionsForDevice(db: Db, id: number, at: string): void {
  db.prepare(
    "UPDATE user_sessions SET ended_at = ? WHERE device_id = ? AND ended_at IS NULL",
  ).run(at, id);
}

export function findPairingCodeByHash(
  db: Db,
  hash: string,
): PairingCodeRow | undefined {
  return db
    .prepare(
      "SELECT * FROM pairing_codes WHERE code_hash = ? AND used_at IS NULL ORDER BY id LIMIT 1",
    )
    .get(hash) as PairingCodeRow | undefined;
}
export function insertPairingCode(
  db: Db,
  input: { codeHash: string; kind: DeviceKind; expiresAt: string },
): number {
  const info = db
    .prepare(
      "INSERT INTO pairing_codes(code_hash, kind, expires_at) VALUES (?,?,?)",
    )
    .run(input.codeHash, input.kind, input.expiresAt);
  return Number(info.lastInsertRowid);
}
export function consumePairingCode(db: Db, id: number, at: string): boolean {
  const info = db
    .prepare("UPDATE pairing_codes SET used_at = ? WHERE id = ? AND used_at IS NULL")
    .run(at, id);
  return info.changes === 1;
}

/** Global pairing-failure budget: burn every still-unexpired code at once. */
export function invalidateActivePairingCodes(db: Db, at: string): number {
  return db
    .prepare(
      "UPDATE pairing_codes SET used_at = ? WHERE used_at IS NULL AND expires_at > ?",
    )
    .run(at, at).changes;
}

export function insertSession(
  db: Db,
  input: {
    tokenHash: string;
    userId: number | null;
    deviceId: number;
    createdAt: string;
    lastActiveAt: string;
    expiresAt: string;
  },
): number {
  const info = db
    .prepare(
      `INSERT INTO user_sessions(token_hash, user_id, device_id, created_at, last_active_at, expires_at)
       VALUES (?,?,?,?,?,?)`,
    )
    .run(
      input.tokenHash,
      input.userId,
      input.deviceId,
      input.createdAt,
      input.lastActiveAt,
      input.expiresAt,
    );
  return Number(info.lastInsertRowid);
}
export function findSessionByTokenHash(
  db: Db,
  hash: string,
): SessionRow | undefined {
  return db
    .prepare("SELECT * FROM user_sessions WHERE token_hash = ? AND ended_at IS NULL")
    .get(hash) as SessionRow | undefined;
}
export function touchSession(db: Db, id: number, at: string): void {
  db.prepare("UPDATE user_sessions SET last_active_at = ? WHERE id = ?").run(at, id);
}
export function endSession(db: Db, id: number, at: string): void {
  db.prepare(
    "UPDATE user_sessions SET ended_at = ? WHERE id = ? AND ended_at IS NULL",
  ).run(at, id);
}

export function listUserPermissions(db: Db, userId: number): string[] {
  return (
    db
      .prepare("SELECT permission FROM user_permissions WHERE user_id = ? ORDER BY permission")
      .all(userId) as { permission: string }[]
  ).map((row) => row.permission);
}

/** Caller must wrap this with the audit write in one transaction. */
export function replaceUserPermissions(
  db: Db,
  userId: number,
  permissions: readonly string[],
): void {
  db.prepare("DELETE FROM user_permissions WHERE user_id = ?").run(userId);
  const insert = db.prepare(
    "INSERT INTO user_permissions(user_id, permission) VALUES (?,?)",
  );
  for (const permission of permissions) insert.run(userId, permission);
}
