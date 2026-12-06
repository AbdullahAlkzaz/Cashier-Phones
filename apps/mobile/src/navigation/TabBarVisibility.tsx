import { createContext, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import { createHoldCounter } from "./tabBarHolds";

interface Value {
  hidden: boolean;
  hold: () => () => void;
}

const TabBarVisibilityContext = createContext<Value | null>(null);

export function TabBarVisibilityProvider({ children }: { children: ReactNode }) {
  const [count, setCount] = useState(0);
  const value = useMemo<Value>(() => {
    const counter = createHoldCounter(setCount);
    return { hidden: count > 0, hold: counter.hold };
    // The counter must survive re-renders, so it is created once below.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  return (
    <TabBarVisibilityContext.Provider value={{ ...value, hidden: count > 0 }}>
      {children}
    </TabBarVisibilityContext.Provider>
  );
}

/** Call from a form, details or invoice screen: the bottom bar and "+" are hidden while it is open. */
export function useHideTabBar(active: boolean = true): void {
  const hold = useContext(TabBarVisibilityContext)?.hold ?? null;
  useEffect(() => {
    if (!hold || !active) return;
    return hold();
  }, [hold, active]);
}

export function useTabBarHidden(): boolean {
  return useContext(TabBarVisibilityContext)?.hidden ?? false;
}
