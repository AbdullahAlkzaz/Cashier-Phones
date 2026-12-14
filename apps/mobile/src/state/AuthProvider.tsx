import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from "react";
import type { PairLink } from "@cashier/shared";
import {
  ApiError,
  api,
  buildHeaders,
  pairBody,
  request,
  type LoginResponse,
  type Me,
  type PairResult,
  type Secrets,
} from "../lib/api";
import { loadConnectionMode, loadConnectionUrls, mergeTailscaleUrlFromConnectionInfo, saveConnectionUrls } from "../lib/connection";
import { FORBIDDEN_SCREEN_MESSAGE, mapApiError, type ApiErrorView } from "../lib/errors";
import { pairFromScannedLink } from "../lib/pairingFlow";
import {
  clearPairing,
  clearSession,
  getSecrets,
  savePairing,
  secureStore,
  setAccessKey,
  setSessionToken,
} from "../lib/storage";
import { clearCache, setCacheScope } from "../lib/memoryCache";
import {
  DEVICE_TOKEN_REREAD_DELAY_MS,
  NO_CONNECTION_RETRY_MESSAGE,
  classifyRefreshAuthFailure,
  shouldSuppressTransientRemoteError,
} from "../lib/connectionPolicy";
import {
  REMOTE_UNREACHABLE_MESSAGE,
  diagnosticForMode,
  isRemoteConnectionMode,
  remoteFailureMessage,
  toRemoteDiagnostic,
  unifyRemoteView,
  type RemoteDiagnostic,
} from "../lib/remoteDiagnostic";
import { useConnection } from "./ConnectionProvider";

export const DEFAULT_DEVICE_NAME = "جوال";

export interface ManualPairInput {
  serverUrl: string;
  code: string;
}

interface AuthValue {
  status: "loading" | "ready";
  me: Me | null;
  pairingNeeded: boolean;
  startupError: string | null;
  forbiddenMessage: string | null;
  remoteOwnerOnlyMessage: string | null;
  /** Dev-only tailscale/remote diagnostics: {stage, code, status}. Never shown in release. */
  diagnostic: RemoteDiagnostic | null;
  clearForbidden: () => void;
  clearRemoteOwnerOnly: () => void;
  refresh: () => Promise<void>;
  pairManual: (input: ManualPairInput) => Promise<void>;
  pairScanned: (link: PairLink) => Promise<void>;
  login: (secret: string) => Promise<LoginResponse>;
  logout: () => Promise<void>;
  forgetDevice: () => Promise<void>;
  handleError: (error: unknown) => Promise<ApiErrorView>;
}

const AuthContext = createContext<AuthValue | null>(null);

async function postPairAtBaseUrl(
  baseUrl: string,
  code: string,
): Promise<PairResult> {
  const secrets: Secrets = {
    accessKey: "",
    deviceToken: "",
    deviceName: DEFAULT_DEVICE_NAME,
  };
  let res: Response;
  try {
    res = await fetch(`${baseUrl.replace(/\/+$/, "")}/api/v1/devices/pair`, {
      method: "POST",
      headers: buildHeaders(secrets, {}, true),
      body: JSON.stringify(pairBody({ code, name: DEFAULT_DEVICE_NAME })),
    });
  } catch {
    throw new ApiError(
      0,
      "NO_CONNECTION",
      "تعذر الاتصال بالخادم. تحقق من اتصال الواي فاي.",
    );
  }
  let payload: unknown;
  try {
    payload = await res.json();
  } catch {
    payload = undefined;
  }
  if (!res.ok) {
    const body =
      payload && typeof payload === "object"
        ? (payload as Record<string, unknown>)
        : {};
    throw new ApiError(
      res.status,
      typeof body.code === "string" ? body.code : "UNKNOWN",
      typeof body.message_ar === "string"
        ? body.message_ar
        : "تعذر ربط الجهاز. حاول مرة أخرى.",
      body.details && typeof body.details === "object" && !Array.isArray(body.details)
        ? (body.details as Record<string, unknown>)
        : undefined,
    );
  }
  return payload as PairResult;
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const connection = useConnection();
  const [status, setStatus] = useState<AuthValue["status"]>("loading");
  const [me, _setMe] = useState<Me | null>(null);
  const setMe = useCallback((next: Me | null) => {
    setCacheScope(next?.user?.id ? `user:${next.user.id}` : "anon");
    _setMe(next);
  }, []);
  const [pairingNeeded, setPairingNeeded] = useState(true);
  const [startupError, setStartupError] = useState<string | null>(null);
  const [forbiddenMessage, setForbiddenMessage] = useState<string | null>(null);
  const [remoteOwnerOnlyMessage, setRemoteOwnerOnlyMessage] = useState<string | null>(null);
  const [diagnostic, setDiagnostic] = useState<RemoteDiagnostic | null>(null);

  const handleError = useCallback(async (error: unknown): Promise<ApiErrorView> => {
    const view = mapApiError(error);
    const mode = await loadConnectionMode(secureStore);
    // Tailscale/remote: one generic message for every server code; the code stays dev-only.
    const message = isRemoteConnectionMode(mode) ? remoteFailureMessage(error) : view.message;
    // Tailscale/remote: suppress only unconfirmed/transient errors. SESSION_INVALID is confirmed => clear session only.
    if (shouldSuppressTransientRemoteError(mode, error)) {
      if (view.action === "clearSession" || view.action === "pairing" || view.action === "reenterKey") {
        return {
          message: isRemoteConnectionMode(mode) ? remoteFailureMessage(error) : NO_CONNECTION_RETRY_MESSAGE,
          action: "none",
        };
      }
    }
    if (view.message === FORBIDDEN_SCREEN_MESSAGE) {
      setForbiddenMessage(FORBIDDEN_SCREEN_MESSAGE);
    }
    if (view.action === "remoteOwnerOnly") {
      setRemoteOwnerOnlyMessage(view.message);
    }
    if (view.action === "clearSession") {
      await clearSession();
      setMe(null);
      setPairingNeeded(false);
      setStartupError(message);
    }
    if (view.action === "pairing" || view.action === "reenterKey") {
      setMe(null);
      setPairingNeeded(true);
      setStartupError(message);
    }
    return unifyRemoteView(mode, view, error);
  }, []);

  const clearForbidden = useCallback(() => setForbiddenMessage(null), []);
  const clearRemoteOwnerOnly = useCallback(() => setRemoteOwnerOnlyMessage(null), []);

  const refresh = useCallback(async () => {
    setStartupError(null);
    let secrets = await getSecrets();
    if (!secrets.deviceToken) {
      await new Promise((r) => setTimeout(r, DEVICE_TOKEN_REREAD_DELAY_MS));
      secrets = await getSecrets();
    }
    if (!secrets.deviceToken) {
      setMe(null);
      setPairingNeeded(true);
      return;
    }
    const mode = await loadConnectionMode(secureStore);
    if (mode === "none") {
      setMe(null);
      setPairingNeeded(false);
      const urls = connection.urls;
      const hasRemote = Boolean(urls.remote || urls.tailscale);
      setDiagnostic(hasRemote ? toRemoteDiagnostic("select", undefined) : null);
      setStartupError(
        hasRemote
          ? REMOTE_UNREACHABLE_MESSAGE
          : "لا يوجد اتصال بالخادم. تحقق من اتصال الواي فاي",
      );
      return;
    }
    try {
      const nextMe = await api.me();
      setMe(nextMe);
      setDiagnostic(null);
      setPairingNeeded(!nextMe.device);
      if (!nextMe.user && secrets.sessionToken) await clearSession();
      // LAN only: update tailscale_url from verified server response. Do not clear on transient failure.
      if (mode === "lan") {
        try {
          const info = await request<{ tailscale_url?: string }>("/connection-info");
          await mergeTailscaleUrlFromConnectionInfo(secureStore, info.tailscale_url);
        } catch {
          // transient / not confirmed => keep existing tailscale_url
        }
      }
    } catch (error) {
      // Tailscale/remote: suppress only unconfirmed/transient errors. SESSION_INVALID is confirmed => clear session only.
      const failure = classifyRefreshAuthFailure(mode, error);
      setDiagnostic(diagnosticForMode(mode, "me", error));
      if (failure.kind === "transient") {
        setMe(null);
        setPairingNeeded(false);
        setStartupError(
          isRemoteConnectionMode(mode) ? remoteFailureMessage(error) : failure.message,
        );
        return;
      }
      const view = await handleError(error);
      setMe(null);
      setStartupError(isRemoteConnectionMode(mode) ? remoteFailureMessage(error) : view.message);
    }
  }, [connection.urls, handleError]);

  useEffect(() => {
    if (connection.status !== "ready") return;
    let active = true;
    void refresh().finally(() => {
      if (active) setStatus("ready");
    });
    return () => {
      active = false;
    };
  }, [connection.mode, connection.status, refresh]);

  async function persistPairResult(result: PairResult): Promise<void> {
    clearCache();
    await savePairing({
      accessKey: "",
      deviceToken: result.token,
      deviceName: DEFAULT_DEVICE_NAME,
      server: result.server,
    });
    const prev = await loadConnectionUrls(secureStore);
    await saveConnectionUrls(secureStore, {
      lan: result.server.lan_url || "",
      ...(prev.tailscale ? { tailscale: prev.tailscale } : {}),
      ...(result.server.remote_url ? { remote: result.server.remote_url } : {}),
    });
    await connection.refresh();
    await refresh();
  }

  const pairManual = useCallback(
    async (input: ManualPairInput) => {
      const result = await postPairAtBaseUrl(input.serverUrl, input.code);
      await persistPairResult(result);
    },
    [connection, refresh],
  );

  const pairScanned = useCallback(
    async (link: PairLink) => {
      const result = await pairFromScannedLink(
        {
          fetcher: (url, init) => globalThis.fetch(url, init),
          pair: postPairAtBaseUrl,
        },
        link,
      );
      await persistPairResult(result);
    },
    [connection, refresh],
  );

  const login = useCallback(
    async (secret: string) => {
      let result: LoginResponse;
      try {
        result = await api.login(secret);
      } catch (error) {
        setDiagnostic(diagnosticForMode(await loadConnectionMode(secureStore), "login", error));
        throw error;
      }
      clearCache();
      await setSessionToken(result.session_token);
      await refresh();
      return result;
    },
    [refresh],
  );

  const logout = useCallback(async () => {
    try {
      if ((await getSecrets()).sessionToken) await api.logout();
    } catch {
      // Local logout must still succeed when the server is unreachable.
    }
    await clearSession();
    clearCache();
    setRemoteOwnerOnlyMessage(null);
    await refresh();
  }, [refresh]);

  const forgetDevice = useCallback(async () => {
    await clearPairing();
    clearCache();
    await saveConnectionUrls(secureStore, { lan: "", remote: "" });
    await connection.refresh();
    setMe(null);
    setPairingNeeded(true);
    setStartupError(null);
    setRemoteOwnerOnlyMessage(null);
    setDiagnostic(null);
  }, [connection]);

  const value = useMemo<AuthValue>(
    () => ({
      status,
      me,
      pairingNeeded,
      startupError,
      forbiddenMessage,
      remoteOwnerOnlyMessage,
      diagnostic,
      clearForbidden,
      clearRemoteOwnerOnly,
      refresh,
      pairManual,
      pairScanned,
      login,
      logout,
      forgetDevice,
      handleError,
    }),
    [
      status,
      me,
      pairingNeeded,
      startupError,
      forbiddenMessage,
      remoteOwnerOnlyMessage,
      diagnostic,
      clearForbidden,
      clearRemoteOwnerOnly,
      refresh,
      pairManual,
      pairScanned,
      login,
      logout,
      forgetDevice,
      handleError,
    ],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthValue {
  const value = useContext(AuthContext);
  if (!value) throw new Error("useAuth must be used inside AuthProvider");
  return value;
}
