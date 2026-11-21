import { describe, expect, it, afterAll } from "vitest";
import net from "node:net";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import sharp from "sharp";
import { buildReceiptSvg, renderReceipt } from "../src/services/print/receiptRenderer.js";
import { RASTER_BAND_ROWS, receiptJob, raster } from "../src/services/print/escpos.js";
import { formatCairoDateTime, formatPiasters } from "../src/services/print/money.js";
import { measureText, wrapText } from "../src/services/print/textLayout.js";
import { buildTestSale, paperDots, prepareLogo, toReceiptData } from "../src/services/print/receiptData.js";
import { resolvePrinter, sendTcp, sendUsbCups } from "../src/services/print/transport.js";
import { sample } from "./print.sample.js";
import { removeShopLogoFile, resolveShopLogoFile, saveShopLogo } from "../src/services/shopLogoService.js";

const OUT = fileURLToPath(new URL("./.out", import.meta.url));
fs.mkdirSync(OUT, { recursive: true });

describe("money / date formatting", () => {
  it("formats piasters without floats", () => {
    expect(formatPiasters(0)).toBe("0");
    expect(formatPiasters(685000)).toBe("6,850");
    expect(formatPiasters(25050)).toBe("250.50");
    expect(formatPiasters(5)).toBe("0.05");
    expect(formatPiasters(123456789)).toBe("1,234,567.89");
  });
  it("shows UTC timestamps in Africa/Cairo", () => {
    // Cairo is UTC+2 in winter, UTC+3 in summer (DST)
    expect(formatCairoDateTime("2026-01-15T10:00:00Z")).toBe("2026/01/15 12:00");
    expect(formatCairoDateTime("2026-07-15 10:00:00")).toBe("2026/07/15 13:00");
    expect(formatCairoDateTime("2026-11-21")).toBe("2026/11/21");
  });
});

describe("text layout", () => {
  it("measures real shaped width and wraps within the limit", () => {
    expect(measureText("مرحبا بالعالم", 24)).toBeGreaterThan(40);
    const lines = wrapText("شاحن سريع أصلي 25 وات مع كابل Type-C وضمان من المصنع الرسمي", 300, 24, true);
    expect(lines.length).toBeGreaterThan(1);
    for (const l of lines) expect(measureText(l, 24, true)).toBeLessThanOrEqual(300);
  });
  it("splits a single over-long word instead of overflowing", () => {
    const lines = wrapText("ا".repeat(80), 200, 24);
    expect(lines.length).toBeGreaterThan(1);
  });
});

describe("receipt rendering", () => {
  it("renders at exactly receipt_paper_dots wide, 1-bit packed", () => {
    const { bitmap, png } = renderReceipt(sample, 576);
    expect(bitmap.width).toBe(576);
    expect(bitmap.width % 8).toBe(0);
    expect(bitmap.data.length).toBe((576 / 8) * bitmap.height);
    expect(bitmap.data.some((b) => b !== 0)).toBe(true);
    fs.writeFileSync(path.join(OUT, "receipt-sample.png"), png);
  });
  it("respects a narrower paper width (512)", () => {
    const { bitmap, png } = renderReceipt(sample, 512);
    expect(bitmap.width).toBe(512);
    fs.writeFileSync(path.join(OUT, "receipt-sample-512.png"), png);
  });
  it("hides tax/discount rows when both are zero and QR when disabled", () => {
    const plain = { ...sample, discount: 0, taxRateBp: 0, tax: 0, shop: { ...sample.shop, qrEnabled: false } };
    const a = renderReceipt(plain, 576);
    const b = renderReceipt(sample, 576);
    expect(a.bitmap.height).toBeLessThan(b.bitmap.height);
    fs.writeFileSync(path.join(OUT, "receipt-plain.png"), a.png);
  });
  it("does not print the QR when enabled but value is empty", () => {
    const withEmpty = { ...sample, shop: { ...sample.shop, qrEnabled: true, qrValue: "" } };
    const without = { ...sample, shop: { ...sample.shop, qrEnabled: false } };
    expect(renderReceipt(withEmpty, 576).bitmap.height).toBe(renderReceipt(without, 576).bitmap.height);
  });
  it("prints a prepared monochrome logo at the top", async () => {
    const logo = await sharp({ create: { width: 400, height: 200, channels: 3, background: "#336699" } }).png().toBuffer();
    const file = path.join(OUT, "logo-in.png");
    fs.writeFileSync(file, logo);
    const prepared = await prepareLogo(file, undefined, 576);
    expect(prepared.logoWidth).toBeLessThanOrEqual(Math.round(576 * 0.6));
    expect(prepared.logoHeight).toBeLessThanOrEqual(130);
    const { png } = renderReceipt({ ...sample, ...prepared }, 576);
    fs.writeFileSync(path.join(OUT, "receipt-logo.png"), png);
  });
  it("silently skips a missing logo", async () => {
    expect(await prepareLogo("/no/such/logo.png", undefined, 576)).toEqual({});
  });
});

describe("receipt layout order", () => {
  it("puts name at the top and address/phones/footer at the bottom", () => {
    const { svg } = buildReceiptSvg(sample, 576);
    const at = (t: string) => svg.indexOf(t);
    expect(at("موبايلات النور")).toBeGreaterThan(-1);
    expect(at("موبايلات النور")).toBeLessThan(at("فاتورة بيع"));
    // contact block comes after items, totals and QR
    for (const t of ["شارع الجمهورية", "01012345678"]) {
      expect(at(t)).toBeGreaterThan(at("جراب حماية شفاف"));
      expect(at(t)).toBeGreaterThan(at("الإجمالي"));
    }
    expect(at("شكرًا لثقتكم")).toBeGreaterThan(at("01012345678"));
  });
});

describe("shop logo storage", () => {
  const imageDir = path.join(OUT, "images");
  it("accepts a png, shrinks it to <=576x300 and stores it under shop/", async () => {
    const big = await sharp({ create: { width: 2000, height: 1200, channels: 4, background: "#336699" } }).png().toBuffer();
    const rel = await saveShopLogo(imageDir, big);
    expect(rel).toMatch(/^shop\/logo-\d+\.png$/);
    const file = resolveShopLogoFile(imageDir, rel)!;
    const meta = await sharp(file).metadata();
    expect(meta.width!).toBeLessThanOrEqual(576);
    expect(meta.height!).toBeLessThanOrEqual(300);
    expect(fs.statSync(file).size).toBeLessThan(1024 * 1024);
    removeShopLogoFile(imageDir, rel);
    expect(resolveShopLogoFile(imageDir, rel)).toBeUndefined();
  });
  it("rejects non-images and unsupported formats", async () => {
    await expect(saveShopLogo(imageDir, Buffer.from("not an image"))).rejects.toMatchObject({ code: "LOGO_BAD_IMAGE" });
    const gif = await sharp({ create: { width: 10, height: 10, channels: 3, background: "#000" } }).gif().toBuffer();
    await expect(saveShopLogo(imageDir, gif)).rejects.toMatchObject({ code: "LOGO_BAD_IMAGE" });
  });
  it("rejects oversized uploads", async () => {
    await expect(saveShopLogo(imageDir, Buffer.alloc(5 * 1024 * 1024 + 1))).rejects.toMatchObject({ code: "LOGO_TOO_BIG" });
  });
  it("never resolves a path outside the shop folder", () => {
    expect(resolveShopLogoFile(imageDir, "../../etc/passwd")).toBeUndefined();
    expect(resolveShopLogoFile(imageDir, "/etc/passwd")).toBeUndefined();
    expect(resolveShopLogoFile(imageDir, "products/1.webp")).toBeUndefined();
  });
});

describe("ESC/POS bytes", () => {
  const { bitmap } = renderReceipt(sample, 576);
  const job = receiptJob(bitmap);
  it("starts with ESC @ init", () => {
    expect([...job.subarray(0, 2)]).toEqual([0x1b, 0x40]);
  });
  it("ends with feed 4 lines then partial cut (ESC d 4, GS V 1)", () => {
    expect([...job.subarray(job.length - 6)]).toEqual([0x1b, 0x64, 0x04, 0x1d, 0x56, 0x01]);
  });
  it("splits the image into GS v 0 bands that cover every row exactly once", () => {
    const r = raster(bitmap);
    let offset = 0;
    let rows = 0;
    let bands = 0;
    while (offset < r.length) {
      expect([...r.subarray(offset, offset + 4)]).toEqual([0x1d, 0x76, 0x30, 0x00]);
      const rowBytes = r[offset + 4]! | (r[offset + 5]! << 8);
      const h = r[offset + 6]! | (r[offset + 7]! << 8);
      expect(rowBytes).toBe(72);
      expect(h).toBeLessThanOrEqual(RASTER_BAND_ROWS);
      offset += 8 + rowBytes * h;
      rows += h;
      bands++;
    }
    expect(offset).toBe(r.length);
    expect(rows).toBe(bitmap.height);
    expect(bands).toBe(Math.ceil(bitmap.height / RASTER_BAND_ROWS));
  });
});

describe("raster job structure for every height", () => {
  it("every band header matches its data, for heights 1..1200 and a 3000-row stress", () => {
    for (const height of [...Array.from({ length: 1200 }, (_, i) => i + 1), 2999, 3000, 3001]) {
      const data = Buffer.alloc(72 * height, 0xff);
      const job = receiptJob({ width: 576, height, data });
      let off = 2; // after ESC @
      let rows = 0;
      while (job[off] === 0x1d && job[off + 1] === 0x76) {
        const h = job[off + 6]! | (job[off + 7]! << 8);
        expect(job[off + 4]! | (job[off + 5]! << 8)).toBe(72);
        expect(h).toBeGreaterThan(0);
        off += 8 + 72 * h;
        rows += h;
      }
      expect(rows).toBe(height);
      expect([...job.subarray(off)]).toEqual([0x1b, 0x64, 4, 0x1d, 0x56, 1]);
    }
  });
  it("a long invoice (40 items, long names, XML-special characters) renders without errors", () => {
    const items = Array.from({ length: 40 }, (_, i) => ({
      name: `صنف رقم ${i + 1} <قطعة> & "ملحقات" — اسم طويل جدا جدا لاختبار الالتفاف على أكتر من سطر في الإيصال`,
      qty: i + 1, unitPrice: 12345, discount: 0, lineTotal: 12345 * (i + 1),
    }));
    const { bitmap, png } = renderReceipt({ ...sample, items }, 576);
    expect(bitmap.height).toBeGreaterThan(3000);
    fs.writeFileSync(path.join(OUT, "receipt-long.png"), png);
  });
});

describe("settings -> data", () => {
  it("clamps paper dots to a safe multiple of 8", () => {
    expect(paperDots({})).toBe(576);
    expect(paperDots({ receipt_paper_dots: "512" })).toBe(512);
    expect(paperDots({ receipt_paper_dots: "575" })).toBe(568);
    expect(paperDots({ receipt_paper_dots: "abc" })).toBe(576);
    expect(paperDots({ receipt_paper_dots: "99999" })).toBe(576);
  });
  it("maps a sale row defensively (tax rows only from the invoice snapshot)", () => {
    const d = toReceiptData(
      { shop_name: " الشمس ", qr_enabled: "1", qr_value: "https://x.y", receipt_footer: "شكرا" },
      {
        number: 7, created_at: "2026-11-21T12:00:00Z", subtotal: 1000, discount: 0, tax_rate_bp: 0, tax: 0, total: 1000, warranty_days: 0,
        items: [{ description: "كفر", qty: 2, unit_price: 500, discount: 0, line_total: 1000 }, { qty: 1, unit_price: 0, line_total: 0 }],
      },
    );
    expect(d.shop.name).toBe("الشمس");
    expect(d.shop.qrEnabled).toBe(true);
    expect(d.taxRateBp).toBe(0);
    expect(d.dateText).toBe("2026/11/21 14:00");
    expect(d.items[0]!.name).toBe("كفر");
    expect(d.items[1]!.name).toBe("صنف");
  });
});

describe("sale detail shape used by the real API", () => {
  it("names phones from phone_brand + phone_model and keeps the IMEI", () => {
    const d = toReceiptData({}, {
      number: 9, created_at: "2026-11-21T10:00:00Z", subtotal: 1, total: 1,
      items: [
        { phone_brand: "Samsung", phone_model: "A15", imei: "356938035643809", qty: 1, unit_price: 1, line_total: 1 },
        { product_name: "شاحن", qty: 2, unit_price: 1, line_total: 2 },
      ],
    });
    expect(d.items[0]).toMatchObject({ name: "Samsung A15", imei: "356938035643809" });
    expect(d.items[1]!.name).toBe("شاحن");
  });
  it("test page has no invoice number and its own title", () => {
    const d = toReceiptData({ shop_name: "محل" }, buildTestSale());
    expect(d.number).toBe(0);
    expect(d.title).toBe("طباعة تجريبية");
    const { png } = renderReceipt(d, 576);
    fs.writeFileSync(path.join(OUT, "receipt-test-page.png"), png);
  });
});

describe("printer resolution and TCP transport", () => {
  it("requires a host for LAN", () => {
    expect(() => resolvePrinter({ receipt_printer_connection: "lan", receipt_printer_host: "" }, "receipt_printer")).toThrowError(
      expect.objectContaining({ code: "PRINTER_NOT_CONFIGURED" }),
    );
  });
  it("defaults the port to 9100 and recognises usb", () => {
    expect(resolvePrinter({ receipt_printer_host: "192.168.1.50" }, "receipt_printer")).toEqual({ kind: "lan", host: "192.168.1.50", port: 9100 });
    expect(resolvePrinter({ label_printer_connection: "usb", label_printer_usb_name: "XP-233B" }, "label_printer")).toEqual({ kind: "usb", name: "XP-233B" });
  });
  it("delivers the exact bytes to a fake printer on a TCP socket", async () => {
    const received: Buffer[] = [];
    const server = net.createServer((s) => {
      s.on("data", (d: Buffer) => received.push(Buffer.from(d)));
      s.on("end", () => s.end());
    });
    await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
    const port = (server.address() as net.AddressInfo).port;
    const { bitmap } = renderReceipt(sample, 576);
    const job = receiptJob(bitmap);
    await sendTcp("127.0.0.1", port, job);
    server.close();
    expect(Buffer.concat(received).equals(job)).toBe(true);
  });
  it("reports PRINTER_UNREACHABLE when nothing listens", async () => {
    const probe = net.createServer();
    await new Promise<void>((r) => probe.listen(0, "127.0.0.1", r));
    const port = (probe.address() as net.AddressInfo).port;
    await new Promise<void>((r) => probe.close(() => r()));
    await expect(sendTcp("127.0.0.1", port, Buffer.from([1]))).rejects.toMatchObject({ code: "PRINTER_UNREACHABLE" });
  });
  it("reports PRINTER_TIMEOUT when the printer never answers", async () => {
    const server = net.createServer(() => {}); // accepts, never closes
    await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
    const port = (server.address() as net.AddressInfo).port;
    // grace longer than timeout => timeout wins
    await expect(sendTcp("127.0.0.1", port, Buffer.from([1]), { timeoutMs: 150, graceMs: 5000 })).rejects.toMatchObject({ code: "PRINTER_TIMEOUT" });
    server.close();
  });
});

describe("USB via CUPS raw queue", () => {
  const fake = path.join(OUT, "fake-lp.sh");
  it("pipes the exact bytes to `lp -d <queue> -o raw`", async () => {
    const dump = path.join(OUT, "lp-dump.bin");
    fs.writeFileSync(fake, `#!/bin/sh\necho "$@" > "${dump}.args"\ncat > "${dump}"\n`, { mode: 0o755 });
    const payload = Buffer.from([0x1b, 0x40, 1, 2, 3, 0x1d, 0x56, 0x01]);
    await sendUsbCups("XP_Q807K", payload, { command: fake });
    expect(fs.readFileSync(dump).equals(payload)).toBe(true);
    expect(fs.readFileSync(`${dump}.args`, "utf8").trim()).toBe("-d XP_Q807K -o raw");
  });
  it("fails clearly: empty name, unsafe name, failing lp", async () => {
    await expect(sendUsbCups("", Buffer.from([1]))).rejects.toMatchObject({ code: "PRINTER_USB_NOT_CONFIGURED" });
    await expect(sendUsbCups("a; rm -rf /", Buffer.from([1]))).rejects.toMatchObject({ code: "PRINTER_USB_BAD_NAME" });
    fs.writeFileSync(fake, "#!/bin/sh\ncat >/dev/null\nexit 1\n", { mode: 0o755 });
    await expect(sendUsbCups("Q", Buffer.from([1]), { command: fake })).rejects.toMatchObject({ code: "PRINTER_USB_FAILED" });
    await expect(sendUsbCups("Q", Buffer.from([1]), { command: "/no/such/lp" })).rejects.toMatchObject({ code: "PRINTER_USB_FAILED" });
  });
});

afterAll(() => {
  // keep generated PNGs for eyeballing; apps/server/tests/.out is git-ignored
});
