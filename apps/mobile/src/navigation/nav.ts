import { can as hasPermission } from "@cashier/shared";
import type { MobileScreenDef } from "./screens";

export const MAX_VISIBLE_TABS = 4;
export const MORE_ROUTE = "__more__";

export interface TabLayout {
  tabs: MobileScreenDef[];
  more: MobileScreenDef[];
}

export function canAccessScreen(
  screen: MobileScreenDef,
  permissions: Iterable<string>,
  isOwner: boolean,
): boolean {
  if (screen.public) return true;
  if (isOwner) return true;
  if (screen.permissions.length === 0) return true;
  return screen.permissions.every((permission) => hasPermission(permissions, permission));
}

export function visibleScreens(
  screens: readonly MobileScreenDef[],
  permissions: Iterable<string>,
  isOwner: boolean,
): MobileScreenDef[] {
  return screens.filter((screen) => canAccessScreen(screen, permissions, isOwner));
}

export function tabLayout(screens: readonly MobileScreenDef[]): TabLayout {
  if (screens.length <= MAX_VISIBLE_TABS) return { tabs: [...screens], more: [] };
  return {
    tabs: screens.slice(0, MAX_VISIBLE_TABS - 1),
    more: screens.slice(MAX_VISIBLE_TABS - 1),
  };
}

export function resolveScreen(
  route: string,
  screens: readonly MobileScreenDef[],
): MobileScreenDef | undefined {
  return screens.find((screen) => screen.route === route);
}

export function firstAccessibleRoute(
  screens: readonly MobileScreenDef[],
  permissions: Iterable<string>,
  isOwner: boolean,
): string | null {
  const visible = visibleScreens(screens, permissions, isOwner);
  return visible[0]?.route ?? null;
}
