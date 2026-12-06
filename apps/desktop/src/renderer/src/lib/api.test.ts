// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { AuthState, BridgeRequest, BridgeResponse } from "../../../shared/bridge";

type Handler = (req: BridgeRequest) => BridgeResponse | Promise<BridgeResponse>;

function installBridge(handler: Handler, initial: AuthState = { session: false, owner: false, device: false }) {
  const calls: BridgeRequest[] = [];
  const listeners = new Set<(s: AuthState) => void>();
  const bridge = {
    apiBase: "http://127.0.0.1:4800",
    deviceName: "كاشير",
    request: vi.fn(async (req: BridgeRequest) => {
      calls.push(req);
      return handler(req);
    }),
    cancel: vi.fn(),
    setServerAddress: vi.fn(async () => undefined),
    clearOwner: vi.fn(async () => undefined),
    clearAuth: vi.fn(async () => undefined),
    getAuthState: () => initial,
    onAuthState: (l: (s: AuthState) => void) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
  };
  (window as unknown as { cashier?: unknown }).cashier = bridge;
  return { calls, bridge, push: (s: AuthState) => listeners.forEach((l) => l(s)) };
}

const ok = (json: unknown = {}, serverDate?: number): BridgeResponse =>
  ({ ok: true, status: 200, json, ...(serverDate === undefined ? {} : { serverDate }) }) as BridgeResponse;

async function load() {
  vi.resetModules();
  return import("./api");
}

beforeEach(() => {
  localStorage.clear();
  sessionStorage.clear();
});
afterEach(() => {
  delete (window as unknown as { cashier?: unknown }).cashier;
  vi.restoreAllMocks();
});

describe("renderer api over the Main bridge", () => {
  it("sends only path, method and body: no headers, no tokens, no direct fetch, nothing in storage", async () => {
    const fetchSpy = vi.fn();
    vi.stubGlobal("fetch", fetchSpy);
    const { calls } = installBridge(() => ok({ hello: "world" }));
    const { api } = await load();
    expect(await api<{ hello: string }>("/health")).toEqual({ hello: "world" });
    await api("/sales", { method: "POST", body: { total: 5 } });
    expect(calls[0]).toMatchObject({ kind: "json", path: "/health", method: "GET" });
    expect(calls[1]).toMatchObject({ kind: "json", path: "/sales", method: "POST", body: { total: 5 } });
    for (const call of calls) expect(Object.keys(call)).not.toContain("headers");
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(localStorage.length).toBe(0);
    expect(sessionStorage.length).toBe(0);
    vi.unstubAllGlobals();
  });

  it("keeps the server clock offset from the Date header and says when it is unknown", async () => {
    installBridge(() => ok({}, Date.now() + 60_000));
    const { api, getServerClockOffset, isServerClockKnown } = await load();
    expect(isServerClockKnown()).toBe(false);
    await api("/health");
    expect(isServerClockKnown()).toBe(true);
    expect(getServerClockOffset()).toBeGreaterThan(55_000);
  });

  it("turns server failures into ApiRequestError with code, Arabic message, details and fields", async () => {
    installBridge(() => ({
      ok: false,
      status: 422,
      error: { code: "VALIDATION", message_ar: "بيانات غير صحيحة", details: { a: 1 }, fields: [{ path: "name", message_ar: "مطلوب" }] },
    }));
    const { api, ApiRequestError } = await load();
    const error = await api("/x").catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ApiRequestError);
    expect(error).toMatchObject({ status: 422, code: "VALIDATION", messageAr: "بيانات غير صحيحة", details: { a: 1 }, fields: [{ path: "name", message_ar: "مطلوب" }] });
  });

  it("handles lost connection and a missing bridge as NETWORK, never by calling fetch", async () => {
    installBridge(() => ({ ok: false, status: 0, network: true }));
    let mod = await load();
    await expect(mod.api("/x")).rejects.toMatchObject({ status: 0, code: "NETWORK" });
    delete (window as unknown as { cashier?: unknown }).cashier;
    const fetchSpy = vi.fn();
    vi.stubGlobal("fetch", fetchSpy);
    mod = await load();
    await expect(mod.api("/x")).rejects.toMatchObject({ code: "NETWORK" });
    expect(fetchSpy).not.toHaveBeenCalled();
    vi.unstubAllGlobals();
  });

  it("surfaces 401 and 403 unchanged", async () => {
    for (const status of [401, 403]) {
      installBridge(() => ({ ok: false, status, error: { code: "UNAUTHORIZED", message_ar: "غير مصرح" } }));
      const { api } = await load();
      await expect(api("/x")).rejects.toMatchObject({ status, code: "UNAUTHORIZED" });
    }
  });

  it("uploads files as bytes through the bridge", async () => {
    const { calls } = installBridge(() => ok({ id: 1 }));
    const { apiMultipart, apiMultipartList, apiUploadFile } = await load();
    const file = new File(["PNGDATA"], "a.png", { type: "image/png" });
    await apiMultipart("/products/1/image", file);
    await apiMultipartList("/products/1/images", [file, file]);
    await apiUploadFile("/import", new File(["x"], "p.xlsx"), { mode: "preview" });
    expect(calls[0]).toMatchObject({ kind: "form", path: "/products/1/image" });
    const first = calls[0] as Extract<BridgeRequest, { kind: "form" }>;
    expect(first.files[0]).toMatchObject({ field: "image", name: "a.png", type: "image/png" });
    expect(new TextDecoder().decode(first.files[0]!.data)).toBe("PNGDATA");
    expect((calls[1] as Extract<BridgeRequest, { kind: "form" }>).files).toHaveLength(2);
    expect(calls[2]).toMatchObject({ kind: "form", fields: { mode: "preview" } });
    expect((calls[2] as Extract<BridgeRequest, { kind: "form" }>).files[0]?.field).toBe("file");
  });

  it("returns protected images as Blobs and leaves the owner unlock alone for apiBlob", async () => {
    const data = new Uint8Array([1, 2, 3]).buffer;
    const { calls } = installBridge(() => ({ ok: true, status: 200, blob: { data, type: "image/png" } }));
    const { apiImageBlob, apiBlob } = await load();
    const blob = await apiImageBlob("/products/1/image");
    expect(blob.type).toBe("image/png");
    expect(blob.size).toBe(3);
    await apiBlob("/products/1/image");
    expect(calls[1]).toMatchObject({ clearOwnerOnAuthFailure: false });
  });

  it("aborts a blob POST through the bridge", async () => {
    const { bridge } = installBridge(() => new Promise<BridgeResponse>(() => undefined));
    const { apiBlobPost } = await load();
    const controller = new AbortController();
    const pending = apiBlobPost("/print/preview", { a: 1 }, controller.signal);
    await new Promise((r) => setTimeout(r, 10));
    controller.abort();
    await expect(pending).rejects.toMatchObject({ name: "AbortError" });
    expect(bridge.cancel).toHaveBeenCalledTimes(1);
  });

  it("mirrors auth state as booleans and clears through Main", async () => {
    const { bridge, push } = installBridge(() => ok(), { session: true, owner: false, device: true });
    const mod = await load();
    expect(mod.hasSessionToken()).toBe(true);
    expect(mod.hasOwnerToken()).toBe(false);
    const owner = vi.fn();
    const any = vi.fn();
    mod.onOwnerTokenChange(owner);
    mod.onAuthTokensChange(any);
    push({ session: true, owner: true, device: true });
    expect(mod.hasOwnerToken()).toBe(true);
    expect(owner).toHaveBeenCalledWith(true);
    mod.clearOwnerToken();
    expect(mod.hasOwnerToken()).toBe(false);
    expect(bridge.clearOwner).toHaveBeenCalled();
    mod.clearAuthTokens();
    expect(mod.hasSessionToken()).toBe(false);
    expect(bridge.clearAuth).toHaveBeenCalled();
    expect(any).toHaveBeenCalled();
  });

  it("never logs to the console", async () => {
    const spies = (["log", "info", "warn", "error"] as const).map((m) => vi.spyOn(console, m).mockImplementation(() => undefined));
    installBridge(() => ({ ok: false, status: 500, error: { code: "BOOM" } }));
    const { api } = await load();
    await api("/x").catch(() => undefined);
    for (const spy of spies) expect(spy).not.toHaveBeenCalled();
  });
});
