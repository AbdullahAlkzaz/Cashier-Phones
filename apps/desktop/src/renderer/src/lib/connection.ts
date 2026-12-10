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

function normalizeMaybe(value: string | null | undefined): string | undefined {
  const trimmed = value?.trim();
  if (!trimmed) return undefined;
  try {
    return normalizeServerAddress(trimmed);
  } catch {
    return undefined;
  }
}

export type ConnectionMode = "embedded-host" | "paired-remote";

export function resolveApiBase(options: {
  embeddedBase?: string | null;
  storedAddress?: string | null;
  hasServerInfo: boolean;
  fallback?: string;
}): { address: string; mode: ConnectionMode; staleStoredAddress?: string } {
  const embedded = normalizeMaybe(options.embeddedBase);
  const stored = normalizeMaybe(options.storedAddress);
  const storedRaw = options.storedAddress?.trim() || undefined;
  const fallback = options.fallback ?? FALLBACK_API_BASE;

  // A paired server identity means this device connects to a remote server
  // (e.g. a repair PC paired to the cashier PC). Keep the stored address.
  if (options.hasServerInfo) {
    return {
      address: stored ?? embedded ?? fallback,
      mode: "paired-remote",
    };
  }

  // Embedded host (cashier PC running its own server): Main provides the
  // current server address. A stored address from an old LAN/Wi-Fi must not
  // override it, otherwise the UI keeps calling a dead address after a network
  // change. We still heal the stale key below without touching pairing data.
  if (embedded) {
    const stale = storedRaw !== undefined && stored !== embedded;
    return {
      address: embedded,
      mode: "embedded-host",
      ...(stale ? { staleStoredAddress: storedRaw } : {}),
    };
  }

  return {
    address: stored ?? fallback,
    mode: "embedded-host",
  };
}

function initialState(): { address: string; mode: ConnectionMode } {
  const stored = read(CONNECTION_KEYS.address);
  const hasServerInfo = loadServerInfo() !== null;
  const embeddedBase =
    typeof window === "undefined" ? undefined : window.cashier?.apiBase;
  const resolved = resolveApiBase({
    embeddedBase,
    storedAddress: stored,
    hasServerInfo,
  });

  // Self-heal a stale host address so future boots (and any code reading the
  // key directly) see the current embedded server address. Only this key is
  // rewritten; device token and server identity are never touched.
  if (resolved.staleStoredAddress) {
    write(CONNECTION_KEYS.address, resolved.address);
  }

  return { address: resolved.address, mode: resolved.mode };
}

const initial = initialState();
let apiBase = initial.address;
export const connectionMode: ConnectionMode = initial.mode;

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
