import { describe, expect, it } from "vitest";
import { readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

// Built in parts so this test file itself cannot trip the scan.
const TYPOS = ["المو" + "دد", "الدف" + "ح", "المدفو" + "د", "مصر" + "وح", "الرصي" + "ح"];

function collectFiles(dir: string): string[] {
  const out: string[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) out.push(...collectFiles(full));
    else if (/\.(ts|tsx)$/.test(entry.name)) out.push(full);
  }
  return out;
}

describe("Arabic spelling — common misspellings in apps/desktop/src", () => {
  it("no common misspellings", () => {
    const root = join(dirname(fileURLToPath(import.meta.url)), "..", ".."); // apps/desktop/src
    const bad: string[] = [];
    for (const file of collectFiles(root)) {
      const text = readFileSync(file, "utf8");
      for (const typo of TYPOS) if (text.includes(typo)) bad.push(`${file}: ${typo}`);
    }
    expect(bad).toEqual([]);
  });
});
