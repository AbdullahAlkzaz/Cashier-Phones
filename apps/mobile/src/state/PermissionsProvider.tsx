import { can as hasPermission, isPermission } from "@cashier/shared";
import { createContext, useContext, useMemo, type ReactNode } from "react";
import type { Me } from "../lib/api";

export interface PermissionsValue {
  permissions: readonly string[];
  isOwner: boolean;
  can: (name: string) => boolean;
}

const PermissionsContext = createContext<PermissionsValue>({
  permissions: [],
  isOwner: false,
  can: () => false,
});

export function PermissionsProvider({
  me,
  children,
}: {
  me: Me;
  children: ReactNode;
}) {
  const value = useMemo<PermissionsValue>(() => {
    const permissions = me.permissions.filter(isPermission);
    const isOwner = Boolean(me.is_owner);
    return {
      permissions,
      isOwner,
      can: (name: string) => isOwner || hasPermission(permissions, name),
    };
  }, [me]);

  return (
    <PermissionsContext.Provider value={value}>
      {children}
    </PermissionsContext.Provider>
  );
}

export function usePermissions(): PermissionsValue {
  return useContext(PermissionsContext);
}
