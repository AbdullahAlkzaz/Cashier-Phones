import { verifyServer } from "./identity";
import { normalizeTailscaleBaseUrl } from "./tailscale";
import { timeoutsFor, type CandidateKind } from "./connectionPolicy";
import type { LanDiscoverer } from "./lanDiscovery";

export type ConnectionMode = "lan" | "tailscale" | "remote" | "none";

/** Same key as STORAGE_KEYS.deviceToken; repeated here so this file stays free of native imports. */
const DEVICE_TOKEN_KEY = "cashier.secret.deviceToken";

export interface ConnectionUrls {
  lan: string;
  tailscale?: string;
  remote?: string;
}

export interface KeyValueStore {
  getItem(key: string): Promise<string | null>;
  setItem(key: string, value: string): Promise<void>;
  removeItem?(key: string): Promise<void>;
}

export interface FetchResponseLike {
  ok: boolean;
  status: number;
  json(): Promise<unknown>;
}

export type FetchLike = (
  url: string,
  init?: RequestInit,
) => Promise<FetchResponseLike>;

export const CONNECTION_KEYS = {
  lan: "cashier.connection.lan",
  tailscale: "cashier.connection.tailscale",
  remote: "cashier.connection.remote",
  mode: "cashier.connection.mode",
} as const;

export function normalizeBaseUrl(input: string, kind: "lan" | "remote" | "tailscale"): string {
  const value = input.trim().replace(/\/+$/, "");
  if (!value) return "";
  if (kind === "tailscale") return normalizeTailscaleBaseUrl(value);
  const match = /^(https?):\/\/([^\s/?#]+)(?:\/[^\s]*)?$/.exec(value);
  if (!match) throw new Error("أدخل رابطًا صحيحًا يبدأ ب http أو https");
  const protocol = match[1];
  if (kind === "lan" && protocol !== "http")
    throw new Error("رابط الشبكة المحلية يجب أن يبدأ ب http://");
  if (kind === "remote" && protocol !== "https")
    throw new Error("رابط الوصول البعيد يجب أن يبدأ ب https://");
  return value;
}

export async function loadConnectionUrls(store: KeyValueStore): Promise<ConnectionUrls> {
  const lan = await store.getItem(CONNECTION_KEYS.lan);
  const tailscale = await store.getItem(CONNECTION_KEYS.tailscale);
  const remote = await store.getItem(CONNECTION_KEYS.remote);
  const out: ConnectionUrls = { lan: lan ? normalizeBaseUrl(lan, "lan") : "" };
  if (tailscale) {
    try { out.tailscale = normalizeBaseUrl(tailscale, "tailscale"); } catch { /* ignore invalid stored value */ }
  }
  if (remote) out.remote = normalizeBaseUrl(remote, "remote");
  return out;
}

export async function saveConnectionUrls(
  store: KeyValueStore,
  urls: ConnectionUrls,
): Promise<ConnectionUrls> {
  const saved: ConnectionUrls = {
    lan: normalizeBaseUrl(urls.lan, "lan"),
    ...(urls.tailscale ? { tailscale: normalizeBaseUrl(urls.tailscale, "tailscale") } : {}),
    ...(urls.remote ? { remote: normalizeBaseUrl(urls.remote, "remote") } : {}),
  };
  await store.setItem(CONNECTION_KEYS.lan, saved.lan);
  if (saved.tailscale) await store.setItem(CONNECTION_KEYS.tailscale, saved.tailscale);
  else await store.removeItem?.(CONNECTION_KEYS.tailscale);
  if (saved.remote) await store.setItem(CONNECTION_KEYS.remote, saved.remote);
  else await store.removeItem?.(CONNECTION_KEYS.remote);
  return saved;
}

export function activeBaseUrl(
  mode: ConnectionMode,
  urls: ConnectionUrls,
): string | undefined {
  if (mode === "lan") return urls.lan || undefined;
  if (mode === "tailscale") return urls.tailscale || undefined;
  if (mode === "remote") return urls.remote || undefined;
  return undefined;
}

export async function healthOk(
  fetcher: FetchLike,
  baseUrl: string,
  timeoutMs: number,
): Promise<boolean> {
  if (!baseUrl) return false;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetcher(`${baseUrl}/api/v1/health`, {
      method: "GET",
      signal: controller.signal,
    });
    if (!response.ok) return false;
    let payload: unknown;
    try {
      payload = await response.json();
    } catch {
      return false;
    }
    return (
      typeof payload === "object" &&
      payload !== null &&
      (payload as { ok?: unknown }).ok === true
    );
  } catch {
    return false;
  } finally {
    clearTimeout(timer);
  }
}

/** LAN first; then Tailscale (owner-only remote); then public HTTPS remote. */
export async function selectConnection(
  fetcher: FetchLike,
  urls: ConnectionUrls,
  timeoutMs = 1000,
  deviceToken?: string,
  timeouts?: Partial<Record<CandidateKind, { healthMs: number; verifyMs: number }>>,
): Promise<ConnectionMode> {
  void timeoutMs; // legacy arg; per-candidate timeouts come from connectionPolicy
  // A paired phone accepts a URL only after the server proves it knows this device.
  const usable = async (url: string, kind: CandidateKind) => {
    const t = timeouts?.[kind] ?? timeoutsFor(kind);
    return (await healthOk(fetcher, url, t.healthMs)) &&
      (!deviceToken || (await verifyServer(fetcher, url, deviceToken, t.verifyMs)));
  };
  if (await usable(urls.lan, "lan")) return "lan";
  if (urls.tailscale && (await usable(urls.tailscale, "tailscale"))) return "tailscale";
  if (urls.remote && (await usable(urls.remote, "remote"))) return "remote";
  return "none";
}

type CheckResult = { mode: ConnectionMode; urls: ConnectionUrls };

/** Registered by the app at startup; keeps this file free of native imports. */
let discoverer: LanDiscoverer | undefined;

export function setLanDiscoverer(next: LanDiscoverer | undefined): void {
  discoverer = next;
}

export interface RefreshOptions {
  /** User-initiated: do not skip the automatic-scan cooldown. */
  force?: boolean;
}

/** Result of the latest check in this app run; the stored mode alone is never trusted. */
let last: CheckResult | undefined;
let pending: Promise<CheckResult> | undefined;

export function refreshConnection(
  store: KeyValueStore,
  fetcher: FetchLike,
  timeoutMs = 1000,
  options: RefreshOptions = {},
): Promise<CheckResult> {
  last = undefined;
  const run: Promise<CheckResult> = checkConnection(store, fetcher, timeoutMs, options).then(
    (result) => {
      // An older check that finishes late must not override a newer one.
      if (pending === run) {
        last = result;
        pending = undefined;
      }
      return result;
    },
    (error: unknown) => {
      if (pending === run) pending = undefined;
      throw error;
    },
  );
  pending = run;
  return run;
}

async function settled(): Promise<void> {
  while (pending) await pending.catch(() => undefined);
}

/** The only base URL requests may use: waits for a running check, or starts one. */
export async function verifiedBaseUrl(
  store: KeyValueStore,
  fetcher: FetchLike,
): Promise<string | undefined> {
  await settled();
  if (!last || last.mode === "none") {
    await refreshConnection(store, fetcher);
    await settled();
  }
  return last ? activeBaseUrl(last.mode, last.urls) : undefined;
}

async function checkConnection(
  store: KeyValueStore,
  fetcher: FetchLike,
  timeoutMs = 1000,
  options: RefreshOptions = {},
): Promise<{ mode: ConnectionMode; urls: ConnectionUrls }> {
  let urls = await loadConnectionUrls(store);
  const token = (await store.getItem(DEVICE_TOKEN_KEY)) ?? undefined;
  let mode: ConnectionMode;
  if (!discoverer || !token) {
    mode = await selectConnection(fetcher, urls, timeoutMs, token);
  } else {
    // Saved LAN address first; it is the common case and costs one request.
    mode = await selectConnection(fetcher, { lan: urls.lan }, timeoutMs, token);
    if (mode !== "lan") {
      // The router or IP changed: look for the server on this network while the
      // remote candidates are probed in parallel, so away-from-shop use is not slowed.
      const [found, fallback] = await Promise.all([
        discoverer({ lastUrl: urls.lan, deviceToken: token, force: options.force }).catch(
          () => undefined,
        ),
        selectConnection(fetcher, { ...urls, lan: "" }, timeoutMs, token),
      ]);
      if (found) {
        urls = await saveConnectionUrls(store, { ...urls, lan: found });
        mode = "lan";
      } else {
        mode = fallback;
      }
    }
  }
  await store.setItem(CONNECTION_KEYS.mode, mode);
  return { mode, urls };
}

export async function loadConnectionMode(
  store: KeyValueStore,
): Promise<ConnectionMode> {
  const value = await store.getItem(CONNECTION_KEYS.mode);
  return value === "lan" || value === "tailscale" || value === "remote" || value === "none"
    ? value
    : "none";
}

/**
 * Merge tailscale_url from a VERIFIED server response (LAN only).
 * - successful response with tailscale_url => save normalized value
 * - successful response without tailscale_url => confirmed absent => clear stored tailscale
 * - failed request => caller must NOT call this (keeps existing value)
 */
export async function mergeTailscaleUrlFromConnectionInfo(
  store: KeyValueStore,
  tailscaleUrl: string | undefined,
): Promise<ConnectionUrls> {
  const current = await loadConnectionUrls(store);
  if (!tailscaleUrl) {
    if (!current.tailscale) return current;
    const next: ConnectionUrls = { lan: current.lan, ...(current.remote ? { remote: current.remote } : {}) };
    return saveConnectionUrls(store, next);
  }
  try {
    const normalized = normalizeBaseUrl(tailscaleUrl, "tailscale");
    if (current.tailscale === normalized) return current;
    return saveConnectionUrls(store, { ...current, tailscale: normalized });
  } catch {
    return current;
  }
}
