import { describe, expect, it } from "vitest";
import { purchaseTabQuickAction } from "./purchaseQuickAction";

describe("purchaseTabQuickAction", () => {
  it("returns new-purchase for invoices tab when user can create purchases", () => {
    expect(purchaseTabQuickAction("invoices", { canCreatePurchase: true, canManagePurchaseOrders: true })).toEqual({ kind: "new-purchase" });
  });

  it("hides for invoices tab when user cannot create purchases", () => {
    expect(purchaseTabQuickAction("invoices", { canCreatePurchase: false, canManagePurchaseOrders: true })).toEqual({ kind: "hidden" });
  });

  it("returns new-phone-order for orders tab when user can manage purchase orders", () => {
    expect(purchaseTabQuickAction("orders", { canCreatePurchase: false, canManagePurchaseOrders: true })).toEqual({ kind: "new-phone-order" });
  });

  it("hides for orders tab when user cannot manage purchase orders", () => {
    expect(purchaseTabQuickAction("orders", { canCreatePurchase: true, canManagePurchaseOrders: false })).toEqual({ kind: "hidden" });
  });

  it("hides for individuals tab (no dedicated individual action)", () => {
    expect(purchaseTabQuickAction("individuals", { canCreatePurchase: true, canManagePurchaseOrders: true })).toEqual({ kind: "hidden" });
  });

  it("hides for returns tab", () => {
    expect(purchaseTabQuickAction("returns", { canCreatePurchase: true, canManagePurchaseOrders: true })).toEqual({ kind: "hidden" });
  });
});
