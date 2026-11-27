import { describe, expect, it } from "vitest";
import sharp from "sharp";
import { renderSticker } from "../src/services/print/stickerRenderer.js";
import { mmToDots } from "../src/services/print/tspl.js";

const logoSvg =
  '<svg xmlns="http://www.w3.org/2000/svg" width="120" height="120"><circle cx="60" cy="60" r="55" fill="#000"/></svg>';

// TSPL 203dpi: 35mm -> 280 dots, 25mm -> 200 dots. 280x200 is "wide" => side logo + separator.
const W = mmToDots(35);
const H = mmToDots(25);

describe("sticker fault overflow on wide labels", () => {
  it("35x25mm + long Arabic fault + side logo: no text touches separator; renders correct size", async () => {
    const logoPng = await sharp(Buffer.from(logoSvg)).png().toBuffer();
    const longFault =
      "الجهاز لا يشحن وتظهر شاشة سوداء بعد فترة قصيرة مع سخونة شديدة وصوت غريب من السماعة والبطارية لا تشحن إطلاقًا ويتوقف عن العمل فجأة مرارًا";
    const { png, bitmap, svg } = renderSticker(
      { number: 10258, fault: longFault, logoPng, logoWidth: 120, logoHeight: 120 },
      W,
      H,
    );
    expect(W).toBe(280);
    expect(H).toBe(200);
    expect(bitmap.width).toBe(W);
    expect(bitmap.height).toBe(H);
    expect(png.length).toBeGreaterThan(0);
    expect(svg).toContain(`<line x1="${194}"`); // separator present

    // Geometry mirrors stickerRenderer: sepX=194, GAP=8 -> no black text in [sepX-GAP, sepX).
    const sepX = 194;
    const GAP = 8;
    const innerTop = 22;
    const innerBottom = 178;
    const data = bitmap.data;
    const stride = bitmap.width / 8;
    let touching = 0;
    for (let y = innerTop; y < innerBottom; y++) {
      for (let x = sepX - GAP; x < sepX - 1; x++) { // exclude separator stroke
        const byte = data[y * stride + (x >> 3)]!;
        if (byte & (0x80 >> (x & 7))) touching++;
      }
    }
    expect(touching).toBe(0);
  });
});
