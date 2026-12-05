import { describe, expect, it } from "vitest";
import { computeInvoiceTotals } from "@cashier/shared";
import {
  addPhone,
  addProduct,
  cartTotals,
  changeQty,
  clearCart,
  DEFAULT_TAX_SETTINGS,
  EMPTY_CART,
  removeItem,
} from "../src/sales/cart";
import { isTabletLayout, shouldAcceptBarcodeScan } from "../src/sales/barcode";
import { canAccessScreen, visibleScreens } from "../src/navigation/nav";
import { MOBILE_SCREENS } from "../src/navigation/screens";

describe("cart functions", () => {
  it("adds and merges products while capping at stock", () => {
    let cart = addProduct(EMPTY_CART, {
      productId: 1,
      name: "كفر",
      price: 1000,
      stock: 3,
    });
    cart = addProduct(cart, { productId: 1, name: "كفر", price: 1000, stock: 3 }, 2);
    expect(cart.items).toHaveLength(1);
    expect(cart.items[0]?.kind).toBe("product");
    if (cart.items[0]?.kind === "product") expect(cart.items[0].qty).toBe(3);

    cart = addProduct(cart, { productId: 1, name: "كفر", price: 1000, stock: 3 }, 1);
    if (cart.items[0]?.kind === "product") expect(cart.items[0].qty).toBe(3);
  });

  it("changes qty with stock cap and removes items", () => {
    let cart = addProduct(EMPTY_CART, {
      productId: 2,
      name: "سماعة",
      price: 500,
      stock: 5,
    });
    cart = changeQty(cart, "product:2", 9);
    if (cart.items[0]?.kind === "product") expect(cart.items[0].qty).toBe(5);
    cart = changeQty(cart, "product:2", 0);
    if (cart.items[0]?.kind === "product") expect(cart.items[0].qty).toBe(1);
    cart = removeItem(cart, "product:2");
    expect(cart.items).toHaveLength(0);
  });

  it("rejects the same IMEI twice", () => {
    const first = addPhone(EMPTY_CART, {
      phoneId: 10,
      name: "iPhone",
      imei: "123456789012345",
      price: 100000,
    });
    expect(first.added).toBe(true);
    const second = addPhone(first.cart, {
      phoneId: 11,
      name: "iPhone other",
      imei: "123456789012345",
      price: 90000,
    });
    expect(second.added).toBe(false);
    expect(second.reason).toBe("duplicate_imei");
    expect(second.cart.items).toHaveLength(1);
  });

  it("clears the cart", () => {
    const cart = addProduct(EMPTY_CART, { productId: 1, name: "x", price: 1, stock: 1 });
    expect(clearCart()).toEqual(EMPTY_CART);
    expect(cart.items).toHaveLength(1);
  });
});

describe("cart totals", () => {
  it("uses shared tax function with tax off by default", () => {
    const cart = addProduct(EMPTY_CART, { productId: 1, name: "x", price: 2500, stock: 5 }, 2);
    const totals = cartTotals(cart, DEFAULT_TAX_SETTINGS);
    expect(totals).toEqual(computeInvoiceTotals([5000], 0, { enabled: false, rateBp: 0 }));
    expect(totals.tax).toBe(0);
    expect(totals.total).toBe(5000);
  });

  it("uses shared tax function with tax on", () => {
    const cart = addProduct(EMPTY_CART, { productId: 1, name: "x", price: 10000, stock: 2 }, 1);
    const totals = cartTotals(cart, { enabled: true, rateBp: 1400 });
    expect(totals).toEqual(computeInvoiceTotals([10000], 0, { enabled: true, rateBp: 1400 }));
    expect(totals.tax).toBe(1400);
    expect(totals.total).toBe(11400);
  });
});

describe("barcode debounce", () => {
  it("fires once for the same code within 1.5s and accepts after window", () => {
    expect(shouldAcceptBarcodeScan(null, "123", 1000)).toBe(true);
    expect(shouldAcceptBarcodeScan({ code: "123", at: 1000 }, "123", 2000)).toBe(false);
    expect(shouldAcceptBarcodeScan({ code: "123", at: 1000 }, "123", 2500)).toBe(true);
    expect(shouldAcceptBarcodeScan({ code: "123", at: 1000 }, "456", 1200)).toBe(true);
  });
});

describe("layout breakpoint", () => {
  it("chooses phone below 768 and tablet at 768+", () => {
    expect(isTabletLayout(360)).toBe(false);
    expect(isTabletLayout(767)).toBe(false);
    expect(isTabletLayout(768)).toBe(true);
    expect(isTabletLayout(1024)).toBe(true);
  });
});

describe("sales permission", () => {
  it("hides sales screen without the sale permission", () => {
    const sales = MOBILE_SCREENS.find((s) => s.route === "sales");
    expect(sales).toBeDefined();
    expect(canAccessScreen(sales!, [], false)).toBe(false);
    expect(canAccessScreen(sales!, ["action.sale.create"], false)).toBe(true);
    expect(visibleScreens(MOBILE_SCREENS, ["page.home"], false).map((s) => s.route)).not.toContain("sales");
  });
});
