import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createSecretStore, SecretStoreError } from "./secretStore.js";
import { fakeCipher } from "./testSupport.js";

let dir: string;
beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "cashier-secrets-"));
});
afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

describe("secret store", () => {
  it("stores a secret encrypted and restores it after a restart", async () => {
    await createSecretStore(dir, fakeCipher()).set("deviceToken", "device-secret-value-123");
    const reopened = createSecretStore(dir, fakeCipher());
    expect(await reopened.get("deviceToken")).toBe("device-secret-value-123");
    const raw = fs.readFileSync(path.join(dir, "cashier-secret-deviceToken.enc"));
    expect(raw.toString()).not.toContain("device-secret-value-123");
    expect(fs.statSync(path.join(dir, "cashier-secret-deviceToken.enc")).mode & 0o077).toBe(0);
  });

  it("returns undefined for a missing secret", async () => {
    expect(await createSecretStore(dir, fakeCipher()).get("deviceToken")).toBeUndefined();
  });

  it("refuses to write and leaves no file when secure storage is unavailable", async () => {
    const store = createSecretStore(dir, fakeCipher({ available: false }));
    await expect(store.set("deviceToken", "never-written-in-plain")).rejects.toMatchObject({
      code: "UNAVAILABLE",
    });
    expect(fs.readdirSync(dir)).toEqual([]);
  });

  it("keeps the previous value when the new one cannot be verified", async () => {
    await createSecretStore(dir, fakeCipher()).set("deviceToken", "first-value-aaaaaaaa");
    const broken = createSecretStore(dir, fakeCipher({ corruptEncrypt: true }));
    await expect(broken.set("deviceToken", "second-value-bbbbbbb")).rejects.toBeInstanceOf(
      SecretStoreError,
    );
    expect(await createSecretStore(dir, fakeCipher()).get("deviceToken")).toBe("first-value-aaaaaaaa");
    expect(fs.readdirSync(dir).some((name) => name.endsWith(".tmp"))).toBe(false);
  });

  it("fails loudly, without deleting the file, when decryption fails", async () => {
    await createSecretStore(dir, fakeCipher()).set("deviceToken", "keep-me-aaaaaaaaaa");
    const failing = createSecretStore(dir, fakeCipher({ failDecrypt: true }));
    await expect(failing.get("deviceToken")).rejects.toMatchObject({ code: "DECRYPT_FAILED" });
    expect(fs.existsSync(path.join(dir, "cashier-secret-deviceToken.enc"))).toBe(true);
  });

  it("rejects unknown secret names", async () => {
    const store = createSecretStore(dir, fakeCipher());
    await expect(store.set("other" as never, "x")).rejects.toThrow();
  });
});
