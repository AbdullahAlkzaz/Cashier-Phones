import http from "node:http";
import type { AddressInfo } from "node:net";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { AuthState, BridgeRequest, BridgeRequestInput } from "../shared/bridge.js";
import { ApiBridge } from "./apiBridge.js";
import { memoryStore } from "./testSupport.js";

interface Recorded {
  method: string;
  url: string;
  headers: http.IncomingHttpHeaders;
  body: Buffer;
}
type Handler = (req: Recorded, res: http.ServerResponse) => void;

const servers: http.Server[] = [];
async function stub(handler: Handler) {
  const requests: Recorded[] = [];
  const server = http.createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on("data", (c: Buffer) => chunks.push(c));
    req.on("end", () => {
      const rec = { method: req.method ?? "", url: req.url ?? "", headers: req.headers, body: Buffer.concat(chunks) };
      requests.push(rec);
      handler(rec, res);
    });
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  servers.push(server);
  return { url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, requests, server };
}
afterEach(async () => {
  await Promise.all(
    servers.splice(0).map(
      (s) => new Promise<void>((r) => { s.closeAllConnections(); s.close(() => r()); }),
    ),
  );
});

const json = (res: http.ServerResponse, status: number, body: unknown, headers: Record<string, string> = {}) => {
  res.writeHead(status, { "content-type": "application/json", ...headers });
  res.end(JSON.stringify(body));
};

const LOCAL = "1".repeat(64);
const DEVICE = "d".repeat(64);
const SESSION = "s".repeat(64);
const OWNER = "o".repeat(64);
let n = 0;
const req = (r: BridgeRequestInput): BridgeRequest => ({ ...r, id: `t${++n}` }) as BridgeRequest;

function makeBridge(embedded: string, opts: { accessKey?: string; store?: ReturnType<typeof memoryStore> } = {}) {
  const states: AuthState[] = [];
  const logs: unknown[] = [];
  const store = opts.store ?? memoryStore();
  const bridge = new ApiBridge({
    store,
    deviceName: "جهاز اختبار",
    accessKey: opts.accessKey ?? "",
    localSetupToken: LOCAL,
    getEmbeddedAddress: () => embedded,
    defaultAddress: () => embedded,
    emit: (s) => states.push(s),
    log: (m, meta) => logs.push([m, meta]),
  });
  return { bridge, states, logs, store };
}

describe("api bridge (real HTTP)", () => {
  it("runs a JSON request, adds the device name and local token for the embedded server, and reports the server clock", async () => {
    const s = await stub((_r, res) => json(res, 200, { ok: 1 }, { date: "Wed, 21 Oct 2026 07:28:00 GMT" }));
    const { bridge } = makeBridge(s.url);
    const res = await bridge.request(req({ kind: "json", path: "/health" }));
    expect(res).toMatchObject({ ok: true, status: 200, json: { ok: 1 }, serverDate: Date.parse("Wed, 21 Oct 2026 07:28:00 GMT") });
    expect(s.requests[0]?.url).toBe("/api/v1/health");
    expect(s.requests[0]?.headers["x-cashier-local-token"]).toBe(LOCAL);
    expect(decodeURIComponent(String(s.requests[0]?.headers["x-device-name"]))).toBe("جهاز اختبار");
  });

  it("rejects Renderer-supplied headers and never contacts the server", async () => {
    const s = await stub((_r, res) => json(res, 200, {}));
    const { bridge } = makeBridge(s.url);
    const res = await bridge.request({ id: "x1", kind: "json", path: "/health", headers: { "x-device-token": "stolen" } });
    expect(res).toMatchObject({ ok: false, error: { code: "INVALID_REQUEST" } });
    expect(s.requests).toHaveLength(0);
  });

  it("pairs: stores the device token securely, strips it from the response and sends no credentials on the pairing call", async () => {
    const s = await stub((r, res) =>
      r.url.endsWith("/devices/pair")
        ? json(res, 201, { token: DEVICE, device_id: 3, server: { name: "x" } })
        : json(res, 200, {}),
    );
    const { bridge, store, states } = makeBridge(s.url, { accessKey: "LAN-KEY-123" });
    const paired = await bridge.request(req({ kind: "json", path: "/devices/pair", method: "POST", body: { code: "123456", name: "n" } }));
    expect(paired).toMatchObject({ ok: true, json: { device_id: 3 } });
    expect(JSON.stringify(paired)).not.toContain(DEVICE);
    expect(store.values.get("deviceToken")).toBe(DEVICE);
    expect(s.requests[0]?.headers["x-access-key"]).toBeUndefined();
    expect(s.requests[0]?.headers["x-device-token"]).toBeUndefined();
    expect(states.at(-1)).toEqual({ session: false, owner: false, device: true });

    await bridge.request(req({ kind: "json", path: "/auth/me" }));
    const next = s.requests[1]!;
    expect(next.headers["x-device-token"]).toBe(DEVICE);
    expect(next.headers["x-access-key"]).toBeUndefined(); // legacy key is never sent next to a device token
  });

  it("sends the legacy access key only while there is no device token", async () => {
    const s = await stub((_r, res) => json(res, 200, {}));
    const { bridge } = makeBridge(s.url, { accessKey: "LAN-KEY-123" });
    await bridge.request(req({ kind: "json", path: "/health" }));
    expect(s.requests[0]?.headers["x-access-key"]).toBe("LAN-KEY-123");
  });

  it("login: keeps session and owner tokens in Main, strips them, and attaches them later", async () => {
    const s = await stub((r, res) =>
      r.url.endsWith("/auth/login")
        ? json(res, 200, { session_token: SESSION, owner_token: OWNER, user: { id: 1 } })
        : json(res, 200, {}),
    );
    const { bridge, states } = makeBridge(s.url);
    const res = await bridge.request(req({ kind: "json", path: "/auth/login", method: "POST", body: { secret: "1234" } }));
    expect(JSON.stringify(res)).not.toContain(SESSION);
    expect(JSON.stringify(res)).not.toContain(OWNER);
    expect(states.at(-1)).toMatchObject({ session: true, owner: true });
    await bridge.request(req({ kind: "json", path: "/sales" }));
    expect(s.requests[1]?.headers["x-session-token"]).toBe(SESSION);
    expect(s.requests[1]?.headers["x-owner-token"]).toBe(OWNER);
  });

  it("a staff login without an owner token drops any previous owner unlock", async () => {
    let step = 0;
    const s = await stub((_r, res) => {
      step += 1;
      if (step === 1) json(res, 200, { token: OWNER, expires_in: 60 });
      else json(res, 200, { session_token: SESSION, user: {} });
    });
    const { bridge } = makeBridge(s.url);
    await bridge.request(req({ kind: "json", path: "/owner/unlock", method: "POST", body: { password: "x" } }));
    expect(bridge.state().owner).toBe(true);
    await bridge.request(req({ kind: "json", path: "/auth/login", method: "POST", body: { secret: "1" } }));
    expect(bridge.state()).toMatchObject({ owner: false, session: true });
  });

  it("owner unlock: the token is captured and never returned", async () => {
    const s = await stub((_r, res) => json(res, 200, { token: OWNER, expires_in: 900 }));
    const { bridge } = makeBridge(s.url);
    const res = await bridge.request(req({ kind: "json", path: "/owner/unlock", method: "POST", body: { password: "x" } }));
    expect(res).toMatchObject({ ok: true, json: { expires_in: 900 } });
    expect(JSON.stringify(res)).not.toContain(OWNER);
    expect(bridge.state().owner).toBe(true);
  });

  it("401/403 clear the owner unlock, except for requests that opt out", async () => {
    const s = await stub((_r, res) => json(res, 403, { code: "OWNER_REQUIRED", message_ar: "مطلوب المالك" }));
    const { bridge } = makeBridge(s.url);
    (bridge as unknown as { owner: string }).owner = OWNER;
    const keep = await bridge.request(req({ kind: "blob", path: "/img", clearOwnerOnAuthFailure: false }));
    expect(keep).toMatchObject({ ok: false, status: 403, error: { code: "OWNER_REQUIRED" } });
    expect(bridge.state().owner).toBe(true);
    await bridge.request(req({ kind: "json", path: "/x" }));
    expect(bridge.state().owner).toBe(false);
  });

  it("uploads one and several files as multipart without any Renderer headers", async () => {
    const s = await stub((_r, res) => json(res, 200, { uploaded: true }));
    const { bridge } = makeBridge(s.url);
    const data = (text: string) => new TextEncoder().encode(text).buffer;
    const res = await bridge.request(
      req({
        kind: "form",
        path: "/products/1/images",
        fields: { note: "hi" },
        files: [
          { field: "image", name: "a.png", type: "image/png", data: data("PNGDATA-ONE") },
          { field: "image", name: "b.png", type: "image/png", data: data("PNGDATA-TWO") },
        ],
      }),
    );
    expect(res).toMatchObject({ ok: true, json: { uploaded: true } });
    const body = s.requests[0]!.body.toString();
    expect(String(s.requests[0]!.headers["content-type"])).toMatch(/^multipart\/form-data; boundary=/);
    expect(body).toContain('filename="a.png"');
    expect(body).toContain("PNGDATA-ONE");
    expect(body).toContain("PNGDATA-TWO");
    expect(body).toContain('name="note"');
  });

  it("returns protected images as bytes plus content type", async () => {
    const s = await stub((_r, res) => {
      res.writeHead(200, { "content-type": "image/png" });
      res.end(Buffer.from([1, 2, 3, 4]));
    });
    const { bridge } = makeBridge(s.url);
    const res = await bridge.request(req({ kind: "blob", path: "/products/1/image" }));
    expect(res.ok && res.blob && new Uint8Array(res.blob.data)).toEqual(new Uint8Array([1, 2, 3, 4]));
    expect(res.ok && res.blob?.type).toBe("image/png");
  });

  it("sends the local token only to the embedded server after the address changes", async () => {
    const embedded = await stub((_r, res) => json(res, 200, {}));
    const other = await stub((_r, res) => json(res, 200, {}));
    const { bridge } = makeBridge(embedded.url);
    bridge.setServerAddress(other.url);
    await bridge.request(req({ kind: "json", path: "/health" }));
    expect(other.requests[0]?.headers["x-cashier-local-token"]).toBeUndefined();
    bridge.setServerAddress(embedded.url);
    await bridge.request(req({ kind: "json", path: "/health" }));
    expect(embedded.requests[0]?.headers["x-cashier-local-token"]).toBe(LOCAL);
  });

  it("maps connection failures, with no secrets in logs or errors", async () => {
    const s = await stub((_r, res) => json(res, 200, {}));
    const url = s.url;
    const { bridge, logs } = makeBridge(url, { accessKey: "LAN-KEY-123" });
    (bridge as unknown as { session: string }).session = SESSION;
    await new Promise<void>((r) => s.server.close(() => r()));
    const consoleSpy = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const res = await bridge.request(req({ kind: "json", path: "/health?token=none" }));
    consoleSpy.mockRestore();
    expect(res).toMatchObject({ ok: false, network: true });
    const dump = JSON.stringify([res, logs]);
    for (const secret of [SESSION, LOCAL, "LAN-KEY-123"]) expect(dump).not.toContain(secret);
  });

  it("server error logs hold status and code only, never the body", async () => {
    const s = await stub((_r, res) => json(res, 500, { code: "BOOM", message_ar: "خطأ", secret_dump: "RAW-BODY-SECRET" }));
    const { bridge, logs } = makeBridge(s.url);
    const res = await bridge.request(req({ kind: "json", path: "/x" }));
    expect(JSON.stringify([res, logs])).not.toContain("RAW-BODY-SECRET");
    expect(logs[0]).toEqual(["[Cashier API] response failed", { path: "/x", status: 500, code: "BOOM" }]);
  });

  it("cancels an in-flight request", async () => {
    const s = await stub(() => undefined); // never answers
    const { bridge } = makeBridge(s.url);
    const pending = bridge.request({ id: "slow1", kind: "json", path: "/slow" });
    await new Promise((r) => setTimeout(r, 60));
    bridge.cancel("slow1");
    expect(await pending).toMatchObject({ ok: false, aborted: true });
  });

  it("does not pair when secure storage is unavailable, and never contacts the server", async () => {
    const s = await stub((_r, res) => json(res, 201, { token: DEVICE }));
    const { bridge } = makeBridge(s.url, { store: memoryStore({ available: false }) });
    const res = await bridge.request(req({ kind: "json", path: "/devices/pair", method: "POST", body: {} }));
    expect(res).toMatchObject({ ok: false, error: { code: "SECURE_STORAGE_FAILED" } });
    expect(s.requests).toHaveLength(0);
  });

  it("reports a storage failure instead of keeping a token only in memory", async () => {
    const s = await stub((_r, res) => json(res, 201, { token: DEVICE }));
    const { bridge, store } = makeBridge(s.url, { store: memoryStore({ failSet: true }) });
    const res = await bridge.request(req({ kind: "json", path: "/devices/pair", method: "POST", body: {} }));
    expect(res).toMatchObject({ ok: false, error: { code: "SECURE_STORAGE_FAILED" } });
    expect(JSON.stringify(res)).not.toContain(DEVICE);
    expect(store.values.size).toBe(0);
    expect(bridge.state().device).toBe(false);
  });

  it("waits for the legacy migration, and blocks requests safely if it failed", async () => {
    const s = await stub((_r, res) => json(res, 200, {}));
    const { bridge } = makeBridge(s.url);
    let release!: () => void;
    bridge.holdUntil(new Promise<void>((r) => (release = r)));
    const pending = bridge.request(req({ kind: "json", path: "/health" }));
    await new Promise((r) => setTimeout(r, 40));
    expect(s.requests).toHaveLength(0);
    release();
    expect(await pending).toMatchObject({ ok: true });

    const failed = makeBridge(s.url);
    failed.bridge.holdUntil(Promise.reject(new Error("migration failed")));
    expect(await failed.bridge.request(req({ kind: "json", path: "/health" }))).toMatchObject({
      ok: false,
      error: { code: "SECURE_STORAGE_FAILED" },
    });
  });

  it("restores the device token from the store after a restart", async () => {
    const s = await stub((_r, res) => json(res, 200, {}));
    const store = memoryStore({ initial: { deviceToken: DEVICE } });
    const { bridge } = makeBridge(s.url, { store });
    await bridge.init();
    await bridge.request(req({ kind: "json", path: "/auth/me" }));
    expect(s.requests[0]?.headers["x-device-token"]).toBe(DEVICE);
  });
});
