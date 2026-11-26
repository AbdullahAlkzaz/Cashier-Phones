import { describe, expect, it } from "vitest";
import { renderSticker, STICKER_SAFE_MARGIN } from "../src/services/print/stickerRenderer.js";

const W = 240;
const H = 320;
const SAFE = STICKER_SAFE_MARGIN; // 16

function blackBounds(bitmap: { width: number; height: number; data: Buffer }) {
  const rowBytes = bitmap.width / 8;
  let minX = bitmap.width, minY = bitmap.height, maxX = -1, maxY = -1;
  for (let y = 0; y < bitmap.height; y++) {
    for (let x = 0; x < bitmap.width; x++) {
      const bit = bitmap.data[y * rowBytes + (x >> 3)]! & (0x80 >> (x & 7));
      if (bit) {
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
      }
    }
  }
  return { minX, minY, maxX, maxY };
}

const shortFault = "شاشة مكسورة";
const longFault = "الجهاز لا يشحن وتظهر شاشة سوداء بعد فترة قصيرة مع سخونة شديدة وصوت غريب من السماعة ".repeat(8);

describe("sticker layout: centered + safe area", () => {
  for (const [name, fault] of [["short", shortFault], ["very long", longFault]] as const) {
    it(`black-pixel bounding box inside safe margin and horizontally centered (${name} fault)`, () => {
      const { bitmap } = renderSticker({ number: 10258, fault }, W, H);
      expect(bitmap.width).toBe(W);
      expect(bitmap.height).toBe(H);
      const b = blackBounds(bitmap);
      expect(b.maxX).toBeGreaterThanOrEqual(0); // something printed
      expect(b.minX).toBeGreaterThanOrEqual(SAFE);
      expect(b.minY).toBeGreaterThanOrEqual(SAFE);
      expect(b.maxX).toBeLessThanOrEqual(W - SAFE - 1);
      expect(b.maxY).toBeLessThanOrEqual(H - SAFE - 1);
      const center = (b.minX + b.maxX + 1) / 2;
      expect(Math.abs(center - W / 2)).toBeLessThanOrEqual(4);
    });
  }
});
