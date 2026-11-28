import { randomBytes } from "node:crypto";

/** In-memory owner unlock sessions + brute-force lock. Never persisted. */
export class OwnerSessions {
  private sessions = new Map<
    string,
    { lastActive: number; expiresAt: number }
  >();
  private fails = new Map<string, { count: number; lockedUntil: number }>(); // by client key

  constructor(
    private now: () => number = Date.now,
    private idleMs: number | (() => number) = 10 * 60 * 1000,
    private absoluteMs = 16 * 60 * 60 * 1000,
    private maxFails = 5,
    private lockMs = 60 * 1000,
  ) {}

  private idleLimit(): number {
    return typeof this.idleMs === "function" ? this.idleMs() : this.idleMs;
  }

  /** seconds remaining if locked, else 0 */
  lockedFor(client: string): number {
    const f = this.fails.get(client);
    if (!f || f.lockedUntil <= this.now()) return 0;
    return Math.ceil((f.lockedUntil - this.now()) / 1000);
  }

  recordFailure(client: string): { remaining: number; locked: boolean } {
    const f = this.fails.get(client) ?? { count: 0, lockedUntil: 0 };
    f.count += 1;
    if (f.count >= this.maxFails) {
      f.lockedUntil = this.now() + this.lockMs;
      f.count = 0;
      this.fails.set(client, f);
      return { remaining: 0, locked: true };
    }
    this.fails.set(client, f);
    return { remaining: this.maxFails - f.count, locked: false };
  }

  recordSuccess(client: string): void {
    this.fails.delete(client);
  }

  create(): { token: string; expiresInSec: number } {
    const token = randomBytes(32).toString("hex");
    this.sessions.set(token, {
      lastActive: this.now(),
      expiresAt: this.now() + this.absoluteMs,
    });
    return { token, expiresInSec: this.absoluteMs / 1000 };
  }

  /** valid + refreshes idle timer; absolute expiry cannot be refreshed. */
  check(token: string | undefined): boolean {
    if (!token) return false;
    const session = this.sessions.get(token);
    if (!session) return false;
    if (this.now() >= session.expiresAt) {
      this.sessions.delete(token);
      return false;
    }
    const idle = this.idleLimit();
    if (idle > 0 && this.now() - session.lastActive > idle) {
      this.sessions.delete(token);
      return false;
    }
    session.lastActive = this.now();
    return true;
  }

  revoke(token: string | undefined): void {
    if (token) this.sessions.delete(token);
  }
  revokeAll(): void {
    this.sessions.clear();
  }
}
