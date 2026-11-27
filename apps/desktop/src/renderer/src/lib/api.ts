import type { ApiError } from "@cashier/shared";

const cfg = window.cashier ?? {
  apiBase: "http://127.0.0.1:4800",
  deviceName: "كاشير",
  accessKey: "",
  localSetupToken: "",
};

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

let ownerToken: string | undefined;
const ownerListeners = new Set<(active: boolean) => void>();
export const setOwnerToken = (t: string | undefined) => {
  ownerToken = t;
  ownerListeners.forEach((listener) => listener(Boolean(t)));
};
export const clearOwnerToken = () => setOwnerToken(undefined);
export const hasOwnerToken = () => Boolean(ownerToken);
export const onOwnerTokenChange = (listener: (active: boolean) => void) => {
  ownerListeners.add(listener);
  return () => ownerListeners.delete(listener);
};

console.info("[Cashier API] configured", {
  apiBase: cfg.apiBase,
  localTokenPresent: Boolean(cfg.localSetupToken),
  localTokenLength: cfg.localSetupToken.length,
});

export async function api<T>(
  path: string,
  init: { method?: string; body?: unknown } = {},
): Promise<T> {
  const url = `${cfg.apiBase}/api/v1${path}`;
  const headers: Record<string, string> = {
    "x-device-name": encodeURIComponent(cfg.deviceName),
  };
  if (init.body !== undefined) headers["content-type"] = "application/json";
  if (cfg.accessKey) headers["x-access-key"] = cfg.accessKey;
  if (cfg.localSetupToken)
    headers["x-cashier-local-token"] = cfg.localSetupToken;
  if (ownerToken) headers["x-owner-token"] = ownerToken;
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
  const rawText = await res.text();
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

function authHeaders(): Record<string, string> {
  const headers: Record<string, string> = {
    "x-device-name": encodeURIComponent(cfg.deviceName),
  };
  if (cfg.accessKey) headers["x-access-key"] = cfg.accessKey;
  if (cfg.localSetupToken)
    headers["x-cashier-local-token"] = cfg.localSetupToken;
  if (ownerToken) headers["x-owner-token"] = ownerToken;
  return headers;
}

export async function apiMultipart<T>(path: string, file: File): Promise<T> {
  const form = new FormData();
  form.append("image", file);
  let res: Response;
  try {
    res = await fetch(`${cfg.apiBase}/api/v1${path}`, {
      method: "POST",
      headers: authHeaders(),
      body: form,
    });
  } catch (error) {
    console.error("[Cashier API] multipart request failed", {
      url: `${cfg.apiBase}/api/v1${path}`,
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

export async function apiMultipartList<T>(
  path: string,
  files: File[],
): Promise<T> {
  const form = new FormData();
  files.forEach((file) => form.append("image", file));
  let res: Response;
  try {
    res = await fetch(`${cfg.apiBase}/api/v1${path}`, {
      method: "POST",
      headers: authHeaders(),
      body: form,
    });
  } catch (error) {
    console.error("[Cashier API] multipart-list request failed", {
      url: `${cfg.apiBase}/api/v1${path}`,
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
  const res = await fetch(`${cfg.apiBase}/api/v1${path}`, {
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
    res = await fetch(`${cfg.apiBase}/api/v1${path}`, {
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

export async function apiUploadFile<T>(path: string, file: File): Promise<T> {
  const form = new FormData();
  form.append("file", file);
  let res: Response;
  try {
    res = await fetch(`${cfg.apiBase}/api/v1${path}`, {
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
  const res = await fetch(`${cfg.apiBase}/api/v1${path}`, {
    headers: authHeaders(),
  });
  if (!res.ok)
    throw new ApiRequestError(res.status, "DOWNLOAD_FAILED", "تعذر تنزيل الملف");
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
    res = await fetch(`${cfg.apiBase}/api/v1${path}`, {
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
