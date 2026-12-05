import { can, type Permission } from "@cashier/shared";

export type HomeTab = "dashboard" | "search" | "repairs";

export const HOME_TABS: ReadonlyArray<{
  key: HomeTab;
  label: string;
  permission: Permission;
}> = [
  { key: "dashboard", label: "لوحة التحكم", permission: "page.home" },
  { key: "search", label: "البحث", permission: "page.home" },
  { key: "repairs", label: "الصيانة", permission: "page.repairs" },
];

/** Owner sessions receive the whole catalog from the server; staff use their explicit rows. */
export function visibleHomeTabs(
  permissions: Iterable<string>,
  isOwner = false,
): HomeTab[] {
  if (isOwner) return HOME_TABS.map((tab) => tab.key);
  return HOME_TABS.filter((tab) => can(permissions, tab.permission)).map(
    (tab) => tab.key,
  );
}
