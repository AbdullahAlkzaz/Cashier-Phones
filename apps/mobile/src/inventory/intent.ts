/** Lets the "+" button in the tab bar ask the inventory screen to open an add form. */
const MAX_AGE_MS = 15_000;

let requestedProductAt: number | null = null;
let requestedPhoneAt: number | null = null;
let requestedOpenProductId: number | null = null;
const productListeners = new Set<() => void>();
const phoneListeners = new Set<() => void>();

export function requestAddProduct(now: number = Date.now()): void {
  requestedOpenProductId = null;
  requestedProductAt = now;
  productListeners.forEach((listener) => listener());
}

/** true once per request; a request nobody picked up for a while is dropped. */
export function consumeAddProduct(now: number = Date.now()): boolean {
  const fresh = requestedProductAt !== null && requestedOpenProductId === null && now - requestedProductAt <= MAX_AGE_MS;
  if (fresh) { requestedProductAt = null; requestedOpenProductId = null; }
  return fresh;
}

export function requestOpenProduct(id: number, now: number = Date.now()): void {
  requestedOpenProductId = id;
  requestedProductAt = now;
  productListeners.forEach((listener) => listener());
}

export function consumeOpenProduct(now: number = Date.now()): number | null {
  const fresh = requestedProductAt !== null && requestedOpenProductId !== null && now - requestedProductAt <= MAX_AGE_MS;
  const id = fresh ? requestedOpenProductId : null;
  if (fresh) { requestedProductAt = null; requestedOpenProductId = null; }
  return id;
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
