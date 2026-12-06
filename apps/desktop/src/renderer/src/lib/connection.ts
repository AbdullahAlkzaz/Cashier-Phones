/**
 * Desktop connection settings. The paired server address is stored in the
 * renderer so a repair PC can connect without launch-time environment variables.
 * Nothing here ever reads or exposes the LAN key.
 */

export interface ServerInfo {
  server_id: string;
  name: string;
  lan_url: string;
  remote_url: string;
}

export const CONNECTION_KEYS = {
  address: "cashier.server.address",
  server: "cashier.server.info",
} as const;

const FALLBACK_API_BASE = "http://127.0.0.1:4800";

function read(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}
function write(key: string, value: string): void {
  try {
    localStorage.setItem(key, value);
  } catch {
    /* storage disabled — the in-memory address still works for this session */
  }
}

import { normalizeServerAddress } from "@cashier/shared";
export { normalizeServerAddress };

function initialAddress(): string {
  const stored = read(CONNECTION_KEYS.address);
  if (stored) {
    try {
      return normalizeServerAddress(stored);
    } catch {
      /* fall through to the configured address */
    }
  }
  const fromWindow =
    typeof window === "undefined" ? undefined : window.cashier?.apiBase;
  return fromWindow?.trim()
    ? fromWindow.trim().replace(/\/+$/, "")
    : FALLBACK_API_BASE;
}

let apiBase = initialAddress();

/** Tells Electron Main which server to talk to; the address is not a secret. */
function syncServerAddress(address: string): void {
  try {
    const pending = typeof window === "undefined" ? undefined : window.cashier?.setServerAddress(address);
    pending?.catch(() => undefined);
  } catch {
    /* Main keeps its previous address */
  }
}
syncServerAddress(apiBase);

export const getApiBase = (): string => apiBase;

/** Persist first, then use: a wrong address can always be corrected on the same screen. */
export function setApiBase(address: string): string {
  const normalized = normalizeServerAddress(address);
  apiBase = normalized;
  write(CONNECTION_KEYS.address, normalized);
  syncServerAddress(normalized);
  return normalized;
}

export function saveServerInfo(info: ServerInfo): void {
  write(CONNECTION_KEYS.server, JSON.stringify(info));
}

export function loadServerInfo(): ServerInfo | null {
  const raw = read(CONNECTION_KEYS.server);
  if (!raw) return null;
  try {
    const value = JSON.parse(raw) as Partial<ServerInfo>;
    if (
      typeof value.server_id === "string" &&
      typeof value.name === "string" &&
      typeof value.lan_url === "string" &&
      typeof value.remote_url === "string"
    )
      return value as ServerInfo;
  } catch {
    /* ignore damaged JSON */
  }
  return null;
}
