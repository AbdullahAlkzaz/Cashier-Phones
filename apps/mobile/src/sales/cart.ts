import { computeInvoiceTotals, type InvoiceTotals, type TaxSettings } from "@cashier/shared";

export type CartItem =
  | {
      kind: "product";
      key: string;
      productId: number;
      name: string;
      barcode?: string | null;
      price: number;
      qty: number;
      stock: number;
      thumbPath?: string | null;
    }
  | {
      kind: "phone";
      key: string;
      phoneId: number;
      name: string;
      imei: string;
      price: number;
      qty: 1;
      stock: 1;
      thumbPath?: string | null;
    };

export interface CartState {
  items: CartItem[];
}

export const EMPTY_CART: CartState = { items: [] };

export const DEFAULT_TAX_SETTINGS: TaxSettings = { enabled: false, rateBp: 0 };

function productKey(productId: number): string {
  return `product:${productId}`;
}

function phoneKey(imei: string): string {
  return `phone:${imei}`;
}

export function createProductItem(input: {
  productId: number;
  name: string;
  barcode?: string | null;
  price: number;
  stock: number;
  thumbPath?: string | null;
}): CartItem {
  return {
    kind: "product",
    key: productKey(input.productId),
    productId: input.productId,
    name: input.name,
    barcode: input.barcode ?? null,
    price: input.price,
    qty: 1,
    stock: Math.max(0, Math.trunc(input.stock)),
    thumbPath: input.thumbPath ?? null,
  };
}

export function createPhoneItem(input: {
  phoneId: number;
  name: string;
  imei: string;
  price: number;
  thumbPath?: string | null;
}): CartItem {
  const imei = input.imei.trim();
  return {
    kind: "phone",
    key: phoneKey(imei),
    phoneId: input.phoneId,
    name: input.name,
    imei,
    price: input.price,
    qty: 1,
    stock: 1,
    thumbPath: input.thumbPath ?? null,
  };
}

export function addProduct(
  cart: CartState,
  input: {
    productId: number;
    name: string;
    barcode?: string | null;
    price: number;
    stock: number;
    thumbPath?: string | null;
  },
  qty = 1,
): CartState {
  const stock = Math.max(0, Math.trunc(input.stock));
  if (stock <= 0 || qty <= 0) return cart;
  const key = productKey(input.productId);
  const existing = cart.items.find((item) => item.key === key);
  if (!existing) {
    const item = createProductItem(input);
    item.qty = Math.min(stock, Math.trunc(qty));
    return { items: [...cart.items, item] };
  }
  if (existing.kind !== "product") return cart;
  const nextQty = Math.min(existing.stock, existing.qty + Math.trunc(qty));
  if (nextQty === existing.qty) return cart;
  return {
    items: cart.items.map((item) =>
      item.key === key && item.kind === "product" ? { ...item, qty: nextQty } : item,
    ),
  };
}

export function addPhone(
  cart: CartState,
  input: {
    phoneId: number;
    name: string;
    imei: string;
    price: number;
    thumbPath?: string | null;
  },
): { cart: CartState; added: boolean; reason?: "duplicate_imei" } {
  const imei = input.imei.trim();
  const key = phoneKey(imei);
  if (cart.items.some((item) => item.kind === "phone" && item.imei === imei)) {
    return { cart, added: false, reason: "duplicate_imei" };
  }
  if (cart.items.some((item) => item.key === key)) {
    return { cart, added: false, reason: "duplicate_imei" };
  }
  return {
    cart: { items: [...cart.items, createPhoneItem({ ...input, imei })] },
    added: true,
  };
}

export function changeQty(cart: CartState, key: string, qty: number): CartState {
  const nextQty = Math.trunc(qty);
  return {
    items: cart.items.map((item) => {
      if (item.key !== key) return item;
      if (item.kind === "phone") return item;
      const capped = Math.max(1, Math.min(item.stock, nextQty));
      if (capped === item.qty) return item;
      return { ...item, qty: capped };
    }),
  };
}

export function removeItem(cart: CartState, key: string): CartState {
  const items = cart.items.filter((item) => item.key !== key);
  return items.length === cart.items.length ? cart : { items };
}

export function clearCart(): CartState {
  return EMPTY_CART;
}

export function cartTotals(
  cart: CartState,
  taxSettings: TaxSettings = DEFAULT_TAX_SETTINGS,
): InvoiceTotals {
  return computeInvoiceTotals(
    cart.items.map((item) => item.price * item.qty),
    0,
    taxSettings,
  );
}

export function cartItemCount(cart: CartState): number {
  return cart.items.reduce((sum, item) => sum + item.qty, 0);
}
