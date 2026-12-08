export interface RemoteLoginGuardResult {
  remaining: number;
  locked: boolean;
}

/**
 * In-memory limiter for remote (Tailscale) login attempts.
 *
 * Resets on server restart by design (no persistence, no DB). Never use request
 * headers as the lock key; the caller passes a stable key derived from trusted
 * request properties (source + verified deviceId, and/or source + socket remoteAddress).
 *
 * Limits (defaults, documented for mobile/ops):
 * - device bucket (source+owner+deviceId): 5 failures / 5 min lock.
 * - ip bucket (source+socket remoteAddress): 30 failures / 5 min lock (higher, separate).
 *
 * Note: on Tailscale the socket remoteAddress is the node's Tailscale IP (one device),
 * so IP-level limiting is effectively per-node too; it is still kept as a separate higher
 * ceiling to avoid cross-device lockout while bounding abuse from a single source.
 */
export class RemoteLoginGuard {
  private fails = new Map<string, { count: number; lockedUntil: number }>();

  constructor(
    private now: () => number = Date.now,
    private maxFails = 5,
    private lockMs = 5 * 60 * 1000,
  ) {}

  lockedFor(key: string): number {
    const f = this.fails.get(key);
    if (!f || f.lockedUntil <= this.now()) return 0;
    return Math.ceil((f.lockedUntil - this.now()) / 1000);
  }

  recordFailure(key: string): RemoteLoginGuardResult {
    const f = this.fails.get(key) ?? { count: 0, lockedUntil: 0 };
    f.count += 1;
    if (f.count >= this.maxFails) {
      f.lockedUntil = this.now() + this.lockMs;
      f.count = 0;
      this.fails.set(key, f);
      return { remaining: 0, locked: true };
    }
    this.fails.set(key, f);
    return { remaining: this.maxFails - f.count, locked: false };
  }

  recordSuccess(key: string): void {
    this.fails.delete(key);
  }
}
