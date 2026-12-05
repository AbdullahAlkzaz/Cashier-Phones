import type { ApiError, ZodType } from "@cashier/shared";
import { getApiBase, type ServerInfo } from "./connection";
import { idempotencyFor } from "./idempotency";

const cfg = window.cashier ?? {
  apiBase: "http://127.0.0.1:4800",
  deviceName: "كاشير",
  accessKey: "",
  localSetupToken: "",
};

export const getConfiguredDeviceName = (): string =>
  cfg.deviceName || "جهاز الصيانة";

export type { ServerInfo };

export class ApiRequestError extends Error {
  constructor(
    public status: number,
    public code: string,
    public messageAr: string,
    public details?: Record<string, unknown>,
    public fields?: Array<{ path: string; message_ar: string }>,
  ) {
    super(code);
  }
}

const SESSION_KEY = "cashier.session.token";
const DEVICE_KEY = "cashier.device.token";
const OWNER_KEY = "cashier.owner.token";

/** Session/owner tokens live for one app session; the paired device token survives restarts. */
function readToken(key: string, persistent: boolean): string | undefined {
  try {
    const store = persistent ? localStorage : sessionStorage;
    return store?.getItem(key) ?? undefined;
  } catch {
    return undefined;
  }
}
function writeToken(key: string, value: string | undefined, persistent: boolean) {
  try {
    const store = persistent ? localStorage : sessionStorage;
    if (value) store?.setItem(key, value);
    else store?.removeItem(key);
  } catch {
    /* storage disabled — in-memory token still works */
  }
}

let ownerToken: string | undefined = readToken(OWNER_KEY, false);
let sessionToken: string | undefined = readToken(SESSION_KEY, false);
let deviceToken: string | undefined = readToken(DEVICE_KEY, true);
const ownerListeners = new Set<(active: boolean) => void>();
const tokenListeners = new Set<() => void>();
const notifyTokens = () => tokenListeners.forEach((listener) => listener());

export const setOwnerToken = (t: string | undefined) => {
  ownerToken = t;
  writeToken(OWNER_KEY, t, false);
  tokenListeners.forEach((listener) => listener());
  ownerListeners.forEach((listener) => listener(Boolean(t)));
};
export const clearOwnerToken = () => setOwnerToken(undefined);
export const hasOwnerToken = () => Boolean(ownerToken);
export const onOwnerTokenChange = (listener: (active: boolean) => void) => {
  ownerListeners.add(listener);
  return () => ownerListeners.delete(listener);
};
export const getSessionToken = () => sessionToken;
export const setSessionToken = (t: string | undefined) => {
  sessionToken = t;
  writeToken(SESSION_KEY, t, false);
  notifyTokens();
};
export const getDeviceToken = () => deviceToken;
export const setDeviceToken = (t: string | undefined) => {
  deviceToken = t;
  writeToken(DEVICE_KEY, t, true);
  notifyTokens();
};
export const clearAuthTokens = () => {
  setSessionToken(undefined);
  clearOwnerToken();
};
export const onAuthTokensChange = (listener: () => void) => {
  tokenListeners.add(listener);
  return () => tokenListeners.delete(listener);
};

/** Session and device identity travel with every renderer request. */
function tokenHeaders(headers: Record<string, string>): Record<string, string> {
  if (sessionToken) headers["x-session-token"] = sessionToken;
  if (deviceToken) headers["x-device-token"] = deviceToken;
  return headers;
}

/** A paired device token replaces the legacy LAN key; never send both. */
function accessKeyHeader(headers: Record<string, string>): Record<string, string> {
  if (cfg.accessKey && !deviceToken) headers["x-access-key"] = cfg.accessKey;
  return headers;
}

/** Server clock minus device clock, kept from the latest HTTP `Date` header. */
let clockOffset = 0;
let serverClockKnown = false;
export const getServerClockOffset = (): number => clockOffset;
export const isServerClockKnown = (): boolean => serverClockKnown;

function updateClock(response: Response): void {
  try {
    const header = response.headers?.get?.("date");
    if (!header) return;
    const serverNow = Date.parse(header);
    if (!Number.isNaN(serverNow)) {
      clockOffset = serverNow - Date.now();
      serverClockKnown = true;
    }
  } catch {
    /* a missing header only means we fall back to the device clock */
  }
}

console.info("[Cashier API] configured", {
  apiBase: getApiBase(),
  localTokenPresent: Boolean(cfg.localSetupToken),
  localTokenLength: cfg.localSetupToken.length,
});

export async function api<T>(
  path: string,
  init: { method?: string; body?: unknown } = {},
): Promise<T> {
  const url = `${getApiBase()}/api/v1${path}`;
  const headers = accessKeyHeader({
    "x-device-name": encodeURIComponent(cfg.deviceName),
  });
  if (init.body !== undefined) headers["content-type"] = "application/json";
  if (cfg.localSetupToken)
    headers["x-cashier-local-token"] = cfg.localSetupToken;
  if (ownerToken) headers["x-owner-token"] = ownerToken;
  tokenHeaders(headers);
  const once = idempotencyFor(init.method ?? "GET", path, init.body);
  if (once) headers["x-idempotency-key"] = once.key;
  let res: Response;
  try {
    res = await fetch(url, {
      method: init.method ?? "GET",
      headers,
      body: init.body === undefined ? undefined : JSON.stringify(init.body),
    });
  } catch (error) {
    console.error("[Cashier API] request failed", {
      url,
      method: init.method ?? "GET",
      name: error instanceof Error ? error.name : "UnknownError",
      message: error instanceof Error ? error.message : String(error),
    });
    throw new ApiRequestError(0, "NETWORK", "تعذر الاتصال بالخادم");
  }
  updateClock(res);
  const rawText = await res.text();
  once?.answered(res.status);
  let parsed: unknown = {};
  try {
    parsed = rawText ? JSON.parse(rawText) : {};
  } catch {
    /* non-JSON body */
  }
  const data = parsed as T & Partial<ApiError>;
  if (!res.ok) {
    console.error("[Cashier API] response failed", {
      url,
      status: res.status,
      code: data.code ?? "ERROR",
      body: rawText.slice(0, 300),
    });
    if (res.status === 401 || res.status === 403) setOwnerToken(undefined);
  }
  if (!res.ok)
    throw new ApiRequestError(
      res.status,
      data.code ?? "ERROR",
      data.message_ar ?? "حدث خطأ",
      (data as { details?: Record<string, unknown> }).details,
      (data as { fields?: Array<{ path: string; message_ar: string }> }).fields,
    );
  return data;
}

/**
 * GET a read endpoint and validate it with the same shared schema the server
 * uses. A stale server or a partial response becomes a normal error instead of
 * an undefined field deep inside a page.
 */
export async function apiParsed<T>(
  path: string,
  schema: ZodType<T>,
): Promise<T> {
  return schema.parse(await api<unknown>(path));
}

function authHeaders(): Record<string, string> {
  const headers = accessKeyHeader({
    "x-device-name": encodeURIComponent(cfg.deviceName),
  });
  if (cfg.localSetupToken)
    headers["x-cashier-local-token"] = cfg.localSetupToken;
  if (ownerToken) headers["x-owner-token"] = ownerToken;
  return tokenHeaders(headers);
}

export async function apiMultipart<T>(path: string, file: File): Promise<T> {
  const form = new FormData();
  form.append("image", file);
  let res: Response;
  try {
    res = await fetch(`${getApiBase()}/api/v1${path}`, {
      method: "POST",
      headers: authHeaders(),
      body: form,
    });
  } catch (error) {
    console.error("[Cashier API] multipart request failed", {
      url: `${getApiBase()}/api/v1${path}`,
      name: error instanceof Error ? error.name : "UnknownError",
    });
    throw new ApiRequestError(
      0,
      "NETWORK",
      "تعذر الاتصال بالخادم أثناء رفع الصورة",
    );
  }
  const data = (await res.json().catch(() => ({}))) as T & Partial<ApiError>;
  if (res.status === 401 || res.status === 403) setOwnerToken(undefined);
  if (!res.ok)
    throw new ApiRequestError(
      res.status,
      data.code ?? "ERROR",
      data.message_ar ?? "حدث خطأ",
      (data as { details?: Record<string, unknown> }).details,
    );
  return data;
}

/** Reads an image from a permission-checked route; plain <img src> cannot send tokens. */
export async function apiImageBlob(path: string): Promise<Blob> {
  const res = await fetch(`${getApiBase()}/api/v1${path}`, {
    headers: authHeaders(),
  });
  if (res.status === 401 || res.status === 403) setOwnerToken(undefined);
  if (!res.ok)
    throw new ApiRequestError(
      res.status,
      "IMAGE_LOAD_FAILED",
      "تعذر تحميل الصورة",
    );
  return res.blob();
}

export async function apiMultipartList<T>(
  path: string,
  files: File[],
): Promise<T> {
  const form = new FormData();
  files.forEach((file) => form.append("image", file));
  let res: Response;
  try {
    res = await fetch(`${getApiBase()}/api/v1${path}`, {
      method: "POST",
      headers: authHeaders(),
      body: form,
    });
  } catch (error) {
    console.error("[Cashier API] multipart-list request failed", {
      url: `${getApiBase()}/api/v1${path}`,
    });
    throw new ApiRequestError(
      0,
      "NETWORK",
      "تعذر الاتصال بالخادم أثناء رفع الصورة",
    );
  }
  const data = (await res.json().catch(() => ({}))) as T & Partial<ApiError>;
  if (res.status === 401 || res.status === 403) setOwnerToken(undefined);
  if (!res.ok)
    throw new ApiRequestError(
      res.status,
      data.code ?? "ERROR",
      data.message_ar ?? "حدث خطأ",
      (data as { details?: Record<string, unknown> }).details,
    );
  return data;
}

export async function apiBlob(path: string): Promise<Blob> {
  const res = await fetch(`${getApiBase()}/api/v1${path}`, {
    headers: authHeaders(),
  });
  if (!res.ok)
    throw new ApiRequestError(res.status, "IMAGE_NOT_FOUND", "لا توجد صورة");
  return res.blob();
}

/** POST JSON -> binary (PNG previews). Auth headers like api(); abortable via signal. */
export async function apiBlobPost(
  path: string,
  body: unknown,
  signal?: AbortSignal,
): Promise<Blob> {
  let res: Response;
  try {
    res = await fetch(`${getApiBase()}/api/v1${path}`, {
      method: "POST",
      headers: { ...authHeaders(), "content-type": "application/json" },
      body: JSON.stringify(body ?? {}),
      signal,
    });
  } catch (error) {
    if (error instanceof DOMException && error.name === "AbortError") throw error;
    throw new ApiRequestError(0, "NETWORK", "تعذر الاتصال بالخادم");
  }
  if (!res.ok) {
    const data = (await res.json().catch(() => ({}))) as Partial<ApiError>;
    if (res.status === 401 || res.status === 403) setOwnerToken(undefined);
    throw new ApiRequestError(res.status, data.code ?? "ERROR", data.message_ar ?? "حدث خطأ");
  }
  return res.blob();
}

export async function apiUploadFile<T>(
  path: string,
  file: File,
  fields: Record<string, string> = {},
): Promise<T> {
  const form = new FormData();
  for (const [name, value] of Object.entries(fields)) form.append(name, value);
  form.append("file", file);
  let res: Response;
  try {
    res = await fetch(`${getApiBase()}/api/v1${path}`, {
      method: "POST",
      headers: authHeaders(),
      body: form,
    });
  } catch {
    throw new ApiRequestError(0, "NETWORK", "تعذر الاتصال بالخادم أثناء رفع الملف");
  }
  const data = (await res.json().catch(() => ({}))) as T & Partial<ApiError>;
  if (res.status === 401 || res.status === 403) setOwnerToken(undefined);
  if (!res.ok)
    throw new ApiRequestError(
      res.status,
      data.code ?? "ERROR",
      data.message_ar ?? "حدث خطأ",
    );
  return data;
}

export async function apiDownload(path: string, fileName: string): Promise<void> {
  const res = await fetch(`${getApiBase()}/api/v1${path}`, {
    headers: authHeaders(),
  });
  if (!res.ok) {
    if (res.status === 401 || res.status === 403) setOwnerToken(undefined);
    const data = (await res.json().catch(() => ({}))) as Partial<ApiError>;
    throw new ApiRequestError(
      res.status,
      data.code ?? "DOWNLOAD_FAILED",
      data.message_ar ?? "تعذر تنزيل الملف",
    );
  }
  const url = URL.createObjectURL(await res.blob());
  const a = document.createElement("a");
  a.href = url;
  a.download = fileName;
  document.body.appendChild(a);
  a.click();
  a.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export async function apiDeleteWithBody(
  path: string,
  body: unknown,
): Promise<void> {
  const headers = { ...authHeaders(), "content-type": "application/json" };
  let res: Response;
  try {
    res = await fetch(`${getApiBase()}/api/v1${path}`, {
      method: "DELETE",
      headers,
      body: JSON.stringify(body),
    });
  } catch {
    throw new ApiRequestError(0, "NETWORK", "تعذر الاتصال بالخادم");
  }
  if (res.status === 401 || res.status === 403) setOwnerToken(undefined);
  if (!res.ok) {
    const data = (await res.json().catch(() => ({}))) as Partial<ApiError>;
    throw new ApiRequestError(
      res.status,
      data.code ?? "ERROR",
      data.message_ar ?? "حدث خطأ",
    );
  }
}
