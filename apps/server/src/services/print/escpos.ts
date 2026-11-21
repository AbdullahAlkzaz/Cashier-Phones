import type { Bitmap1 } from "./receiptRenderer.js";

const ESC = 0x1b;
const GS = 0x1d;

/** Rows per GS v 0 command. Many printers choke on one very tall raster block. */
export const RASTER_BAND_ROWS = 256;

export const init = (): Buffer => Buffer.from([ESC, 0x40]);

/** ESC d n: print and feed n lines. */
export const feed = (lines: number): Buffer =>
  Buffer.from([ESC, 0x64, Math.max(0, Math.min(255, lines))]);

/** GS V 1: partial cut. */
export const partialCut = (): Buffer => Buffer.from([GS, 0x56, 0x01]);

/** GS v 0 m xL xH yL yH d1..dk  (raster bit image, normal density). */
export function rasterBand(
  rowBytes: number,
  rows: number,
  data: Buffer,
): Buffer {
  const header = Buffer.from([
    GS,
    0x76,
    0x30,
    0x00,
    rowBytes & 0xff,
    (rowBytes >> 8) & 0xff,
    rows & 0xff,
    (rows >> 8) & 0xff,
  ]);
  return Buffer.concat([header, data]);
}

export function raster(bitmap: Bitmap1): Buffer {
  const rowBytes = bitmap.width / 8;
  if (!Number.isInteger(rowBytes)) throw new Error("bitmap width must be a multiple of 8");
  const bands: Buffer[] = [];
  for (let y = 0; y < bitmap.height; y += RASTER_BAND_ROWS) {
    const rows = Math.min(RASTER_BAND_ROWS, bitmap.height - y);
    bands.push(
      rasterBand(rowBytes, rows, bitmap.data.subarray(y * rowBytes, (y + rows) * rowBytes)),
    );
  }
  return Buffer.concat(bands);
}

/** Full receipt job: init, image, feed, cut. */
export function receiptJob(bitmap: Bitmap1, feedLines = 4): Buffer {
  return Buffer.concat([init(), raster(bitmap), feed(feedLines), partialCut()]);
}
