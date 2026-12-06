/** Lets the "+" button in the tab bar ask the repairs screen to open the intake form. */
const MAX_AGE_MS = 15_000;
let requestedAt: number | null = null;
const listeners = new Set<() => void>();

export function requestRepairIntake(now: number = Date.now()): void {
  requestedAt = now;
  listeners.forEach((listener) => listener());
}

/** true once per request; a request nobody picked up for a while is dropped. */
export function consumeRepairIntake(now: number = Date.now()): boolean {
  const fresh = requestedAt !== null && now - requestedAt <= MAX_AGE_MS;
  requestedAt = null;
  return fresh;
}

export function onRepairIntakeRequest(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
