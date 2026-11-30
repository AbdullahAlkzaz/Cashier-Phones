import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { loadOrCreateLocalSetupToken } from "./localToken.js";

describe("local Cashier PC token", () => {
  it("survives restarts so one local device row is reused", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "cashier-token-"));
    try {
      const first = loadOrCreateLocalSetupToken(dir);
      const second = loadOrCreateLocalSetupToken(dir);
      expect(second).toBe(first);
      expect(fs.readFileSync(path.join(dir, "cashier-local-token"), "utf8")).toBe(first);
      expect(first).toMatch(/^[a-f0-9]{64}$/);
      expect(fs.statSync(path.join(dir, "cashier-local-token")).mode & 0o077).toBe(0);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});
