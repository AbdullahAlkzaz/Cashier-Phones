/** Lets the "+" button in the tab bar ask the inventory screen to open an add form. */
const MAX_AGE_MS = 15_000;

let requestedProductAt: number | null = null;
let requestedPhoneAt: number | null = null;
const productListeners = new Set<() => void>();
const phoneListeners = new Set<() => void>();

export function requestAddProduct(now: number = Date.now()): void {
  requestedProductAt = now;
  productListeners.forEach((listener) => listener());
}

/** true once per request; a request nobody picked up for a while is dropped. */
export function consumeAddProduct(now: number = Date.now()): boolean {
  const fresh = requestedProductAt !== null && now - requestedProductAt <= MAX_AGE_MS;
  requestedProductAt = null;
  return fresh;
}

export function onAddProductRequest(listener: () => void): () => void {
  productListeners.add(listener);
  return () => {
    productListeners.delete(listener);
  };
}

export function requestAddPhone(now: number = Date.now()): void {
  requestedPhoneAt = now;
  phoneListeners.forEach((listener) => listener());
}

/** true once per request; a request nobody picked up for a while is dropped. */
export function consumeAddPhone(now: number = Date.now()): boolean {
  const fresh = requestedPhoneAt !== null && now - requestedPhoneAt <= MAX_AGE_MS;
  requestedPhoneAt = null;
  return fresh;
}

export function onAddPhoneRequest(listener: () => void): () => void {
  phoneListeners.add(listener);
  return () => {
    phoneListeners.delete(listener);
  };
}
