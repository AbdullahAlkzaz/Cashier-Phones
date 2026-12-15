/** Lets the "+" button in the tab bar ask the sales screen to open a new invoice. */
const MAX_AGE_MS = 15_000;
let requestedAt: number | null = null;
let requestedOpenId: number | null = null;
const listeners = new Set<() => void>();

export function requestNewSale(now: number = Date.now()): void {
  requestedOpenId = null;
  requestedAt = now;
  listeners.forEach((listener) => listener());
}

/** true once per request; a request nobody picked up for a while is dropped. */
export function consumeNewSale(now: number = Date.now()): boolean {
  const fresh = requestedAt !== null && requestedOpenId === null && now - requestedAt <= MAX_AGE_MS;
  if (fresh) { requestedAt = null; requestedOpenId = null; }
  return fresh;
}

export function requestOpenSale(id: number, now: number = Date.now()): void {
  requestedOpenId = id;
  requestedAt = now;
  listeners.forEach((listener) => listener());
}

export function consumeOpenSale(now: number = Date.now()): number | null {
  const fresh = requestedAt !== null && requestedOpenId !== null && now - requestedAt <= MAX_AGE_MS;
  const id = fresh ? requestedOpenId : null;
  if (fresh) { requestedAt = null; requestedOpenId = null; }
  return id;
}

export function onNewSaleRequest(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
