import { describe, expect, it } from "vitest";
import { isSafeApiPath, parseRequest } from "./requestValidation.js";

describe("api path validation", () => {
  it.each(["/health", "/products/12/image?variant=thumb", "/print/preview/receipt"])("accepts %s", (p) =>
    expect(isSafeApiPath(p)).toBe(true),
  );
  it.each([
    "health",
    "//evil.example/x",
    "http://evil.example/x",
    "/a/../b",
    "/a/%2e%2e/b",
    "/a\\b",
    "/a\nb",
    "/a#frag",
    "",
  ])("rejects %j", (p) => expect(isSafeApiPath(p)).toBe(false));
});

describe("request parsing", () => {
  it("accepts a plain JSON request and defaults", () => {
    expect(parseRequest({ id: "r1", kind: "json", path: "/health" })).toMatchObject({
      kind: "json",
      method: "GET",
      clearOwner: true,
    });
  });

  it("never accepts headers or any other free field from the Renderer", () => {
    for (const key of ["headers", "x-owner-token", "url", "credentials"])
      expect(() => parseRequest({ id: "r1", kind: "json", path: "/health", [key]: { a: "b" } })).toThrow();
    expect(() =>
      parseRequest({ id: "r1", kind: "json", path: "/health", headers: { "x-device-token": "stolen" } }),
    ).toThrow();
  });

  it("rejects bad methods, bodies on GET and unknown kinds", () => {
    expect(() => parseRequest({ id: "r", kind: "json", path: "/x", method: "TRACE" })).toThrow();
    expect(() => parseRequest({ id: "r", kind: "json", path: "/x", body: {} })).toThrow();
    expect(() => parseRequest({ id: "r", kind: "blob", path: "/x", method: "DELETE" })).toThrow();
    expect(() => parseRequest({ id: "r", kind: "raw", path: "/x" })).toThrow();
    expect(() => parseRequest("nope")).toThrow();
  });

  it("validates uploads", () => {
    const ok = parseRequest({
      id: "u1",
      kind: "form",
      path: "/products/1/image",
      files: [{ field: "image", name: "a.png", type: "image/png", data: new ArrayBuffer(4) }],
    });
    expect(ok.kind).toBe("form");
    expect(() =>
      parseRequest({
        id: "u1",
        kind: "form",
        path: "/x",
        files: [{ field: "image", name: "a.png", type: "image/png", data: "not-bytes" }],
      }),
    ).toThrow();
    expect(() =>
      parseRequest({
        id: "u1",
        kind: "form",
        path: "/x",
        files: [{ field: "image", name: "a.png", type: "image/png", data: new ArrayBuffer(11 * 1024 * 1024) }],
      }),
    ).toThrow();
  });
});
