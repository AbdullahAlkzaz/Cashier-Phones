export type ConnectionMode = "lan" | "remote" | "none";

export interface ConnectionUrls {
  lan: string;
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
  remote: "cashier.connection.remote",
  mode: "cashier.connection.mode",
} as const;

export function normalizeBaseUrl(input: string, kind: "lan" | "remote"): string {
  const value = input.trim().replace(/\/+$/, "");
  if (!value) return "";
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
  const remote = await store.getItem(CONNECTION_KEYS.remote);
  return {
    lan: lan ? normalizeBaseUrl(lan, "lan") : "",
    ...(remote ? { remote: normalizeBaseUrl(remote, "remote") } : {}),
  };
}

export async function saveConnectionUrls(
  store: KeyValueStore,
  urls: ConnectionUrls,
): Promise<ConnectionUrls> {
  const saved: ConnectionUrls = {
    lan: normalizeBaseUrl(urls.lan, "lan"),
    ...(urls.remote ? { remote: normalizeBaseUrl(urls.remote, "remote") } : {}),
  };
  await store.setItem(CONNECTION_KEYS.lan, saved.lan);
  if (saved.remote) await store.setItem(CONNECTION_KEYS.remote, saved.remote);
  else await store.removeItem?.(CONNECTION_KEYS.remote);
  return saved;
}

export function activeBaseUrl(
  mode: ConnectionMode,
  urls: ConnectionUrls,
): string | undefined {
  if (mode === "lan") return urls.lan || undefined;
  if (mode === "remote") return urls.remote || undefined;
  return undefined;
}

async function healthOk(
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

/** LAN first; a ~1s failure falls back to the HTTPS tunnel. */
export async function selectConnection(
  fetcher: FetchLike,
  urls: ConnectionUrls,
  timeoutMs = 1000,
): Promise<ConnectionMode> {
  if (await healthOk(fetcher, urls.lan, timeoutMs)) return "lan";
  if (urls.remote && (await healthOk(fetcher, urls.remote, timeoutMs)))
    return "remote";
  return "none";
}

export async function refreshConnection(
  store: KeyValueStore,
  fetcher: FetchLike,
  timeoutMs = 1000,
): Promise<{ mode: ConnectionMode; urls: ConnectionUrls }> {
  const urls = await loadConnectionUrls(store);
  const mode = await selectConnection(fetcher, urls, timeoutMs);
  await store.setItem(CONNECTION_KEYS.mode, mode);
  return { mode, urls };
}

export async function loadConnectionMode(
  store: KeyValueStore,
): Promise<ConnectionMode> {
  const value = await store.getItem(CONNECTION_KEYS.mode);
  return value === "lan" || value === "remote" || value === "none"
    ? value
    : "none";
}
