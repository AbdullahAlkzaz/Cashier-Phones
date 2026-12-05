import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import {
  api,
  clearAuthTokens,
  clearOwnerToken,
  getSessionToken,
  setOwnerToken,
  setSessionToken,
} from "./api";
import { pairDevice, type PairDeviceInput } from "./pairDevice";

export interface Me {
  user: { id: number; name: string; role: string } | null;
  device: { id: number; name: string; kind: string } | null;
  permissions: string[];
  is_owner: boolean;
  auto_lock_minutes: number;
}

interface AuthValue {
  status: "loading" | "ready";
  me: Me | null;
  pairingNeeded: boolean;
  locked: boolean;
  refresh: () => Promise<void>;
  login: (secret: string) => Promise<void>;
  pair: (input: PairDeviceInput) => Promise<void>;
  lock: () => Promise<void>;
  unlock: (secret: string) => Promise<void>;
  logout: () => Promise<void>;
}

const AuthContext = createContext<AuthValue | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [status, setStatus] = useState<AuthValue["status"]>("loading");
  const [me, setMe] = useState<Me | null>(null);
  const [pairingNeeded, setPairingNeeded] = useState(false);
  const [locked, setLocked] = useState(false);

  const refresh = useCallback(async () => {
    try {
      const nextMe = await api<Me>("/auth/me");
      setMe(nextMe);
      setPairingNeeded(!nextMe.device);
      if (!nextMe.user && getSessionToken()) clearAuthTokens();
    } catch {
      setMe(null);
    } finally {
      setStatus("ready");
    }
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  const login = useCallback(
    async (secret: string) => {
      const result = await api<{
        session_token: string;
        owner_token?: string;
      }>("/auth/login", {
        method: "POST",
        body: { secret },
      });
      setSessionToken(result.session_token);
      if (result.owner_token) setOwnerToken(result.owner_token);
      else clearOwnerToken();
      setLocked(false);
      await refresh();
    },
    [refresh],
  );

  const pair = useCallback(
    async (input: PairDeviceInput) => {
      await pairDevice(input);
      await refresh();
    },
    [refresh],
  );

  const lock = useCallback(async () => {
    if (!getSessionToken()) return;
    try {
      await api("/auth/lock", { method: "POST" });
    } catch {
      // An already locked session still shows the lock screen.
    }
    setLocked(true);
  }, []);

  const unlock = useCallback(async (secret: string) => {
    await api("/auth/unlock", { method: "POST", body: { secret } });
    setLocked(false);
  }, []);

  const logout = useCallback(async () => {
    try {
      if (getSessionToken()) await api("/auth/logout", { method: "POST" });
    } catch {
      // Local logout must succeed even if the server is unreachable.
    }
    clearAuthTokens();
    setLocked(false);
    await refresh();
  }, [refresh]);

  const lockRef = useRef(lock);
  lockRef.current = lock;
  useEffect(() => {
    if (!me?.user || locked || !me.auto_lock_minutes) return;
    const limit = me.auto_lock_minutes * 60_000;
    let last = Date.now();
    const touch = () => {
      last = Date.now();
    };
    const events = ["pointerdown", "keydown", "wheel", "touchstart"];
    events.forEach((event) => window.addEventListener(event, touch, { passive: true }));
    const timer = setInterval(() => {
      if (Date.now() - last >= limit) void lockRef.current();
    }, 1000);
    return () => {
      events.forEach((event) => window.removeEventListener(event, touch));
      clearInterval(timer);
    };
  }, [me?.user?.id, me?.auto_lock_minutes, locked]);

  return (
    <AuthContext.Provider
      value={{
        status,
        me,
        pairingNeeded,
        locked,
        refresh,
        login,
        pair,
        lock,
        unlock,
        logout,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

/** For components that can also be rendered standalone in tests. */
export function useOptionalAuth(): AuthValue | null {
  return useContext(AuthContext);
}

export function useAuth(): AuthValue {
  const value = useContext(AuthContext);
  if (!value) throw new Error("useAuth must be used inside AuthProvider");
  return value;
}
