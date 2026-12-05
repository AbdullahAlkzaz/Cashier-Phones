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
    icon: "⌂",
    route: "dashboard",
    permissions: ["page.home"],
    placeholder: true,
  },
  {
    id: "search",
    title: "البحث",
    tabLabel: "البحث",
    icon: "⌕",
    route: "search",
    permissions: ["page.home"],
  },
  {
    id: "sales",
    title: "المبيعات",
    tabLabel: "المبيعات",
    icon: "₪",
    route: "sales",
    permissions: ["action.sale.create"],
  },
  {
    id: "repairs",
    title: "الصيانة",
    tabLabel: "الصيانة",
    icon: "⚒",
    route: "repairs",
    permissions: ["page.repairs"],
    placeholder: true,
  },
  {
    id: "inventory",
    title: "المخزون",
    tabLabel: "المخزون",
    icon: "▣",
    route: "inventory",
    permissions: ["page.inventory"],
    placeholder: true,
  },
  {
    id: "accounts",
    title: "الحسابات",
    tabLabel: "الحسابات",
    icon: "◔",
    route: "accounts",
    permissions: ["page.accounts"],
    placeholder: true,
  },
  {
    id: "purchases",
    title: "المشتريات",
    tabLabel: "المشتريات",
    icon: "▤",
    route: "purchases",
    permissions: ["page.purchases"],
    placeholder: true,
  },
  {
    id: "account",
    title: "حسابي",
    tabLabel: "حسابي",
    icon: "●",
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
