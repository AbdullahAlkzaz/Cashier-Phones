/** Lets the "+" button in the tab bar ask the purchases screen to open a new purchase. */
const MAX_AGE_MS = 15_000;
let requestedAt: number | null = null;
let requestedOpenId: number | null = null;
const listeners = new Set<() => void>();

let phoneOrderRequestedAt: number | null = null;
const phoneOrderListeners = new Set<() => void>();

export function requestAddPurchase(now: number = Date.now()): void {
  requestedOpenId = null;
  requestedAt = now;
  listeners.forEach((listener) => listener());
}

/** true once per request; a request nobody picked up for a while is dropped. */
export function consumeAddPurchase(now: number = Date.now()): boolean {
  const fresh = requestedAt !== null && requestedOpenId === null && now - requestedAt <= MAX_AGE_MS;
  if (fresh) { requestedAt = null; requestedOpenId = null; }
  return fresh;
}

export function requestOpenPurchase(id: number, now: number = Date.now()): void {
  requestedOpenId = id;
  requestedAt = now;
  listeners.forEach((listener) => listener());
}

export function consumeOpenPurchase(now: number = Date.now()): number | null {
  const fresh = requestedAt !== null && requestedOpenId !== null && now - requestedAt <= MAX_AGE_MS;
  const id = fresh ? requestedOpenId : null;
  if (fresh) { requestedAt = null; requestedOpenId = null; }
  return id;
}

export function onAddPurchaseRequest(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function requestAddPhoneOrder(now: number = Date.now()): void {
  phoneOrderRequestedAt = now;
  phoneOrderListeners.forEach((listener) => listener());
}

export function consumeAddPhoneOrder(now: number = Date.now()): boolean {
  const fresh = phoneOrderRequestedAt !== null && now - phoneOrderRequestedAt <= MAX_AGE_MS;
  if (fresh) phoneOrderRequestedAt = null;
  return fresh;
}

export function onAddPhoneOrderRequest(listener: () => void): () => void {
  phoneOrderListeners.add(listener);
  return () => {
    phoneOrderListeners.delete(listener);
  };
}
