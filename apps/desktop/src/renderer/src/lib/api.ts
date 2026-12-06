import type { ZodType } from "@cashier/shared";
import type {
  AuthState,
  BridgeFile,
  BridgeRequest,
  BridgeRequestInput,
  BridgeResponse,
} from "../../../shared/bridge";
import type { ServerInfo } from "./connection";

/**
 * Every credentialed request goes through `window.cashier.request`, which runs in
 * Electron Main. This module never sees a token, never builds authentication
 * headers and never calls `fetch` itself; it only knows *whether* a session or an
 * owner unlock is active, as booleans pushed from Main.
 */

export const getConfiguredDeviceName = (): string =>
  (window.cashier?.deviceName ?? "كاشير") || "جهاز الصيانة";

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

// ---- auth state mirror (booleans only) ------------------------------------

let authState: AuthState = { session: false, owner: false, device: false };
const ownerListeners = new Set<(active: boolean) => void>();
const tokenListeners = new Set<() => void>();

function applyAuthState(next: AuthState): void {
  const ownerChanged = next.owner !== authState.owner;
  const changed =
    ownerChanged || next.session !== authState.session || next.device !== authState.device;
  authState = next;
  if (!changed) return;
  tokenListeners.forEach((listener) => listener());
  if (ownerChanged) ownerListeners.forEach((listener) => listener(next.owner));
}

try {
  const bridge = window.cashier;
  if (bridge) {
    authState = bridge.getAuthState();
    bridge.onAuthState(applyAuthState);
  }
} catch {
  /* without the bridge nothing is authenticated */
}

function fireAndForget(action: () => Promise<void> | undefined): void {
  try {
    void action()?.catch(() => undefined);
  } catch {
    /* ignore */
  }
}

export const hasOwnerToken = (): boolean => authState.owner;
export const hasSessionToken = (): boolean => authState.session;
export const onOwnerTokenChange = (listener: (active: boolean) => void) => {
  ownerListeners.add(listener);
  return () => ownerListeners.delete(listener);
};
export const onAuthTokensChange = (listener: () => void) => {
  tokenListeners.add(listener);
  return () => tokenListeners.delete(listener);
};
export const clearOwnerToken = (): void => {
  applyAuthState({ ...authState, owner: false });
  fireAndForget(() => window.cashier?.clearOwner());
};
export const clearAuthTokens = (): void => {
  applyAuthState({ ...authState, session: false, owner: false });
  fireAndForget(() => window.cashier?.clearAuth());
};

// ---- server clock ---------------------------------------------------------

/** Server clock minus device clock, kept from the latest HTTP `Date` header. */
let clockOffset = 0;
let serverClockKnown = false;
export const getServerClockOffset = (): number => clockOffset;
export const isServerClockKnown = (): boolean => serverClockKnown;

function updateClock(serverDate: number | undefined): void {
  if (serverDate === undefined || Number.isNaN(serverDate)) return;
  clockOffset = serverDate - Date.now();
  serverClockKnown = true;
}

// ---- transport ------------------------------------------------------------

type Failure = Extract<BridgeResponse, { ok: false }>;
type Success = Extract<BridgeResponse, { ok: true }>;

let sequence = 0;
const nextId = (): string => `r${Date.now().toString(36)}-${++sequence}`;

const NO_BRIDGE: Failure = { ok: false, status: 0, network: true };

async function send(input: BridgeRequestInput, signal?: AbortSignal): Promise<BridgeResponse> {
  const bridge = window.cashier;
  if (!bridge) return NO_BRIDGE;
  if (signal?.aborted) throw new DOMException("Aborted", "AbortError");
  const id = nextId();
  let onAbort: (() => void) | undefined;
  // An abort settles the call at once; Main is told to cancel the in-flight request too.
  const aborted = signal
    ? new Promise<never>((_, reject) => {
        onAbort = () => {
          bridge.cancel(id);
          reject(new DOMException("Aborted", "AbortError"));
        };
        signal.addEventListener("abort", onAbort, { once: true });
      })
    : undefined;
  aborted?.catch(() => undefined);
  try {
    const request = bridge.request({ ...input, id } as BridgeRequest);
    return aborted ? await Promise.race([request, aborted]) : await request;
  } catch (error) {
    if (error instanceof DOMException && error.name === "AbortError") throw error;
    return NO_BRIDGE;
  } finally {
    if (signal && onAbort) signal.removeEventListener("abort", onAbort);
  }
}

interface Defaults {
  code: string;
  message: string;
  network: string;
  include?: "none" | "details" | "all";
}

function failure(res: Failure, defaults: Defaults): ApiRequestError {
  if (res.network) return new ApiRequestError(0, "NETWORK", defaults.network);
  const error = res.error;
  const include = defaults.include ?? "none";
  return new ApiRequestError(
    res.status,
    error?.code ?? defaults.code,
    error?.message_ar ?? defaults.message,
    include === "none" ? undefined : error?.details,
    include === "all" ? error?.fields : undefined,
  );
}

const toBlob = (res: Success): Blob =>
  new Blob(res.blob ? [res.blob.data] : [], { type: res.blob?.type ?? "" });

const toBridgeFile = async (field: string, file: File): Promise<BridgeFile> => ({
  field,
  name: file.name,
  type: file.type,
  data: await file.arrayBuffer(),
});

// ---- public API (unchanged call shapes) -----------------------------------

export async function api<T>(
  path: string,
  init: { method?: string; body?: unknown } = {},
): Promise<T> {
  const method = (init.method ?? "GET") as "GET" | "POST" | "PUT" | "PATCH" | "DELETE";
  const res = await send({
    kind: "json",
    path,
    method,
    ...(init.body === undefined ? {} : { body: init.body }),
  });
  updateClock(res.serverDate);
  if (!res.ok)
    throw failure(res, {
      code: "ERROR",
      message: "حدث خطأ",
      network: "تعذر الاتصال بالخادم",
      include: "all",
    });
  return (res.json ?? {}) as T;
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

async function upload<T>(
  path: string,
  fields: Record<string, string>,
  files: BridgeFile[],
  networkMessage: string,
  include: "none" | "details",
): Promise<T> {
  const res = await send({ kind: "form", path, fields, files });
  if (!res.ok)
    throw failure(res, { code: "ERROR", message: "حدث خطأ", network: networkMessage, include });
  return (res.json ?? {}) as T;
}

export async function apiMultipart<T>(path: string, file: File): Promise<T> {
  return upload<T>(path, {}, [await toBridgeFile("image", file)], "تعذر الاتصال بالخادم أثناء رفع الصورة", "details");
}

export async function apiMultipartList<T>(path: string, files: File[]): Promise<T> {
  const entries = await Promise.all(files.map((file) => toBridgeFile("image", file)));
  return upload<T>(path, {}, entries, "تعذر الاتصال بالخادم أثناء رفع الصورة", "details");
}

export async function apiUploadFile<T>(
  path: string,
  file: File,
  fields: Record<string, string> = {},
): Promise<T> {
  return upload<T>(path, fields, [await toBridgeFile("file", file)], "تعذر الاتصال بالخادم أثناء رفع الملف", "none");
}

/** Reads an image from a permission-checked route; plain <img src> cannot send credentials. */
export async function apiImageBlob(path: string): Promise<Blob> {
  const res = await send({ kind: "blob", path });
  if (!res.ok)
    throw new ApiRequestError(res.network ? 0 : res.status, "IMAGE_LOAD_FAILED", "تعذر تحميل الصورة");
  return toBlob(res);
}

export async function apiBlob(path: string): Promise<Blob> {
  const res = await send({ kind: "blob", path, clearOwnerOnAuthFailure: false });
  if (!res.ok)
    throw new ApiRequestError(res.network ? 0 : res.status, "IMAGE_NOT_FOUND", "لا توجد صورة");
  return toBlob(res);
}

/** POST JSON -> binary (PNG previews). Abortable via signal. */
export async function apiBlobPost(
  path: string,
  body: unknown,
  signal?: AbortSignal,
): Promise<Blob> {
  const res = await send({ kind: "blob", path, method: "POST", body: body ?? {} }, signal);
  if (!res.ok)
    throw failure(res, {
      code: "ERROR",
      message: "حدث خطأ",
      network: "تعذر الاتصال بالخادم",
    });
  return toBlob(res);
}

export async function apiDownload(path: string, fileName: string): Promise<void> {
  const res = await send({ kind: "blob", path });
  if (!res.ok)
    throw failure(res, {
      code: "DOWNLOAD_FAILED",
      message: "تعذر تنزيل الملف",
      network: "تعذر الاتصال بالخادم",
    });
  const url = URL.createObjectURL(toBlob(res));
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
  const res = await send({ kind: "json", path, method: "DELETE", body });
  if (!res.ok)
    throw failure(res, {
      code: "ERROR",
      message: "حدث خطأ",
      network: "تعذر الاتصال بالخادم",
    });
}

