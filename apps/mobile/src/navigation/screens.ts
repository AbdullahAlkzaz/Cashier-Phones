import { isPermission, type Permission } from "@cashier/shared";

export interface MobileScreenDef {
  id: string;
  title: string;
  /** Short label shown in the tab bar. */
  tabLabel: string;
  icon: string;
  route: string;
  /** Every name must exist in packages/shared PERMISSION_CATALOG. Empty = visible to everyone. */
  permissions: Permission[];
  /** When true, the screen is available to any authenticated user regardless of permissions. */
  public?: boolean;
  placeholder?: boolean;
}

export const MOBILE_SCREENS: readonly MobileScreenDef[] = [
  {
    id: "dashboard",
    title: "الرئيسية",
    tabLabel: "الرئيسية",
    icon: "house",
    route: "dashboard",
    permissions: ["page.home"],
  },
  {
    id: "sales",
    title: "المبيعات",
    tabLabel: "المبيعات",
    icon: "shopping-cart",
    route: "sales",
    permissions: ["action.sale.create"],
  },
  {
    id: "repairs",
    title: "الصيانة",
    tabLabel: "الصيانة",
    icon: "wrench",
    route: "repairs",
    permissions: ["page.repairs"],
  },
  {
    id: "inventory",
    title: "المخزون",
    tabLabel: "المخزون",
    icon: "package",
    route: "inventory",
    permissions: ["page.inventory"],
  },
  {
    id: "accounts",
    title: "الحسابات",
    tabLabel: "الحسابات",
    icon: "wallet",
    route: "accounts",
    permissions: ["page.accounts"],
    placeholder: true,
  },
  {
    id: "purchases",
    title: "المشتريات",
    tabLabel: "المشتريات",
    icon: "truck",
    route: "purchases",
    permissions: ["page.purchases"],
  },
  {
    id: "suppliers",
    title: "الموردين",
    tabLabel: "الموردين",
    icon: "users",
    route: "suppliers",
    permissions: ["page.suppliers"],
  },
  {
    id: "customers",
    title: "العملاء",
    tabLabel: "العملاء",
    icon: "contact",
    route: "customers",
    permissions: ["page.customers"],
  },
  {
    id: "account",
    title: "حسابي",
    tabLabel: "حسابي",
    icon: "user",
    route: "account",
    permissions: [],
    public: true,
  },
];

export function validateScreenRegistry(
  screens: readonly MobileScreenDef[] = MOBILE_SCREENS,
): string[] {
  const errors: string[] = [];
  const ids = new Set<string>();
  const routes = new Set<string>();
  for (const screen of screens) {
    if (ids.has(screen.id)) errors.push(`duplicate id: ${screen.id}`);
    ids.add(screen.id);
    if (routes.has(screen.route)) errors.push(`duplicate route: ${screen.route}`);
    routes.add(screen.route);
    for (const permission of screen.permissions) {
      if (!isPermission(permission)) {
        errors.push(`unknown permission: ${screen.id}:${permission}`);
      }
    }
  }
  return errors;
}

export function assertValidScreenRegistry(
  screens: readonly MobileScreenDef[] = MOBILE_SCREENS,
): void {
  const errors = validateScreenRegistry(screens);
  if (errors.length > 0) {
    throw new Error(`Invalid mobile screen registry:\n${errors.join("\n")}`);
  }
}
