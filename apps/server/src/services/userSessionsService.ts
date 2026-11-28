import { createHash, randomBytes } from "node:crypto";
import type { Db } from "../db/index.js";
import * as repo from "../repositories/authRepository.js";
import type { SessionRow } from "../repositories/authRepository.js";
import { Errors } from "../errors.js";
import { getSetting } from "./settingsService.js";

const iso = (ms: number) => new Date(ms).toISOString();
export const sessionTokenHash = (token: string) =>
  createHash("sha256").update(token).digest("hex");

/**
 * Staff/owner sessions in user_sessions. Absolute expiry is stored in the table;
 * idle lock is in memory and does not end the row. PIN lockout is also tracked
 * separately per device (no extra column is needed).
 */
export class UserSessions {
  private deviceFails = new Map<string, { count: number; lockedUntil: number }>();
  private lockedTokens = new Set<string>();

  constructor(
    private db: Db,
    private now: () => number = Date.now,
    private absoluteMs = 16 * 60 * 60 * 1000,
    private maxFails = 5,
    private lockMs = 60 * 1000,
  ) {}

  create(
    userId: number | null,
    deviceId: number,
  ): { session_id: number; token: string; expires_in: number } {
    const token = randomBytes(32).toString("hex");
    const at = iso(this.now());
    const sessionId = repo.insertSession(this.db, {
      tokenHash: sessionTokenHash(token),
      userId,
      deviceId,
      createdAt: at,
      lastActiveAt: at,
      expiresAt: iso(this.now() + this.absoluteMs),
    });
    return { session_id: sessionId, token, expires_in: this.absoluteMs / 1000 };
  }

  private autoLockMs(): number {
    const raw = getSetting(this.db, "auto_lock_minutes") ?? "10";
    const minutes = Number(raw);
    if (!Number.isFinite(minutes) || minutes < 0) return 10 * 60 * 1000;
    return minutes * 60 * 1000;
  }

  resolve(
    token: string | undefined,
    deviceId: number,
    opts: { allowLocked?: boolean } = {},
  ): SessionRow {
    if (!token) throw Errors.sessionInvalid();
    const hash = sessionTokenHash(token);
    const row = repo.findSessionByTokenHash(this.db, hash);
    if (!row) throw Errors.sessionInvalid();
    if (row.device_id !== deviceId) throw Errors.sessionInvalid();
    if (Date.parse(row.expires_at) <= this.now()) throw Errors.sessionExpired();
    if (!opts.allowLocked && this.lockedTokens.has(hash)) throw Errors.sessionLocked();
    const idle = this.autoLockMs();
    if (
      !opts.allowLocked &&
      idle > 0 &&
      this.now() - Date.parse(row.last_active_at) > idle
    )
      throw Errors.sessionLocked();
    repo.touchSession(this.db, row.id, iso(this.now()));
    return row;
  }

  isLocked(token: string): boolean {
    return this.lockedTokens.has(sessionTokenHash(token));
  }

  /** Temporarily locks a session; the row stays open in user_sessions. */
  lock(token: string): void {
    this.lockedTokens.add(sessionTokenHash(token));
  }

  unlock(token: string): void {
    this.lockedTokens.delete(sessionTokenHash(token));
  }

  end(token: string): void {
    const hash = sessionTokenHash(token);
    const row = repo.findSessionByTokenHash(this.db, hash);
    if (!row) throw Errors.sessionInvalid();
    repo.endSession(this.db, row.id, iso(this.now()));
    this.lockedTokens.delete(hash);
  }

  private deviceKey(userId: number, deviceId: number): string {
    return `${userId}:${deviceId}`;
  }

  lockedForDevice(userId: number, deviceId: number): number {
    const f = this.deviceFails.get(this.deviceKey(userId, deviceId));
    if (!f || f.lockedUntil <= this.now()) return 0;
    return Math.ceil((f.lockedUntil - this.now()) / 1000);
  }

  recordDeviceFailure(
    userId: number,
    deviceId: number,
  ): { remaining: number; locked: boolean } {
    const key = this.deviceKey(userId, deviceId);
    const f = this.deviceFails.get(key) ?? { count: 0, lockedUntil: 0 };
    f.count += 1;
    if (f.count >= this.maxFails) {
      f.lockedUntil = this.now() + this.lockMs;
      f.count = 0;
      this.deviceFails.set(key, f);
      return { remaining: 0, locked: true };
    }
    this.deviceFails.set(key, f);
    return { remaining: this.maxFails - f.count, locked: false };
  }

  recordDeviceSuccess(userId: number, deviceId: number): void {
    this.deviceFails.delete(this.deviceKey(userId, deviceId));
  }
}
