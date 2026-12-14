// @ts-nocheck - reads source file as text (no Node types in mobile tsconfig)
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

// Server-allowed supplier routes (apps/server/src/routes/suppliersRoutes.ts).
const ALLOWED = [
  /^\/suppliers$/,
  /^\/suppliers\/\$\{id\}$/,
  /^\/suppliers\/\$\{id\}\/status$/,
  /^\/suppliers\/\$\{id\}\/summary$/,
  /^\/suppliers\/\$\{id\}\/purchases$/,
  /^\/suppliers\/\$\{id\}\/top-products$/,
  /^\/suppliers\/\$\{id\}\/phones$/,
  /^\/suppliers\/\$\{id\}\/payments$/,
  /^\/suppliers\/\$\{id\}\/statement$/,
  /^\/suppliers\/debts$/,
  /^\/suppliers\/schedule\/overdue-alert$/,
  /^\/suppliers\/\$\{id\}\/schedule$/,
  /^\/suppliers\/\$\{id\}\/schedule\/\$\{scheduleId\}$/,
  /^\/suppliers\/\$\{id\}\/schedule\/\$\{scheduleId\}\/postpone$/,
  /^\/suppliers\/\$\{id\}\/schedule\/\$\{scheduleId\}\/cancel$/,
];

function extractSupplierPaths(source: string): string[] {
  const paths = new Set<string>();
  const re = /[`"'](\/suppliers[^`"'?]*)/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(source))) {
    let raw = (m[1] ?? "").trim();
    if (!raw) continue;
    raw = raw.replace(/\$\{scheduleId\}/g, "${scheduleId}");
    raw = raw.replace(/\$\{id\}/g, "${id}");
    raw = raw.replace(/\$\{[^}]+\}.*/g, ""); // dynamic tail like ${suffix ...}
    raw = raw.replace(/\/+$/g, "");
    if (raw === "/suppliers" || raw.startsWith("/suppliers/")) paths.add(raw);
  }
  return [...paths];
}

describe("mobile supplier API paths", () => {
  it("every /suppliers path in api.ts matches an allowed server route", () => {
    const apiPath = join(__dirname, "../src/lib/api.ts");
    const source = readFileSync(apiPath, "utf8");
    const used = extractSupplierPaths(source);
    expect(used.length).toBeGreaterThan(0);
    const unknown = used.filter((p) => !ALLOWED.some((rx) => rx.test(p)));
    expect(unknown).toEqual([]);
  });
});
