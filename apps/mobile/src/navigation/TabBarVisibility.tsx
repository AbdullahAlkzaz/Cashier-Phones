import { createContext, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import { createHoldCounter } from "./tabBarHolds";

interface Value {
  hidden: boolean;
  fabHidden: boolean;
  hold: () => () => void;
  holdFab: () => () => void;
}

const TabBarVisibilityContext = createContext<Value | null>(null);

export function TabBarVisibilityProvider({ children }: { children: ReactNode }) {
  const [count, setCount] = useState(0);
  const [fabCount, setFabCount] = useState(0);
  const hold = useMemo(() => createHoldCounter(setCount).hold, []);
  const holdFab = useMemo(() => createHoldCounter(setFabCount).hold, []);
  const value = useMemo<Value>(
    () => ({ hidden: count > 0, fabHidden: fabCount > 0, hold, holdFab }),
    [count, fabCount, hold, holdFab],
  );
  return <TabBarVisibilityContext.Provider value={value}>{children}</TabBarVisibilityContext.Provider>;
}

/** Call from a form, details or invoice screen: the bottom bar and "+" are hidden while it is open. */
export function useHideTabBar(active: boolean = true): void {
  const hold = useContext(TabBarVisibilityContext)?.hold ?? null;
  useEffect(() => {
    if (!hold || !active) return;
    return hold();
  }, [hold, active]);
}

/** Hide only the center "+" FAB while keeping the tab bar visible. */
export function useHideFab(active: boolean = true): void {
  const holdFab = useContext(TabBarVisibilityContext)?.holdFab ?? null;
  useEffect(() => {
    if (!holdFab || !active) return;
    return holdFab();
  }, [holdFab, active]);
}

export function useTabBarHidden(): boolean {
  return useContext(TabBarVisibilityContext)?.hidden ?? false;
}

export function useFabHidden(): boolean {
  return useContext(TabBarVisibilityContext)?.fabHidden ?? false;
}
