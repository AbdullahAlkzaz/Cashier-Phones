import { createContext, useContext, type ReactNode } from "react";

interface PermissionsValue {
  /** True only when a session was loaded from GET /auth/me. */
  enforced: boolean;
  isOwner: boolean;
  permissions: string[];
  can: (permission: string) => boolean;
}

/** Without a provider (standalone components/tests) nothing is hidden. */
const OPEN: PermissionsValue = {
  enforced: false,
  isOwner: false,
  permissions: [],
  can: () => true,
};
const PermissionsContext = createContext<PermissionsValue>(OPEN);

export function PermissionsProvider({
  permissions,
  isOwner,
  children,
}: {
  permissions: string[];
  isOwner: boolean;
  children: ReactNode;
}) {
  const value: PermissionsValue = {
    enforced: true,
    isOwner,
    permissions,
    can: (permission) => isOwner || permissions.includes(permission),
  };
  return (
    <PermissionsContext.Provider value={value}>
      {children}
    </PermissionsContext.Provider>
  );
}

export function usePermissions(): PermissionsValue {
  return useContext(PermissionsContext);
}

/** Hide tabs whose permission is missing; tabs without a rule stay visible. */
export function useVisibleTabs<T extends { key: string }>(
  tabs: T[],
  rules: Record<string, string>,
): T[] {
  const { can } = usePermissions();
  return tabs.filter((tab) => {
    const permission = rules[tab.key];
    return !permission || can(permission);
  });
}
