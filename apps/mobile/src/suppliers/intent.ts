/** Lets the "+" button ask the suppliers screen to open add-supplier. */
export const ADD_SUPPLIER_INTENT = "add-supplier";

const MAX_AGE_MS = 15_000;
let requestedAt: number | null = null;
const listeners = new Set<() => void>();

export function requestAddSupplier(now: number = Date.now()): void {
  requestedAt = now;
  listeners.forEach((listener) => listener());
}

/** true once per request; a stale request is dropped. */
export function consumeAddSupplier(now: number = Date.now()): boolean {
  const fresh = requestedAt !== null && now - requestedAt <= MAX_AGE_MS;
  requestedAt = null;
  return fresh;
}

export function onAddSupplierRequest(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
