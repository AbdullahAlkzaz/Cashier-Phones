import { normalizeServerAddress } from "@cashier/shared";
import type { AuthState, BridgeApiError, BridgeResponse } from "../shared/bridge.js";
import { parseRequest, type ParsedRequest } from "./requestValidation.js";
import type { SecretStore } from "./secretStore.js";

export interface ApiBridgeDeps {
  store: SecretStore;
  deviceName: string;
  /** Legacy LAN key from the environment. Never persisted and never shown to the Renderer. */
  accessKey: string;
  /** Identifies the embedded Cashier PC; only ever sent to the embedded server. */
  localSetupToken: string;
  getEmbeddedAddress: () => string | undefined;
  /** Other origins of the same embedded server (e.g. its LAN address) that also get the local token. */
  getEmbeddedAliases?: () => string[];
  defaultAddress: () => string | undefined;
  emit: (state: AuthState) => void;
  fetchImpl?: typeof fetch;
  log?: (message: string, meta: Record<string, unknown>) => void;
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const isToken = (value: unknown): value is string =>
  typeof value === "string" && value.length >= 8 && value.length <= 512 && !/\s/.test(value);

const storageFailure = (): BridgeResponse => ({
  ok: false,
  status: 0,
  error: {
    code: "SECURE_STORAGE_FAILED",
    message_ar: "تعذر الوصول إلى مخزن المفاتيح الآمن. لم يتم حذف أي بيانات.",
  },
});

const invalidRequest = (): BridgeResponse => ({
  ok: false,
  status: 0,
  error: { code: "INVALID_REQUEST", message_ar: "طلب غير صالح" },
});

function sameOrigin(a: string, b: string): boolean {
  try {
    return new URL(a).origin === new URL(b).origin;
  } catch {
    return false;
  }
}

function parseDate(value: string | null): number | undefined {
  if (!value) return undefined;
  const parsed = Date.parse(value);
  return Number.isNaN(parsed) ? undefined : parsed;
}

/** Keeps only the documented error fields; the raw body is never forwarded or logged. */
function extractError(text: string): BridgeApiError | undefined {
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    return undefined;
  }
  if (!isRecord(value)) return undefined;
  const error: BridgeApiError = {};
  if (typeof value.code === "string") error.code = value.code.slice(0, 100);
  if (typeof value.message_ar === "string") error.message_ar = value.message_ar.slice(0, 500);
  if (isRecord(value.details)) error.details = value.details;
  if (Array.isArray(value.fields)) {
    error.fields = value.fields
      .filter(
        (f): f is { path: string; message_ar: string } =>
          isRecord(f) && typeof f.path === "string" && typeof f.message_ar === "string",
      )
      .slice(0, 50)
      .map((f) => ({ path: f.path, message_ar: f.message_ar }));
  }
  return error;
}

/**
 * Electron Main is the only holder of credentials on the desktop side. It runs
 * the HTTP requests the Renderer asks for, attaches the sensitive headers itself,
 * captures tokens the server issues and strips them from what it hands back.
 */
export class ApiBridge {
  private base: string | undefined;
  private device: string | undefined;
  private session: string | undefined;
  private owner: string | undefined;
  private published: AuthState = { session: false, owner: false, device: false };
  private gate: Promise<void> = Promise.resolve();
  private fatal = false;
  private readonly controllers = new Map<string, AbortController>();
  private readonly deps: ApiBridgeDeps;

  constructor(deps: ApiBridgeDeps) {
    this.deps = deps;
  }

  async init(): Promise<void> {
    await this.reloadDevice();
  }

  async reloadDevice(): Promise<void> {
    this.device = await this.deps.store.get("deviceToken");
    this.publish();
  }

  /** Requests wait here until the legacy-token migration finished; a failed one blocks them safely. */
  holdUntil(gate: Promise<void>): void {
    this.gate = gate.then(
      () => {
        this.fatal = false;
      },
      () => {
        this.fatal = true;
      },
    );
  }

  state(): AuthState {
    return {
      session: this.session !== undefined,
      owner: this.owner !== undefined,
      device: this.device !== undefined,
    };
  }

  setServerAddress(address: string): void {
    const normalized = normalizeServerAddress(address).replace(/\/+$/, "");
    const url = new URL(normalized);
    if (url.protocol !== "http:" && url.protocol !== "https:") throw new Error("bad address");
    this.base = normalized;
  }

  clearOwner(): void {
    this.owner = undefined;
    this.publish();
  }

  clearAuth(): void {
    this.session = undefined;
    this.owner = undefined;
    this.publish();
  }

  cancel(id: string): void {
    this.controllers.get(id)?.abort();
  }

  private publish(): void {
    const next = this.state();
    const prev = this.published;
    if (next.session === prev.session && next.owner === prev.owner && next.device === prev.device)
      return;
    this.published = next;
    this.deps.emit(next);
  }

  private log(message: string, meta: Record<string, unknown>): void {
    (this.deps.log ?? ((m, x) => console.error(m, x)))(message, meta);
  }

  private currentBase(): string | undefined {
    return this.base ?? this.deps.defaultAddress()?.replace(/\/+$/, "") ?? undefined;
  }

  private headers(origin: string, route: string): Record<string, string> {
    const headers: Record<string, string> = {
      "x-device-name": encodeURIComponent(this.deps.deviceName),
    };
    // Pairing needs no credential; never hand an existing one to a server being paired with.
    if (route !== "/devices/pair") {
      // A paired device token replaces the legacy LAN key; never send both.
      if (this.deps.accessKey && !this.device) headers["x-access-key"] = this.deps.accessKey;
      if (this.owner) headers["x-owner-token"] = this.owner;
      if (this.session) headers["x-session-token"] = this.session;
      if (this.device) headers["x-device-token"] = this.device;
    }
    const embedded = [this.deps.getEmbeddedAddress(), ...(this.deps.getEmbeddedAliases?.() ?? [])];
    if (this.deps.localSetupToken && embedded.some((a) => a && sameOrigin(origin, a)))
      headers["x-cashier-local-token"] = this.deps.localSetupToken;
    return headers;
  }

  async request(raw: unknown): Promise<BridgeResponse> {
    let parsed: ParsedRequest;
    try {
      parsed = parseRequest(raw);
    } catch {
      return invalidRequest();
    }
    await this.gate;
    if (this.fatal) return storageFailure();

    const base = this.currentBase();
    if (!base) return { ok: false, status: 0, network: true };
    const route = parsed.path.split("?")[0] ?? parsed.path;
    if (route === "/devices/pair" && !(await this.deps.store.available())) return storageFailure();

    let url: URL;
    try {
      url = new URL(`${base}/api/v1${parsed.path}`);
      const baseUrl = new URL(base);
      const prefix = `${baseUrl.pathname.replace(/\/$/, "")}/api/v1/`;
      if (url.origin !== baseUrl.origin || !url.pathname.startsWith(prefix))
        return invalidRequest();
    } catch {
      return invalidRequest();
    }

    const headers = this.headers(url.origin, route);
    let body: string | FormData | undefined;
    let method: string;
    if (parsed.kind === "form") {
      method = "POST";
      const form = new FormData();
      for (const [name, value] of parsed.fields) form.append(name, value);
      for (const file of parsed.files)
        form.append(file.field, new Blob([file.data], { type: file.type }), file.name);
      body = form;
    } else {
      method = parsed.method;
      if (parsed.bodyJson !== undefined) {
        body = parsed.bodyJson;
        headers["content-type"] = "application/json";
      }
    }

    const controller = new AbortController();
    this.controllers.set(parsed.id, controller);
    try {
      const doFetch = this.deps.fetchImpl ?? fetch;
      const res = await doFetch(url, { method, headers, body, signal: controller.signal });
      const serverDate = parseDate(res.headers.get("date"));

      if (!res.ok) {
        const error = extractError(await res.text().catch(() => ""));
        this.log("[Cashier API] response failed", {
          path: route,
          status: res.status,
          code: error?.code ?? "ERROR",
        });
        if ((res.status === 401 || res.status === 403) && parsed.clearOwner) this.clearOwner();
        return { ok: false, status: res.status, serverDate, ...(error ? { error } : {}) } as BridgeResponse;
      }

      if (parsed.kind === "blob") {
        const data = await res.arrayBuffer();
        return {
          ok: true,
          status: res.status,
          serverDate,
          blob: { data, type: res.headers.get("content-type") ?? "" },
        } as BridgeResponse;
      }

      const text = await res.text();
      let json: unknown = {};
      try {
        json = text ? JSON.parse(text) : {};
      } catch {
        /* non-JSON body */
      }
      try {
        json = await this.captureTokens(route, json);
      } catch {
        return storageFailure();
      }
      return { ok: true, status: res.status, serverDate, json } as BridgeResponse;
    } catch {
      if (controller.signal.aborted) return { ok: false, status: 0, network: true, aborted: true };
      this.log("[Cashier API] request failed", { path: route, method });
      return { ok: false, status: 0, network: true };
    } finally {
      this.controllers.delete(parsed.id);
    }
  }

  /** Takes tokens the server just issued and removes them from the response. */
  private async captureTokens(route: string, json: unknown): Promise<unknown> {
    if (!isRecord(json)) return json;
    const out: Record<string, unknown> = { ...json };

    if (route === "/devices/pair" && isToken(out.token)) {
      await this.deps.store.set("deviceToken", out.token);
      this.device = out.token;
      delete out.token;
    }
    if (route === "/owner/unlock" && isToken(out.token)) {
      this.owner = out.token;
      delete out.token;
    }
    const isLogin = route === "/auth/login" || route === "/auth/owner-login";
    if (isToken(out.session_token)) {
      this.session = out.session_token;
      if (isToken(out.owner_token)) this.owner = out.owner_token;
      else if (isLogin) this.owner = undefined;
    } else if (isToken(out.owner_token)) {
      this.owner = out.owner_token;
    }
    delete out.session_token;
    delete out.owner_token;
    this.publish();
    return out;
  }
}
