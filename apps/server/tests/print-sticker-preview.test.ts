import { describe, expect, it } from "vitest";
import fs from "node:fs";
import sharp from "sharp";
import { fileURLToPath } from "node:url";
import { renderSticker } from "../src/services/print/stickerRenderer.js";
import { mmToDots } from "../src/services/print/tspl.js";

const data = {
  number: 10258,
  customerName: "أحمد محمد",
  fault: "شاشة لا تعمل وتحتاج فحص",
};

const logoSvg =
  '<svg xmlns="http://www.w3.org/2000/svg" width="120" height="120"><circle cx="60" cy="60" r="55" fill="#000"/><circle cx="60" cy="60" r="25" fill="#fff"/></svg>';

describe("sticker preview (writes PNGs to tests/.out)", () => {
  for (const [w, h] of [[30, 40], [40, 30], [50, 30]] as const) {
    for (const withLogo of [false, true]) {
      it(`${w}x${h} mm ${withLogo ? "with logo" : "no logo"}`, async () => {
        const logo = withLogo
          ? { logoPng: await sharp(Buffer.from(logoSvg)).png().toBuffer(), logoWidth: 120, logoHeight: 120 }
          : {};
        const { png, bitmap } = renderSticker({ ...data, ...logo }, mmToDots(w), mmToDots(h));
        expect(bitmap.width).toBe(mmToDots(w));
        expect(bitmap.height).toBe(mmToDots(h));
        const dir = fileURLToPath(new URL("./.out/", import.meta.url));
        fs.mkdirSync(dir, { recursive: true });
        fs.writeFileSync(`${dir}sticker-${w}x${h}${withLogo ? "-logo" : ""}.png`, png);
      });
    }
  }
});
