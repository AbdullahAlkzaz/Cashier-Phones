// @ts-nocheck - uses Node fs; the mobile tsconfig has no Node types.
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

// Screen roots must be transparent so AppBackground blobs show through.
// Allowed solid backgrounds: cards/rows/sheets/buttons (not root containers).
function sources(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const full = join(dir, name);
    if (statSync(full).isDirectory()) return name === "node_modules" ? [] : sources(full);
    return /\.(ts|tsx)$/.test(name) && !name.includes(".bak") ? [full] : [];
  });
}

describe("screen background", () => {
  it("keeps screen root containers transparent (no solid surface root)", () => {
    const root = join(__dirname, "..");
    const files = sources(join(root, "src"));
    const offenders = files.filter((file) => {
      const text = readFileSync(file, "utf8");
      return /\b(?:root|modalRoot|screenRoot)\s*:\s*\{[^}]*backgroundColor\s*:\s*colors\.surface/.test(text);
    });
    expect(offenders).toEqual([]);
  });
});
