import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { usePermissions } from "../state/PermissionsProvider";
import { MOBILE_SCREENS, type MobileScreenDef } from "./screens";
import {
  canAccessScreen,
  firstAccessibleRoute,
  MORE_ROUTE,
  resolveScreen,
  tabLayout,
  visibleScreens,
  type TabLayout,
} from "./nav";

export type NavigationGuard = (nextRoute: string) => boolean | Promise<boolean>;

export interface NavigationValue {
  currentRoute: string;
  navigate: (route: string) => void;
  setGuard: (guard: NavigationGuard | null) => void;
  screens: readonly MobileScreenDef[];
  visible: MobileScreenDef[];
  layout: TabLayout;
  currentScreen: MobileScreenDef | undefined;
  canAccessCurrent: boolean;
  isMoreRoute: boolean;
}

const NavigationContext = createContext<NavigationValue | null>(null);

export function NavigationProvider({ children }: { children: ReactNode }) {
  const { can, isOwner, permissions } = usePermissions();
  const visible = useMemo(
    () => visibleScreens(MOBILE_SCREENS, permissions, isOwner),
    [permissions, isOwner],
  );
  const layout = useMemo(() => tabLayout(visible), [visible]);
  const [currentRoute, setCurrentRoute] = useState<string>(
    () => visible[0]?.route ?? "account",
  );
  const guardRef = useRef<NavigationGuard | null>(null);

  useEffect(() => {
    if (currentRoute === MORE_ROUTE) return;
    const current = resolveScreen(currentRoute, MOBILE_SCREENS);
    if (current) return;
    const fallback = firstAccessibleRoute(MOBILE_SCREENS, permissions, isOwner);
    if (fallback) setCurrentRoute(fallback);
  }, [currentRoute, permissions, isOwner]);

  const navigate = useCallback((route: string) => {
    if (route === currentRoute) return;
    const guard = guardRef.current;
    if (guard) {
      void Promise.resolve(guard(route)).then((allowed) => {
        if (allowed) setCurrentRoute(route);
      });
      return;
    }
    setCurrentRoute(route);
  }, [currentRoute]);

  const setGuard = useCallback((guard: NavigationGuard | null) => {
    guardRef.current = guard;
  }, []);

  const value = useMemo<NavigationValue>(() => {
    const currentScreen =
      currentRoute === MORE_ROUTE ? undefined : resolveScreen(currentRoute, MOBILE_SCREENS);
    const canAccessCurrent =
      currentRoute === MORE_ROUTE
        ? true
        : currentScreen
          ? canAccessScreen(currentScreen, permissions, isOwner)
          : false;
    return {
      currentRoute,
      navigate,
      setGuard,
      screens: MOBILE_SCREENS,
      visible,
      layout,
      currentScreen,
      canAccessCurrent,
      isMoreRoute: currentRoute === MORE_ROUTE,
    };
  }, [currentRoute, navigate, setGuard, visible, layout, permissions, isOwner]);

  // `can` is used indirectly via visible/layout dependencies; keep it in scope.
  void can;

  return (
    <NavigationContext.Provider value={value}>
      {children}
    </NavigationContext.Provider>
  );
}

export function useNavigation(): NavigationValue {
  const value = useContext(NavigationContext);
  if (!value) throw new Error("useNavigation must be used inside NavigationProvider");
  return value;
}
