import { createContext, useContext, useMemo, useState, type ReactNode } from "react";
import {
  addPhone as addPhoneItem,
  addProduct as addProductItem,
  cartItemCount,
  cartTotals,
  changeQty as changeQtyItem,
  clearCart,
  DEFAULT_TAX_SETTINGS,
  EMPTY_CART,
  removeItem as removeCartItem,
  type CartState,
} from "./cart";

interface SalesCartValue {
  cart: CartState;
  addProduct: (...args: Parameters<typeof addProductItem> extends [CartState, ...infer R] ? R : never) => void;
  addPhone: (...args: Parameters<typeof addPhoneItem> extends [CartState, ...infer R] ? R : never) => ReturnType<typeof addPhoneItem>;
  changeQty: (key: string, qty: number) => void;
  removeItem: (key: string) => void;
  clear: () => void;
  count: number;
  totals: ReturnType<typeof cartTotals>;
  isEmpty: boolean;
}

const SalesCartContext = createContext<SalesCartValue | null>(null);

export function SalesCartProvider({ children }: { children: ReactNode }) {
  const [cart, setCart] = useState<CartState>(EMPTY_CART);

  const value = useMemo<SalesCartValue>(() => ({
    cart,
    addProduct: (input, qty) => setCart((c) => addProductItem(c, input, qty)),
    addPhone: (input) => {
      const result = addPhoneItem(cart, input);
      if (result.added) setCart(result.cart);
      return result;
    },
    changeQty: (key, qty) => setCart((c) => changeQtyItem(c, key, qty)),
    removeItem: (key) => setCart((c) => removeCartItem(c, key)),
    clear: () => setCart(clearCart()),
    count: cartItemCount(cart),
    totals: cartTotals(cart, DEFAULT_TAX_SETTINGS),
    isEmpty: cart.items.length === 0,
  }), [cart]);

  return <SalesCartContext.Provider value={value}>{children}</SalesCartContext.Provider>;
}

export function useSalesCart(): SalesCartValue {
  const value = useContext(SalesCartContext);
  if (!value) throw new Error("useSalesCart must be used inside SalesCartProvider");
  return value;
}
