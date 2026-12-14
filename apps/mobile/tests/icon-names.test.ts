// @ts-nocheck - uses Node fs; the mobile tsconfig has no Node types.
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { ICON_DATA } from "../src/components/iconData";

// An icon name that is not in ICON_DATA renders nothing, so a typo silently removes the icon.
// This test collects the literal names used across the app and fails on any unknown one.

function sources(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const full = join(dir, name);
    if (statSync(full).isDirectory()) return name === "node_modules" ? [] : sources(full);
    return /\.(ts|tsx)$/.test(name) && !name.includes(".bak") ? [full] : [];
  });
}

const ICON_PROP = /\bicon\s*[:=]\s*["']([a-z0-9-]+)["']/g;
const ICON_COMPONENT = /<Icon\b[^>]*?\bname\s*=\s*["']([a-z0-9-]+)["']/g;
const ICON_BRACES = /<Icon\b[^>]*?\bname\s*=\s*\{([^}]*)\}/g;
const QUOTED = /["']([a-z0-9-]+)["']/g;
const ICON_FUNCTION = /function\s+\w*Icon\b[\s\S]*?\n}/g;
const RETURNED = /return\s+["']([a-z0-9-]+)["']/g;

function collect(source: string): string[] {
  const names: string[] = [];
  for (const match of source.matchAll(ICON_PROP)) names.push(match[1]);
  for (const match of source.matchAll(ICON_COMPONENT)) names.push(match[1]);
  for (const match of source.matchAll(ICON_BRACES)) {
    for (const quoted of match[1].matchAll(QUOTED)) names.push(quoted[1]);
  }
  // Small helpers such as `methodIcon()` return literal icon names instead of props.
  for (const block of source.matchAll(ICON_FUNCTION)) {
    for (const returned of block[0].matchAll(RETURNED)) names.push(returned[1]);
  }
  return names;
}

describe("icon names", () => {
  it("every icon used in apps/mobile exists in ICON_DATA", () => {
    const root = join(__dirname, "..");
    const files = [...sources(join(root, "src")), join(root, "App.tsx")];
    const used = new Set<string>();
    for (const file of files) {
      for (const name of collect(readFileSync(file, "utf8"))) used.add(name);
    }
    const unknown = [...used].filter((name) => !(name in ICON_DATA)).sort();
    expect(unknown).toEqual([]);
  });
});
