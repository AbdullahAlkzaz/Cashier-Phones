/** Lets the "+" button in the tab bar ask the purchases screen to open a new purchase. */
const MAX_AGE_MS = 15_000;
let requestedAt: number | null = null;
const listeners = new Set<() => void>();

export function requestAddPurchase(now: number = Date.now()): void {
  requestedAt = now;
  listeners.forEach((listener) => listener());
}

/** true once per request; a request nobody picked up for a while is dropped. */
export function consumeAddPurchase(now: number = Date.now()): boolean {
  const fresh = requestedAt !== null && now - requestedAt <= MAX_AGE_MS;
  requestedAt = null;
  return fresh;
}

export function onAddPurchaseRequest(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
