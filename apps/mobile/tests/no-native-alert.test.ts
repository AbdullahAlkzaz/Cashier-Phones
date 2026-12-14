// @ts-nocheck - uses Node fs; the mobile tsconfig has no Node types.
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

// Native Alert.alert is banned: use FeedbackProvider (useFeedback().toast/confirm).
// Any justified exception must be listed here with a reason.
const ALLOWED: Record<string, string> = {
  // "src/example.ts": "system permission dialog requires native Alert"
};

function sources(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const full = join(dir, name);
    if (statSync(full).isDirectory()) return name === "node_modules" ? [] : sources(full);
    return /\.(ts|tsx)$/.test(name) && !name.includes(".bak") ? [full] : [];
  });
}

describe("native alerts", () => {
  it("does not use Alert.alert outside declared exceptions", () => {
    const root = join(__dirname, "..");
    const files = [...sources(join(root, "src")), join(root, "App.tsx")];
    const offenders = files
      .filter((file) => !Object.keys(ALLOWED).some((suffix) => file.endsWith(suffix)))
      .filter((file) => /\bAlert\.alert\s*\(/.test(readFileSync(file, "utf8")));
    expect(offenders).toEqual([]);
  });
});
