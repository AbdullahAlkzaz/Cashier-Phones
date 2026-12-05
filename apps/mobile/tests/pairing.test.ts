import { describe, expect, it, vi } from "vitest";
import { parsePairLink } from "@cashier/shared";
import {
  interpretQrScan,
  pairFromScannedLink,
  resolvePairingMode,
  type ServerInfo,
} from "../src/lib/pairingFlow";

describe("QR pairing link parsing", () => {
  it("accepts a valid cashier pairing link", () => {
    expect(
      parsePairLink(
        "cashier://pair?v=1&code=123456&id=srv-1&name=%D9%85%D8%AD%D9%84&lan=http%3A%2F%2F192.168.1.2%3A3000&remote=https%3A%2F%2Ft.example.com",
      ),
    ).toEqual({
      code: "123456",
      address: "http://192.168.1.2:3000",
      lanUrl: "http://192.168.1.2:3000",
      remoteUrl: "https://t.example.com",
      serverId: "srv-1",
      serverName: "محل",
    });
  });

  it("accepts a link with optional parts missing", () => {
    expect(parsePairLink("cashier://pair?v=1&code=654321")).toEqual({
      code: "654321",
      address: "",
    });
  });

  it("rejects wrong scheme or wrong version", () => {
    expect(parsePairLink("https://pair?v=1&code=123456")).toBeNull();
    expect(parsePairLink("cashier://other?v=1&code=123456")).toBeNull();
    expect(parsePairLink("cashier://pair?v=2&code=123456")).toBeNull();
    expect(parsePairLink("cashier://pair?code=123456")).toBeNull();
  });
});

describe("pairFromScannedLink", () => {
  it("blocks the pair request when server_id differs", async () => {
    const fetcher = vi.fn(async () => ({
      ok: true,
      status: 200,
      json: async () => ({ server_id: "srv-other", name: "آخر" }),
    }));
    const pair = vi.fn();

    await expect(
      pairFromScannedLink(
        { fetcher, pair },
        {
          code: "123456",
          address: "http://192.168.1.2:3000",
          lanUrl: "http://192.168.1.2:3000",
          serverId: "srv-expected",
        },
      ),
    ).rejects.toMatchObject({ code: "SERVER_MISMATCH" });

    expect(pair).not.toHaveBeenCalled();
  });

  it("pairs after server identity is verified", async () => {
    const fetcher = vi.fn(async () => ({
      ok: true,
      status: 200,
      json: async () => ({ server_id: "srv-1", name: "المحل" }),
    }));
    const pair = vi.fn(async () => ({
      token: "dev-token",
      server: {
        server_id: "srv-1",
        name: "المحل",
        lan_url: "http://192.168.1.2:3000",
        remote_url: "",
      },
    }));

    const result = await pairFromScannedLink(
      { fetcher, pair },
      {
        code: "123456",
        address: "http://192.168.1.2:3000",
        lanUrl: "http://192.168.1.2:3000",
        serverId: "srv-1",
      },
    );

    expect(pair).toHaveBeenCalledWith("http://192.168.1.2:3000", "123456");
    expect(result.token).toBe("dev-token");
  });
});

describe("scan handler", () => {
  it("fires once for the first valid QR and ignores repeats", () => {
    const raw = "cashier://pair?v=1&code=123456&id=srv-1";
    const first = interpretQrScan(raw, false);
    expect(first.action).toBe("pair");

    const second = interpretQrScan(raw, true);
    expect(second.action).toBe("ignore");

    const invalid = interpretQrScan("not-a-cashier-qr", false);
    expect(invalid.action).toBe("invalid");
  });
});

describe("permission-denied fallback", () => {
  it("falls back to manual when camera permission is denied", () => {
    expect(resolvePairingMode("scan", { granted: false, canAskAgain: false })).toBe(
      "manual",
    );
    expect(resolvePairingMode("scan", { granted: false, canAskAgain: true })).toBe(
      "scan",
    );
    expect(resolvePairingMode("scan", { granted: true, canAskAgain: true })).toBe(
      "scan",
    );
  });
});
