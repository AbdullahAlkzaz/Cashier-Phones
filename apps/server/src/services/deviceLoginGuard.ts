/** One-field login/unlock lockout per paired device (clock is injectable in tests). */
export class DeviceLoginGuard {
  private fails = new Map<number, { count: number; lockedUntil: number }>();

  constructor(
    private now: () => number = Date.now,
    private maxFails = 5,
    private lockMs = 60 * 1000,
  ) {}

  /** seconds remaining if this device is locked, else 0 */
  lockedFor(deviceId: number): number {
    const f = this.fails.get(deviceId);
    if (!f || f.lockedUntil <= this.now()) return 0;
    return Math.ceil((f.lockedUntil - this.now()) / 1000);
  }

  recordFailure(deviceId: number): { remaining: number; locked: boolean } {
    const f = this.fails.get(deviceId) ?? { count: 0, lockedUntil: 0 };
    f.count += 1;
    if (f.count >= this.maxFails) {
      f.lockedUntil = this.now() + this.lockMs;
      f.count = 0;
      this.fails.set(deviceId, f);
      return { remaining: 0, locked: true };
    }
    this.fails.set(deviceId, f);
    return { remaining: this.maxFails - f.count, locked: false };
  }

  recordSuccess(deviceId: number): void {
    this.fails.delete(deviceId);
  }
}
