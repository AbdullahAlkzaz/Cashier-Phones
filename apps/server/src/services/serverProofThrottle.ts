/**
 * In-memory rate limiter for POST /api/v1/server-proof on remote-classified requests.
 * - Keyed by source + socket remoteAddress (no headers). If remoteAddress is missing,
 *   uses a fixed fail-closed key ("unknown") so missing address cannot bypass limits.
 * - Assumes no local reverse proxy rewrites the socket peer; classification/limits rely
 *   on the actual TCP socket address.
 * - Resets on server restart (in-memory only). No DB.
 */
export interface ServerProofThrottleOptions {
  max: number;
  windowMs: number;
  cleanupIntervalMs?: number;
}

type Entry = { count: number; resetAt: number };

export class ServerProofThrottle {
  private readonly max: number;
  private readonly windowMs: number;
  private readonly entries = new Map<string, Entry>();
  private readonly timer: ReturnType<typeof setInterval>;

  constructor(options: ServerProofThrottleOptions) {
    this.max = options.max;
    this.windowMs = options.windowMs;
    this.timer = setInterval(() => this.cleanup(), options.cleanupIntervalMs ?? this.windowMs);
    // Don't keep the process alive only for cleanup.
    (this.timer as unknown as { unref?: () => void }).unref?.();
  }

  private now(): number {
    return Date.now();
  }

  private key(source: string, remoteAddress: string | undefined): string {
    const addr = remoteAddress && remoteAddress.trim() !== "" ? remoteAddress : "unknown";
    return `${source}:${addr}`;
  }

  check(source: string, remoteAddress: string | undefined): { limited: boolean } {
    const k = this.key(source, remoteAddress);
    const now = this.now();
    const entry = this.entries.get(k);
    if (!entry || now >= entry.resetAt) {
      this.entries.set(k, { count: 1, resetAt: now + this.windowMs });
      return { limited: false };
    }
    if (entry.count >= this.max) return { limited: true };
    entry.count += 1;
    return { limited: false };
  }

  cleanup(now = this.now()): void {
    for (const [k, entry] of this.entries) {
      if (now >= entry.resetAt) this.entries.delete(k);
    }
  }

  stop(): void {
    clearInterval(this.timer);
    this.entries.clear();
  }

  /** Visible for tests (real assertions, no mocks). */
  size(): number {
    return this.entries.size;
  }
}
