import { describe, expect, it } from "vitest";
import {
  clockOffsetMs,
  formatCountdown,
  parsePairLink,
  remainingSeconds,
} from "./pairing";
import { normalizeServerAddress } from "./connection";

describe("parsePairLink", () => {
  it("reads every part of a full pairing link", () => {
    expect(
      parsePairLink(
        "cashier://pair?v=1&code=123456&id=srv-1&name=%D9%85%D8%AD%D9%84&lan=http%3A%2F%2F192.168.1.9%3A4800&remote=https%3A%2F%2Ftunnel.example.com",
      ),
    ).toEqual({
      code: "123456",
      address: "http://192.168.1.9:4800",
      lanUrl: "http://192.168.1.9:4800",
      remoteUrl: "https://tunnel.example.com",
      serverId: "srv-1",
      serverName: "محل",
    });
  });

  it("accepts a link with the optional parts missing", () => {
    expect(parsePairLink("cashier://pair?v=1&code=654321")).toEqual({
      code: "654321",
      address: "",
    });
    expect(
      parsePairLink(
        "cashier://pair?v=1&code=654321&lan=http%3A%2F%2F10.0.0.2%3A4800",
      ),
    ).toMatchObject({
      code: "654321",
      address: "http://10.0.0.2:4800",
      lanUrl: "http://10.0.0.2:4800",
    });
  });

  it("falls back to the remote URL when the LAN address is missing", () => {
    expect(
      parsePairLink(
        "cashier://pair?v=1&code=111222&remote=https%3A%2F%2Fshop.example.com",
      ),
    ).toMatchObject({
      code: "111222",
      address: "https://shop.example.com",
      remoteUrl: "https://shop.example.com",
    });
  });

  it("accepts Arabic-Indic digits in the code", () => {
    expect(parsePairLink("cashier://pair?v=1&code=١٢٣٤٥٦")?.code).toBe(
      "123456",
    );
  });

  it("rejects anything that is not a complete pairing link", () => {
    expect(parsePairLink("")).toBeNull();
    expect(parsePairLink("https://example.com/?v=1&code=123456")).toBeNull();
    expect(parsePairLink("cashier://other?v=1&code=123456")).toBeNull();
    expect(parsePairLink("cashier://pair?v=1")).toBeNull();
    expect(parsePairLink("cashier://pair?v=1&code=12345")).toBeNull();
    expect(parsePairLink("cashier://pair?v=1&code=abcdef")).toBeNull();
    expect(parsePairLink("cashier://pair?v=2&code=123456")).toBeNull();
    expect(parsePairLink("cashier://pair?code=123456")).toBeNull();
  });
});

describe("server address", () => {
  it("adds http and trims trailing slashes", () => {
    expect(normalizeServerAddress(" 192.168.1.9:4800/ ")).toBe(
      "http://192.168.1.9:4800",
    );
    expect(normalizeServerAddress("https://shop.example.com/")).toBe(
      "https://shop.example.com",
    );
  });

  it("rejects empty or non-http addresses in Arabic", () => {
    expect(() => normalizeServerAddress("  ")).toThrow("أدخل عنوان جهاز الكاشير");
    expect(() => normalizeServerAddress("ftp://shop")).toThrow(
      "العنوان يجب أن يبدأ",
    );
  });
});

describe("pairing countdown", () => {
  it("uses the server clock offset instead of the device clock", () => {
    const clientNow = Date.parse("2026-01-01T10:00:00.000Z");
    const offset = clockOffsetMs(
      new Date(clientNow + 60_000).toUTCString(),
      clientNow,
    );
    expect(offset).toBe(60_000);
    expect(
      remainingSeconds(
        "2026-01-01T10:02:10.000Z",
        offset,
        clientNow,
      ),
    ).toBe(70);
  });

  it("never goes below zero and ignores a missing Date header", () => {
    expect(clockOffsetMs(null, 0)).toBe(0);
    expect(clockOffsetMs("not-a-date", 0)).toBe(0);
    expect(remainingSeconds("2025-12-31T23:59:59.000Z", 0, Date.now())).toBe(0);
  });

  it("falls back safely when server clock is unknown by expiring 10s early", () => {
    const clientNow = Date.parse("2026-01-01T10:00:00.000Z");
    const expiresAt = "2026-01-01T10:00:08.000Z"; // 8s left on device clock
    expect(remainingSeconds(expiresAt, 0, clientNow)).toBe(8);
    // Unknown server clock => assume server is ahead; expire early.
    expect(remainingSeconds(expiresAt, 10_000, clientNow)).toBe(0);
  });

  it("formats the remaining time as minutes and seconds", () => {
    expect(formatCountdown(300)).toBe("05:00");
    expect(formatCountdown(65)).toBe("01:05");
    expect(formatCountdown(-4)).toBe("00:00");
  });
});
