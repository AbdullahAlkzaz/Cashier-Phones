import { requestNewSale } from "../sales/intent";
import { requestAddPhone, requestAddProduct } from "../inventory/intent";
import { requestAddPurchase } from "../purchases/intent";
import { requestAddSupplier } from "../suppliers/intent";
import { requestAddCustomer } from "../customers/intent";
import { requestRepairIntake } from "../repairs/intent";
import type { QuickAction } from "./quickActions";

/** Pure map: quick action key -> intent request function. TabBar uses this (no other handlers). */
export const QUICK_ACTION_HANDLERS: Readonly<Record<string, () => void>> = {
  "new-sale": requestNewSale,
  "repair-intake": requestRepairIntake,
  "add-product": requestAddProduct,
  "add-phone": requestAddPhone,
  "new-purchase": requestAddPurchase,
  "add-supplier": requestAddSupplier,
  "add-customer": requestAddCustomer,
};

export function handlerForQuickAction(action: Pick<QuickAction, "key">): (() => void) | undefined {
  return QUICK_ACTION_HANDLERS[action.key];
}
