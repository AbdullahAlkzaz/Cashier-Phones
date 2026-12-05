import NetInfo from "@react-native-community/netinfo";
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from "react";
import {
  activeBaseUrl,
  refreshConnection,
  saveConnectionUrls,
  type ConnectionMode,
  type ConnectionUrls,
  type FetchLike,
} from "../lib/connection";
import { secureStore } from "../lib/storage";

const fetcher: FetchLike = (url, init) => globalThis.fetch(url, init);

interface ConnectionState {
  mode: ConnectionMode;
  urls: ConnectionUrls;
}

interface ConnectionValue extends ConnectionState {
  status: "loading" | "ready";
  baseUrl?: string;
  refresh: () => Promise<ConnectionState>;
  setUrls: (urls: ConnectionUrls) => Promise<ConnectionState>;
}

const ConnectionContext = createContext<ConnectionValue | null>(null);

export function ConnectionProvider({ children }: { children: ReactNode }) {
  const [status, setStatus] = useState<ConnectionValue["status"]>("loading");
  const [mode, setMode] = useState<ConnectionMode>("none");
  const [urls, setCurrentUrls] = useState<ConnectionUrls>({ lan: "" });

  const apply = useCallback((next: ConnectionState): ConnectionState => {
    setMode(next.mode);
    setCurrentUrls(next.urls);
    setStatus("ready");
    return next;
  }, []);

  const refresh = useCallback(
    () => refreshConnection(secureStore, fetcher).then(apply),
    [apply],
  );

  const setUrls = useCallback(
    (input: ConnectionUrls) => saveConnectionUrls(secureStore, input).then(refresh),
    [refresh],
  );

  useEffect(() => {
    let active = true;
    void refresh();
    const unsubscribe = NetInfo.addEventListener((state) => {
      if (active && state.isConnected !== undefined) void refresh();
    });
    return () => {
      active = false;
      unsubscribe();
    };
  }, [refresh]);

  const value = useMemo<ConnectionValue>(
    () => ({
      status,
      mode,
      urls,
      baseUrl: activeBaseUrl(mode, urls),
      refresh,
      setUrls,
    }),
    [status, mode, urls, refresh, setUrls],
  );

  return (
    <ConnectionContext.Provider value={value}>
      {children}
    </ConnectionContext.Provider>
  );
}

export function useConnection(): ConnectionValue {
  const value = useContext(ConnectionContext);
  if (!value) throw new Error("useConnection must be used inside ConnectionProvider");
  return value;
}
