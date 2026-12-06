/** Lets the "+" button in the tab bar ask the sales screen to open a new invoice. */
const MAX_AGE_MS = 15_000;
let requestedAt: number | null = null;
const listeners = new Set<() => void>();

export function requestNewSale(now: number = Date.now()): void {
  requestedAt = now;
  listeners.forEach((listener) => listener());
}

/** true once per request; a request nobody picked up for a while is dropped. */
export function consumeNewSale(now: number = Date.now()): boolean {
  const fresh = requestedAt !== null && now - requestedAt <= MAX_AGE_MS;
  requestedAt = null;
  return fresh;
}

export function onNewSaleRequest(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
