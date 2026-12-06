export interface RemoteLoginGuardResult {
  remaining: number;
  locked: boolean;
}

/**
 * In-memory stricter limiter for remote (Tailscale) owner login attempts.
 * Resets on server restart by design (no persistence, no DB). Never use request
 * headers as the lock key; the caller passes a stable (source, account) key.
 */
export class RemoteLoginGuard {
  private fails = new Map<string, { count: number; lockedUntil: number }>();

  constructor(
    private now: () => number = Date.now,
    private maxFails = 3,
    private lockMs = 5 * 60 * 1000,
  ) {}

  private key(source: string, account: string): string {
    return `${source}:${account}`;
  }

  lockedFor(source: string, account: string): number {
    const f = this.fails.get(this.key(source, account));
    if (!f || f.lockedUntil <= this.now()) return 0;
    return Math.ceil((f.lockedUntil - this.now()) / 1000);
  }

  recordFailure(source: string, account: string): RemoteLoginGuardResult {
    const k = this.key(source, account);
    const f = this.fails.get(k) ?? { count: 0, lockedUntil: 0 };
    f.count += 1;
    if (f.count >= this.maxFails) {
      f.lockedUntil = this.now() + this.lockMs;
      f.count = 0;
      this.fails.set(k, f);
      return { remaining: 0, locked: true };
    }
    this.fails.set(k, f);
    return { remaining: this.maxFails - f.count, locked: false };
  }

  recordSuccess(source: string, account: string): void {
    this.fails.delete(this.key(source, account));
  }
}
