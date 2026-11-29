import argon2 from "@node-rs/argon2";
import { DEFAULT_TEMPLATES, pinSchema } from "@cashier/shared";
import type { Db } from "../db/index.js";
import * as repo from "../repositories/authRepository.js";
import type { PublicUser, StaffRole, UserRow } from "../repositories/authRepository.js";
import { AppError, Errors } from "../errors.js";
import { audit } from "./auditService.js";
import { pinInUse } from "./pinService.js";
import { assertManagedUser } from "./staffGuard.js";
import type { AuthMeta } from "./authMeta.js";

const iso = (ms: number) => new Date(ms).toISOString();

/** Staff users. PINs are hashed with the same argon2id defaults as the owner password. */
export class UsersService {
  constructor(
    private db: Db,
    private now: () => number = Date.now,
    private maxFails = 5,
    private lockMs = 60 * 1000,
  ) {}

  private publicUser(row: UserRow): PublicUser {
    const staff = assertManagedUser(row);
    return { id: staff.id, name: staff.name, role: staff.role };
  }

  private parsePin(pin: string): string {
    const parsed = pinSchema.safeParse(pin);
    if (!parsed.success)
      throw new AppError(
        400,
        "VALIDATION",
        "PIN يجب أن يكون من 4 إلى 6 أرقام",
        undefined,
        "pin",
      );
    return parsed.data;
  }

  list(): PublicUser[] {
    return repo.listPublicUsers(this.db);
  }

  /** Internal helper for PIN verification/lockout; never returned by a route. */
  findById(id: number): UserRow {
    const row = repo.findUserById(this.db, id);
    if (!row) throw Errors.userNotFound();
    return row;
  }

  async create(input: { name: string; role: StaffRole; pin: string }, meta: AuthMeta): Promise<PublicUser> {
    const name = input.name.trim();
    if (repo.findUserByName(this.db, name)) throw Errors.duplicateUser();
    const pin = this.parsePin(input.pin);
    if (await pinInUse(this.db, pin)) throw Errors.pinInUse();
    const pinHash = await argon2.hash(pin);
    const id = this.db.transaction(() => {
      const userId = repo.insertUser(this.db, {
        name,
        role: input.role,
        pinHash,
        createdAt: iso(this.now()),
      });
      repo.replaceUserPermissions(this.db, userId, DEFAULT_TEMPLATES[input.role]);
      audit(this.db, {
        action: "user.created",
        entity: "user",
        entityId: userId,
        ...meta,
      });
      return userId;
    })();
    const row = repo.findUserById(this.db, id)!;
    return this.publicUser(row);
  }

  async update(
    id: number,
    input: { name?: string; role?: StaffRole; isActive?: boolean },
    meta: AuthMeta,
  ): Promise<PublicUser> {
    const row = assertManagedUser(repo.findUserById(this.db, id));
    const name = input.name?.trim();
    if (name && name !== row.name && repo.findUserByName(this.db, name))
      throw Errors.duplicateUser();
    repo.updateUser(this.db, id, { ...input, name });
    const before = this.publicUser(row);
    const after = this.publicUser(repo.findUserById(this.db, id)!);
    audit(this.db, {
      action: "user.updated",
      entity: "user",
      entityId: id,
      before,
      after: { ...after, is_active: input.isActive ?? Boolean(row.is_active) },
      ...meta,
    });
    return after;
  }

  async resetPin(id: number, pin: string, meta: AuthMeta): Promise<PublicUser> {
    const row = assertManagedUser(repo.findUserById(this.db, id));
    const value = this.parsePin(pin);
    if (await pinInUse(this.db, value, { exceptUserId: id })) throw Errors.pinInUse();
    const pinHash = await argon2.hash(value);
    repo.setUserPin(this.db, id, pinHash);
    repo.setUserLock(this.db, id, 0, null);
    audit(this.db, {
      action: "user.pin_reset",
      entity: "user",
      entityId: id,
      ...meta,
    });
    return this.publicUser(repo.findUserById(this.db, id)!);
  }

  async verifyPin(user: UserRow, pin: string): Promise<boolean> {
    // The owner identity has a PIN-shaped column but is never a PIN account.
    if (user.role === "owner") return false;
    return argon2.verify(user.pin_hash, pin);
  }

  async verifyPinForUser(userId: number, pin: string): Promise<boolean> {
    const user = assertManagedUser(repo.findUserById(this.db, userId));
    return this.verifyPin(user, pin);
  }

  /** seconds remaining on the user-level lock stored in users.locked_until */
  lockRemaining(user: UserRow): number {
    if (!user.locked_until) return 0;
    const until = Date.parse(user.locked_until);
    if (!Number.isFinite(until) || until <= this.now()) return 0;
    return Math.ceil((until - this.now()) / 1000);
  }

  recordFailure(user: UserRow): { remaining: number; locked: boolean } {
    const count = user.failed_attempts + 1;
    if (count >= this.maxFails) {
      repo.setUserLock(this.db, user.id, 0, iso(this.now() + this.lockMs));
      return { remaining: 0, locked: true };
    }
    repo.setUserLock(this.db, user.id, count, null);
    return { remaining: this.maxFails - count, locked: false };
  }

  recordSuccess(user: UserRow): void {
    repo.setUserLock(this.db, user.id, 0, null);
  }
}
