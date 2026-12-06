import { contextBridge, ipcRenderer } from "electron";
import {
  CHANNELS,
  type AuthState,
  type BridgeRequest,
  type BridgeResponse,
  type CashierBridge,
} from "../shared/bridge";

function argumentValue(name: string, fallback: string): string {
  const prefix = `--${name}=`;
  return process.argv.find((value) => value.startsWith(prefix))?.slice(prefix.length) ?? fallback;
}

const EMPTY: AuthState = { session: false, owner: false, device: false };

function toState(value: unknown): AuthState {
  const v = (value ?? {}) as Partial<AuthState>;
  return { session: v.session === true, owner: v.owner === true, device: v.device === true };
}

let authState: AuthState = EMPTY;
try {
  authState = toState(ipcRenderer.sendSync(CHANNELS.authStateSync));
} catch {
  authState = EMPTY;
}
const listeners = new Set<(state: AuthState) => void>();
ipcRenderer.on(CHANNELS.authStateEvent, (_event, next: unknown) => {
  authState = toState(next);
  for (const listener of listeners) {
    try {
      listener({ ...authState });
    } catch {
      /* a failing listener must not break the others */
    }
  }
});

const KINDS = ["json", "form", "blob"];
function looksLikeRequest(value: unknown): value is BridgeRequest {
  if (typeof value !== "object" || value === null) return false;
  const r = value as Record<string, unknown>;
  return (
    typeof r.id === "string" &&
    r.id.length <= 64 &&
    typeof r.kind === "string" &&
    KINDS.includes(r.kind) &&
    typeof r.path === "string"
  );
}

const invalid: BridgeResponse = { ok: false, status: 0, error: { code: "INVALID_REQUEST" } };

// Minimal, fixed surface. No Node APIs, no generic IPC, and no secrets.
const bridge: CashierBridge = {
  apiBase: argumentValue("cashier-api", process.env.CASHIER_API ?? "http://127.0.0.1:4800"),
  deviceName: process.env.CASHIER_DEVICE_NAME ?? "كاشير",
  request: (request) =>
    looksLikeRequest(request)
      ? (ipcRenderer.invoke(CHANNELS.request, request) as Promise<BridgeResponse>)
      : Promise.resolve(invalid),
  cancel: (id) => {
    if (typeof id === "string") ipcRenderer.send(CHANNELS.cancel, id);
  },
  setServerAddress: async (address) => {
    if (typeof address === "string") await ipcRenderer.invoke(CHANNELS.setServerAddress, address);
  },
  clearOwner: async () => {
    await ipcRenderer.invoke(CHANNELS.clearOwner);
  },
  clearAuth: async () => {
    await ipcRenderer.invoke(CHANNELS.clearAuth);
  },
  getAuthState: () => ({ ...authState }),
  onAuthState: (listener) => {
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
    };
  },
};

contextBridge.exposeInMainWorld("cashier", bridge);
