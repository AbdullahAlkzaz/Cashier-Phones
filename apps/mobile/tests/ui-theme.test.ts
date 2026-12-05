// @ts-expect-error node types unavailable in mobile tsconfig
import fs from "node:fs";
// @ts-expect-error node types unavailable in mobile tsconfig
import path from "node:path";
import { describe, expect, it } from "vitest";
import { desktopTheme, statusColors } from "../src/theme/tokens";
import { getStepperState } from "../src/theme/stepper";

function repoRoot(): string {
  // tests run from apps/mobile
  return path.resolve(process.cwd(), "../..");
}

describe("theme tokens", () => {
  it("match desktop tailwind theme values", () => {
    const configPath = path.join(repoRoot(), "apps/desktop/tailwind.config.js");
    const src = fs.readFileSync(configPath, "utf8");
    expect(src).toContain(desktopTheme.colors.brand.DEFAULT);
    expect(src).toContain(desktopTheme.colors.brand.dark);
    expect(src).toContain(desktopTheme.colors.brand.soft);
    expect(src).toContain(desktopTheme.colors.navy.DEFAULT);
    expect(src).toContain(desktopTheme.colors.navy.light);
    expect(src).toContain(desktopTheme.colors.surface);
    expect(src).toContain(desktopTheme.colors.line);

    expect(desktopTheme).toEqual({
      fontFamily: {
        sans: ['"IBM Plex Sans Arabic"', "Cairo", "Segoe UI", "Tahoma", "sans-serif"],
      },
      colors: {
        brand: { DEFAULT: "#2F55D4", dark: "#2447B8", soft: "#EEF2FF" },
        navy: { DEFAULT: "#0f1d35", light: "#18294a" },
        surface: "#F6F7FB",
        line: "#D5DBE9",
      },
      borderRadius: { xl: "12px" },
    });
  });
});

describe("StatusChip variants", () => {
  it("has the required desktop palette statuses", () => {
    expect(statusColors.available.label).toBe("متاح");
    expect(statusColors.low.label).toBe("منخفض");
    expect(statusColors.out.label).toBe("نفد");
    expect(statusColors.in_progress.label).toBe("جارٍ");
    expect(statusColors.canceled.label).toBe("ملغى");
    expect(statusColors.available.fg).toBe("#16803C");
    expect(statusColors.out.fg).toBe("#C62828");
  });
});

describe("Stepper states", () => {
  const steps = [
    { key: "a", label: "A" },
    { key: "b", label: "B" },
    { key: "c", label: "C" },
  ];

  it("marks done/current/pending around current step", () => {
    expect(getStepperState(steps, "b", 0)).toBe("done");
    expect(getStepperState(steps, "b", 1)).toBe("current");
    expect(getStepperState(steps, "b", 2)).toBe("pending");
  });

  it("returns pending when current key is unknown", () => {
    expect(getStepperState(steps, "missing", 0)).toBe("pending");
    expect(getStepperState(steps, "missing", 2)).toBe("pending");
  });
});

describe("no hex color literals outside theme", () => {
  it("keeps color literals inside src/theme only", () => {
    const root = path.join(repoRoot(), "apps/mobile/src");
    const files: string[] = [];
    const walk = (dir: string) => {
      for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) {
          if (full.includes(`${path.sep}theme${path.sep}`) || full.endsWith(`${path.sep}theme`)) continue;
          walk(full);
        } else if (/\.(ts|tsx)$/.test(entry.name)) {
          files.push(full);
        }
      }
    };
    walk(root);
    const offenders: string[] = [];
    const hex = /#[0-9A-Fa-f]{3,8}\b/g;
    for (const file of files) {
      const text = fs.readFileSync(file, "utf8");
      if (hex.test(text)) offenders.push(path.relative(repoRoot(), file));
      hex.lastIndex = 0;
    }
    expect(offenders).toEqual([]);
  });
});
