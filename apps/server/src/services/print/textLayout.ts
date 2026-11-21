import { Resvg } from "@resvg/resvg-js";
import { fileURLToPath } from "node:url";
import path from "node:path";
import fs from "node:fs";

const here = path.dirname(fileURLToPath(import.meta.url));
const FONT_NAMES = ["Cairo-Regular.ttf", "Cairo-Bold.ttf"];

/** The server runs from source (tsx/vitest) AND bundled inside the Electron main bundle
 * (apps/desktop/out/main), so the font folder is searched in several places.
 * CASHIER_FONT_DIR wins; a packaged app can point it at its resources folder. */
function findFontDir(): string {
  const candidates = [
    process.env.CASHIER_FONT_DIR,
    path.resolve(here, "../../../assets/fonts"), // apps/server/src/services/print
    path.resolve(here, "../../../server/assets/fonts"), // apps/desktop/out/main (dev bundle)
    path.resolve(here, "assets/fonts"),
    path.resolve(here, "../assets/fonts"),
    path.resolve(process.cwd(), "apps/server/assets/fonts"),
    path.resolve(process.cwd(), "../server/assets/fonts"),
  ].filter((p): p is string => Boolean(p));
  const hit = candidates.find((dir) => FONT_NAMES.every((n) => fs.existsSync(path.join(dir, n))));
  if (!hit) throw new Error(`Cairo fonts not found. Looked in:\n${candidates.join("\n")}`);
  return hit;
}

let fontFilesCache: string[] | undefined;
export function fontFiles(): string[] {
  if (!fontFilesCache) {
    const dir = findFontDir();
    fontFilesCache = FONT_NAMES.map((n) => path.join(dir, n));
  }
  return fontFilesCache;
}
export const FONT_FAMILY = "Cairo";

/** Lazy: a missing font fails at first print, never at server start. */
export function resvgFontOptions() {
  return { fontFiles: fontFiles(), loadSystemFonts: false, defaultFontFamily: FONT_FAMILY };
}

/** resvg ignores the SVG `direction` attribute and picks the base direction from the first strong
 * character. Wrapping every string in RLE..PDF forces an Arabic (RTL) paragraph, so mixed
 * Arabic/Latin/digit text keeps the right order. Verified visually in tests. */
export const rtl = (s: string): string => `\u202B${s}\u202C`;

export function escapeXml(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

const widthCache = new Map<string, number>();

/** Rendered width in dots of one line of text (real shaping via resvg). */
export function measureText(text: string, size: number, bold = false): number {
  if (!text) return 0;
  const key = `${size}|${bold ? 1 : 0}|${text}`;
  const hit = widthCache.get(key);
  if (hit !== undefined) return hit;
  const svg =
    `<svg xmlns="http://www.w3.org/2000/svg" width="4000" height="${size * 3}">` +
    `<text x="2000" y="${size * 2}" text-anchor="middle" direction="rtl" font-family="${FONT_FAMILY}" ` +
    `font-size="${size}" font-weight="${bold ? 700 : 400}">${escapeXml(rtl(text))}</text></svg>`;
  const box = new Resvg(svg, { font: resvgFontOptions() }).getBBox();
  const w = box ? Math.ceil(box.width) : 0;
  widthCache.set(key, w);
  return w;
}

/** Greedy word wrap by measured width. A single over-long word is split by characters. */
export function wrapText(
  text: string,
  maxWidth: number,
  size: number,
  bold = false,
): string[] {
  const lines: string[] = [];
  for (const paragraph of text.split(/\r?\n/)) {
    const words = paragraph.split(/\s+/).filter(Boolean);
    if (words.length === 0) {
      lines.push("");
      continue;
    }
    let current = "";
    const push = () => {
      if (current) lines.push(current);
      current = "";
    };
    for (const word of words) {
      const candidate = current ? `${current} ${word}` : word;
      if (measureText(candidate, size, bold) <= maxWidth) {
        current = candidate;
        continue;
      }
      push();
      if (measureText(word, size, bold) <= maxWidth) {
        current = word;
        continue;
      }
      let piece = "";
      for (const ch of Array.from(word)) {
        if (piece && measureText(piece + ch, size, bold) > maxWidth) {
          lines.push(piece);
          piece = "";
        }
        piece += ch;
      }
      current = piece;
    }
    push();
  }
  return lines;
}
