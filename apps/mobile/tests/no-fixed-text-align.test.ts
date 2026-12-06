// @ts-nocheck - uses Node fs; the mobile tsconfig has no Node types.
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

// On Android with real RTL, textAlign "right" renders on the LEFT. Leave the default alignment.
function sources(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const full = join(dir, name);
    if (statSync(full).isDirectory()) return name === "node_modules" ? [] : sources(full);
    return /\.(ts|tsx)$/.test(name) && !name.includes(".bak") ? [full] : [];
  });
}

describe("text alignment", () => {
  it("does not hard-code textAlign right", () => {
    const root = join(__dirname, "..");
    const files = [...sources(join(root, "src")), join(root, "App.tsx")];
    const offenders = files.filter((file) =>
      /textAlign\s*[:=]\s*\{?\s*["']right["']/.test(readFileSync(file, "utf8")),
    );
    expect(offenders).toEqual([]);
  });
});
