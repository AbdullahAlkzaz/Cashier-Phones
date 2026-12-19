import { createContext, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import type { QuickActionOverride, RegisteredQuickAction } from "./quickActionResolver";

type Ctx = {
  override: QuickActionOverride;
  setOverride: (next: QuickActionOverride) => void;
};

const QuickActionContext = createContext<Ctx | null>(null);

export function QuickActionProvider({ children }: { children: ReactNode }) {
  const [override, setOverride] = useState<QuickActionOverride>({ kind: "default" });
  const value = useMemo(() => ({ override, setOverride }), [override]);
  return <QuickActionContext.Provider value={value}>{children}</QuickActionContext.Provider>;
}

export function useQuickActionOverride(): QuickActionOverride {
  return useContext(QuickActionContext)?.override ?? { kind: "default" };
}

/** Screen-level registration. `default` falls back to the static route map. */
export function useRegisterQuickAction(override: QuickActionOverride): void {
  const setOverride = useContext(QuickActionContext)?.setOverride ?? null;
  const onPressRef = useRef<(() => void) | null>(null);
  if (override.kind === "action") onPressRef.current = override.action.onPress;
  else onPressRef.current = null;

  const kind = override.kind;
  const key = override.kind === "action" ? override.action.key : "";
  const label = override.kind === "action" ? override.action.label : "";
  const icon = override.kind === "action" ? override.action.icon : "";

  useEffect(() => {
    if (!setOverride) return;
    if (kind === "default") {
      setOverride({ kind: "default" });
      return () => setOverride({ kind: "default" });
    }
    if (kind === "hidden") {
      setOverride({ kind: "hidden" });
      return () => setOverride({ kind: "default" });
    }
    const action: RegisteredQuickAction = {
      key,
      label,
      icon,
      onPress: () => onPressRef.current?.(),
    };
    setOverride({ kind: "action", action });
    return () => setOverride({ kind: "default" });
  }, [setOverride, kind, key, label, icon]);
}
