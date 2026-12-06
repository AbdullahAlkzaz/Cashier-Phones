import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { loadOrCreateLocalSetupToken } from "./localToken.js";
import { createSecretStore } from "./secretStore.js";
import { fakeCipher } from "./testSupport.js";

let dir: string;
beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "cashier-token-"));
});
afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

const LEGACY = "a".repeat(64);
const legacyFile = () => path.join(dir, "cashier-local-token");

describe("local Cashier PC token", () => {
  it("survives restarts so one local device row is reused, and is never stored in plaintext", async () => {
    const store = () => createSecretStore(path.join(dir, "secrets"), fakeCipher());
    const first = await loadOrCreateLocalSetupToken(dir, store());
    const second = await loadOrCreateLocalSetupToken(dir, store());
    expect(second).toBe(first);
    expect(first).toMatch(/^[a-f0-9]{64}$/);
    expect(fs.existsSync(legacyFile())).toBe(false);
    for (const name of fs.readdirSync(path.join(dir, "secrets")))
      expect(fs.readFileSync(path.join(dir, "secrets", name)).toString()).not.toContain(first);
  });

  it("migrates the old plaintext file and removes it only after the encrypted copy verified", async () => {
    fs.writeFileSync(legacyFile(), LEGACY, { mode: 0o600 });
    const store = createSecretStore(path.join(dir, "secrets"), fakeCipher());
    expect(await loadOrCreateLocalSetupToken(dir, store)).toBe(LEGACY);
    expect(fs.existsSync(legacyFile())).toBe(false);
    expect(await store.get("localSetupToken")).toBe(LEGACY);
  });

  it("keeps the old file and fails when secure storage is unavailable", async () => {
    fs.writeFileSync(legacyFile(), LEGACY, { mode: 0o600 });
    const store = createSecretStore(path.join(dir, "secrets"), fakeCipher({ available: false }));
    await expect(loadOrCreateLocalSetupToken(dir, store)).rejects.toBeDefined();
    expect(fs.readFileSync(legacyFile(), "utf8")).toBe(LEGACY);
  });

  it("keeps the old file when the encrypted copy cannot be verified", async () => {
    fs.writeFileSync(legacyFile(), LEGACY, { mode: 0o600 });
    const store = createSecretStore(path.join(dir, "secrets"), fakeCipher({ corruptEncrypt: true }));
    await expect(loadOrCreateLocalSetupToken(dir, store)).rejects.toBeDefined();
    expect(fs.existsSync(legacyFile())).toBe(true);
  });

  it("rejects a damaged legacy file without touching it", async () => {
    fs.writeFileSync(legacyFile(), "not-a-token");
    const store = createSecretStore(path.join(dir, "secrets"), fakeCipher());
    await expect(loadOrCreateLocalSetupToken(dir, store)).rejects.toThrow();
    expect(fs.readFileSync(legacyFile(), "utf8")).toBe("not-a-token");
  });
});
