import { describe, expect, it } from "vitest";
import { selectConnection, type FetchLike } from "../src/lib/connection";
import { hmacSha256Hex, sha256Hex } from "../src/lib/sha256";

describe("server identity", () => {
  it("matches published SHA-256 and HMAC vectors", () => {
    expect(sha256Hex("abc")).toBe(
      "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad",
    );
    expect(hmacSha256Hex("Jefe", "what do ya want for nothing?")).toBe(
      "5bdcc146bf60754e6a042426089575c75a003f089d2739839dec58b964ec3843",
    );
  });

  const server =
    (knownToken: string): FetchLike =>
    async (url, init) => {
      let body: unknown = { ok: true };
      if (url.endsWith("/server-proof")) {
        const { nonce } = JSON.parse(String(init?.body)) as { nonce: string };
        body = { proof: hmacSha256Hex(sha256Hex(knownToken), `server:${nonce}`) };
      }
      return { ok: true, status: 200, json: async () => body };
    };

  it("accepts the paired server only", async () => {
    const urls = { lan: "http://10.0.0.2:3000" };
    expect(await selectConnection(server("mine"), urls, 1000, "mine")).toBe("lan");
    expect(await selectConnection(server("stranger"), urls, 1000, "mine")).toBe("none");
  });
});
