import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

/** Repo root derived from this module so the guard works from any package cwd. */
const repoRoot = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "../../../..",
);
const appsRoot = path.join(repoRoot, "apps");

/** True for anything under apps/<name>/data, where the real shop DB lives. */
export function isAppDataPath(input: string): boolean {
  if (input === ":memory:") return false;
  const resolved = path.resolve(input);
  const relative = path.relative(appsRoot, resolved);
  if (
    !relative ||
    relative === ".." ||
    relative.startsWith(`..${path.sep}`) ||
    path.isAbsolute(relative)
  )
    return false;
  const parts = relative.split(path.sep);
  return parts.length >= 2 && parts[1] === "data";
}

/** Vitest-only guard: never open, back up, or restore the real application data. */
export function assertNotAppDataPath(input: string, label = "المسار"): void {
  if (!process.env.VITEST) return;
  if (isAppDataPath(input)) {
    throw new Error(
      `لا يمكن لاختبارات Vitest فتح بيانات التطبيق الحقيقية (${label}): ${path.resolve(input)}`,
    );
  }
}

export function testAppDataRoots(): { desktop: string; server: string } {
  return {
    desktop: path.join(appsRoot, "desktop", "data"),
    server: path.join(appsRoot, "server", "data"),
  };
}

let sharedTestDataDir: string | undefined;

/** One temp folder per Vitest process for tests that omit dataDir/imageDir. */
export function vitestDataDir(): string {
  if (!sharedTestDataDir) {
    sharedTestDataDir = fs.mkdtempSync(path.join(os.tmpdir(), "cashier-vitest-data-"));
    fs.mkdirSync(path.join(sharedTestDataDir, "images"), { recursive: true });
  }
  return sharedTestDataDir;
}
