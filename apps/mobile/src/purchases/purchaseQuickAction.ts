export type PurchaseTabKey = "invoices" | "individuals" | "returns" | "orders";

export type PurchaseTabQuickAction =
  | { kind: "new-purchase" }
  | { kind: "new-phone-order" }
  | { kind: "hidden" };

export function purchaseTabQuickAction(
  tab: PurchaseTabKey,
  perms: { canCreatePurchase: boolean; canManagePurchaseOrders: boolean },
): PurchaseTabQuickAction {
  if (tab === "invoices") return perms.canCreatePurchase ? { kind: "new-purchase" } : { kind: "hidden" };
  if (tab === "orders") return perms.canManagePurchaseOrders ? { kind: "new-phone-order" } : { kind: "hidden" };
  // individuals: no dedicated individual-purchase action exists; returns: no create action.
  return { kind: "hidden" };
}
