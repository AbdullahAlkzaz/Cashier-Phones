// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const SERVER_DATE = "Wed, 01 Jan 2026 10:00:00 GMT";

function fakeResponse(): Response {
  return {
    ok: true,
    status: 200,
    headers: {
      get: (name: string) =>
        name.toLowerCase() === "date" ? SERVER_DATE : null,
    },
    text: async () => "{}",
  } as unknown as Response;
}

let fetchMock: ReturnType<typeof vi.fn>;

beforeEach(() => {
  vi.resetModules();
  localStorage.clear();
  (window as unknown as { cashier?: unknown }).cashier = {
    apiBase: "http://127.0.0.1:4800",
    deviceName: "الصيانة",
    accessKey: "LAN-SECRET",
    localSetupToken: "",
  };
  fetchMock = vi.fn(async () => fakeResponse());
  vi.stubGlobal("fetch", fetchMock);
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

function sentHeaders(index = 0): Record<string, string> {
  const init = fetchMock.mock.calls[index]?.[1] as RequestInit | undefined;
  return (init?.headers ?? {}) as Record<string, string>;
}

describe("desktop api identity headers", () => {
  it("keeps the LAN key until a device token is stored, then never sends both", async () => {
    const { api, setDeviceToken } = await import("./api");

    await api("/health");
    expect(sentHeaders(0)["x-access-key"]).toBe("LAN-SECRET");
    expect(sentHeaders(0)["x-device-token"]).toBeUndefined();

    setDeviceToken("device-token");
    await api("/health");
    expect(sentHeaders(1)["x-device-token"]).toBe("device-token");
    expect(sentHeaders(1)["x-access-key"]).toBeUndefined();
  });

  it("never logs the LAN key", async () => {
    const log = vi.spyOn(console, "info").mockImplementation(() => {});
    const { api } = await import("./api");
    await api("/health");
    const logged = log.mock.calls.flat().join(" ");
    expect(logged).not.toContain("LAN-SECRET");
  });

  it("keeps a server clock offset from the Date header", async () => {
    const { api, getServerClockOffset, isServerClockKnown } = await import(
      "./api"
    );
    expect(isServerClockKnown()).toBe(false);
    await api("/health");
    expect(isServerClockKnown()).toBe(true);
    const serverNow = getServerClockOffset() + Date.now();
    expect(Math.abs(serverNow - Date.parse(SERVER_DATE))).toBeLessThan(2000);
  });

  it("stays unknown when the Date header is not readable", async () => {
    fetchMock.mockResolvedValueOnce({
      ok: true,
      status: 200,
      headers: { get: () => null },
      text: async () => "{}",
    } as unknown as Response);
    const { api, getServerClockOffset, isServerClockKnown } = await import(
      "./api"
    );
    await api("/health");
    expect(isServerClockKnown()).toBe(false);
    expect(getServerClockOffset()).toBe(0);
  });
});
