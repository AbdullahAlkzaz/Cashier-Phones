/**
 * Finds which ESC/POS image command this printer understands. Prints 4 small labelled probes.
 *   pnpm exec tsx scripts/raster-probe.ts usb <cups-queue>
 *   pnpm exec tsx scripts/raster-probe.ts lan <ip> [port]
 * Each probe = a text label + a box with a diagonal. Tell me which boxes came out as a box
 * and which came out as garbage characters.
 */
import { sendTcp, sendUsbCups } from "../src/services/print/transport.js";

const ESC = 0x1b;
const GS = 0x1d;

/** width dots (multiple of 8) x height rows; 1 = black. Border + diagonal, so orientation is visible. */
function pattern(width: number, height: number): Uint8Array[] {
  const rows: Uint8Array[] = [];
  for (let y = 0; y < height; y++) {
    const row = new Uint8Array(width / 8);
    for (let x = 0; x < width; x++) {
      const border = x < 3 || x >= width - 3 || y < 3 || y >= height - 3;
      const diag = Math.abs(x - Math.round((y / height) * width)) < 3;
      if (border || diag) row[x >> 3]! |= 0x80 >> (x & 7);
    }
    rows.push(row);
  }
  return rows;
}

const text = (s: string) => Buffer.from(s + "\n", "ascii");

/** A: GS v 0 (what the app uses now) */
function gsV0(width: number, height: number): Buffer {
  const rowBytes = width / 8;
  const data = Buffer.concat(pattern(width, height).map((r) => Buffer.from(r)));
  return Buffer.concat([
    Buffer.from([GS, 0x76, 0x30, 0x00, rowBytes & 255, rowBytes >> 8, height & 255, height >> 8]),
    data,
  ]);
}

/** C: ESC * 33 (24-dot double density), strips of 24 rows. */
function escStar24(width: number, height: number): Buffer {
  const rows = pattern(width, height);
  const out: Buffer[] = [Buffer.from([ESC, 0x33, 24])]; // line spacing 24 dots
  for (let y0 = 0; y0 < height; y0 += 24) {
    const strip = Buffer.alloc(width * 3);
    for (let x = 0; x < width; x++) {
      for (let k = 0; k < 24; k++) {
        const y = y0 + k;
        if (y < height && rows[y]![x >> 3]! & (0x80 >> (x & 7))) strip[x * 3 + (k >> 3)]! |= 0x80 >> (k & 7);
      }
    }
    out.push(Buffer.from([ESC, 0x2a, 33, width & 255, width >> 8]), strip, Buffer.from([0x0a]));
  }
  out.push(Buffer.from([ESC, 0x32])); // default line spacing
  return Buffer.concat(out);
}

/** D: ESC * 0 (8-dot single density), strips of 8 rows. Width limited by printer (usually <= 255 dots here). */
function escStar8(width: number, height: number): Buffer {
  const rows = pattern(width, height);
  const out: Buffer[] = [Buffer.from([ESC, 0x33, 8])];
  for (let y0 = 0; y0 < height; y0 += 8) {
    const strip = Buffer.alloc(width);
    for (let x = 0; x < width; x++)
      for (let k = 0; k < 8; k++) {
        const y = y0 + k;
        if (y < height && rows[y]![x >> 3]! & (0x80 >> (x & 7))) strip[x]! |= 0x80 >> k;
      }
    out.push(Buffer.from([ESC, 0x2a, 0, width & 255, width >> 8]), strip, Buffer.from([0x0a]));
  }
  out.push(Buffer.from([ESC, 0x32]));
  return Buffer.concat(out);
}

const job = Buffer.concat([
  Buffer.from([ESC, 0x40]),
  text("== RASTER PROBE =="),
  text("A: GS v 0, 384 dots"),
  gsV0(384, 64),
  text("B: GS v 0, 576 dots"),
  gsV0(576, 64),
  text("C: ESC * 33 (24-dot), 384"),
  escStar24(384, 72),
  text("D: ESC * 0 (8-dot), 192"),
  escStar8(192, 48),
  text("== END =="),
  Buffer.from([ESC, 0x64, 4, GS, 0x56, 0x01]),
]);

const [mode, target, port] = process.argv.slice(2);
console.log(`probe job: ${job.length} bytes`);
try {
  if (mode === "usb" && target) await sendUsbCups(target, job);
  else if (mode === "lan" && target) await sendTcp(target, Number(port ?? 9100), job);
  else {
    console.error("usage: raster-probe.ts usb <queue> | lan <ip> [port]");
    process.exit(2);
  }
  console.log("sent");
} catch (e) {
  const err = e as { code?: string; messageAr?: string };
  console.error("FAILED:", err.code, err.messageAr ?? e);
  process.exit(1);
}
