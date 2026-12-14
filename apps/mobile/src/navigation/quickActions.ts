/** The "+" button in the middle of the tab bar: it adapts to the screen the user is on. */
export interface QuickAction {
  key: string;
  label: string;
  icon: string;
  /** Screen opened by the action. */
  route: string;
  permission: string;
  /** Screens where the "+" button runs this action directly. */
  contextRoutes: readonly string[];
  /** false = the screen behind it is not built yet. */
  available: boolean;
}

export const QUICK_ACTIONS: readonly QuickAction[] = [
  {
    key: "repair-intake",
    label: "استلام جهاز للصيانة",
    icon: "smartphone",
    route: "repairs",
    permission: "action.repair.intake",
    contextRoutes: ["repairs"],
    available: true,
  },
  {
    key: "new-sale",
    label: "فاتورة بيع جديدة",
    icon: "shopping-cart",
    route: "sales",
    permission: "action.sale.create",
    contextRoutes: ["sales"],
    available: true,
  },
  {
    key: "new-purchase",
    label: "فاتورة شراء جديدة",
    icon: "truck",
    route: "purchases",
    permission: "action.purchase.create",
    contextRoutes: ["purchases"],
    available: true,
  },
  {
    key: "add-supplier",
    label: "مورد جديد",
    icon: "users",
    route: "suppliers",
    permission: "action.supplier.manage",
    contextRoutes: ["suppliers"],
    available: true,
  },
  {
    key: "add-customer",
    label: "عميل جديد",
    icon: "contact",
    route: "customers",
    permission: "action.customer.manage",
    contextRoutes: ["customers"],
    available: true,
  },
  {
    key: "add-product",
    label: "منتج جديد",
    icon: "package",
    route: "inventory",
    permission: "action.product.manage",
    contextRoutes: ["inventory"],
    available: true,
  },
  {
    key: "add-phone",
    label: "هاتف جديد",
    icon: "smartphone",
    route: "inventory",
    permission: "action.phone.manage",
    contextRoutes: ["inventory"],
    available: true,
  },
  {
    key: "new-expense",
    label: "مصروف جديد",
    icon: "banknote",
    route: "accounts",
    permission: "action.expense.create",
    contextRoutes: ["accounts"],
    available: false,
  },
];

export type CanFn = (permission: string) => boolean;

export function visibleQuickActions(can: CanFn): QuickAction[] {
  return QUICK_ACTIONS.filter((action) => can(action.permission));
}

/** Every action that belongs to the current screen; more than one opens a small chooser. */
export function contextActions(route: string, can: CanFn): QuickAction[] {
  return visibleQuickActions(can).filter((action) => action.contextRoutes.includes(route));
}

/** The first action for the current screen, or undefined when the button should open the list. */
export function contextAction(route: string, can: CanFn): QuickAction | undefined {
  return contextActions(route, can)[0];
}

/** Tabs on both sides of the middle button; the first group is the one nearest the start edge. */
export function splitTabs<T>(items: readonly T[], hasMiddleButton: boolean): { start: T[]; end: T[] } {
  if (!hasMiddleButton) return { start: [...items], end: [] };
  const cut = Math.ceil(items.length / 2);
  return { start: items.slice(0, cut), end: items.slice(cut) };
}
