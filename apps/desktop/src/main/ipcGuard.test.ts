import { describe, expect, it } from "vitest";
import { createTrustedUrlMatcher, isTrustedSender } from "./ipcGuard.js";

const INDEX = "file:///Applications/Cashier.app/Contents/Resources/app/out/renderer/index.html";

describe("trusted renderer url", () => {
  it("packaged: only the bundled index.html", () => {
    const trusted = createTrustedUrlMatcher({ indexFileUrl: INDEX });
    expect(trusted(INDEX)).toBe(true);
    expect(trusted(`${INDEX}#/x`)).toBe(true);
    expect(trusted("file:///tmp/evil.html")).toBe(false);
    expect(trusted("data:text/html,hi")).toBe(false);
    expect(trusted("https://evil.example/")).toBe(false);
    expect(trusted("http://127.0.0.1:5173/")).toBe(false);
  });
  it("development: only the dev server origin", () => {
    const trusted = createTrustedUrlMatcher({ devServerUrl: "http://127.0.0.1:5173", indexFileUrl: INDEX });
    expect(trusted("http://127.0.0.1:5173/")).toBe(true);
    expect(trusted("http://127.0.0.1:9999/")).toBe(false);
    expect(trusted(INDEX)).toBe(false);
  });
});

describe("trusted sender", () => {
  const policy = { webContentsId: 7, isTrustedUrl: (u: string) => u === "app://ok" };
  it("accepts only the app window's top frame at a trusted url", () => {
    expect(isTrustedSender({ webContentsId: 7, frameUrl: "app://ok", isMainFrame: true }, policy)).toBe(true);
    expect(isTrustedSender({ webContentsId: 8, frameUrl: "app://ok", isMainFrame: true }, policy)).toBe(false);
    expect(isTrustedSender({ webContentsId: 7, frameUrl: "app://ok", isMainFrame: false }, policy)).toBe(false);
    expect(isTrustedSender({ webContentsId: 7, frameUrl: "https://evil", isMainFrame: true }, policy)).toBe(false);
    expect(isTrustedSender({ webContentsId: 7, frameUrl: undefined, isMainFrame: true }, policy)).toBe(false);
    expect(isTrustedSender({ webContentsId: 7, frameUrl: "app://ok", isMainFrame: true }, { ...policy, webContentsId: undefined })).toBe(false);
  });
});
