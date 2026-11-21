/**
 * Prints a sample receipt WITHOUT the app or the DB, to check the printer itself.
 *   pnpm --filter @cashier/server exec tsx scripts/print-test.ts usb <cups-queue-name>
 *   pnpm --filter @cashier/server exec tsx scripts/print-test.ts lan <ip> [port]
 * Add --png to only write scripts/print-test.png (no printer needed).
 */
import fs from "node:fs";
import { fileURLToPath } from "node:url";
import { receiptJob } from "../src/services/print/escpos.js";
import { renderReceipt } from "../src/services/print/receiptRenderer.js";
import { sendTcp, sendUsbCups } from "../src/services/print/transport.js";
import { sample } from "../tests/print.sample.js";

const args = process.argv.slice(2).filter((a) => a !== "--png");
const pngOnly = process.argv.includes("--png");
const [mode, target, port] = args;
const width = Number(process.env.PAPER_DOTS ?? 576);

const { bitmap, png } = renderReceipt(sample, width);
const out = fileURLToPath(new URL("./print-test.png", import.meta.url));
fs.writeFileSync(out, png);
console.log(`Rendered ${bitmap.width}x${bitmap.height} -> ${out}`);
if (pngOnly) process.exit(0);

const job = receiptJob(bitmap);
try {
  if (mode === "usb" && target) await sendUsbCups(target, job);
  else if (mode === "lan" && target) await sendTcp(target, Number(port ?? 9100), job);
  else {
    console.error("usage: print-test.ts usb <queue> | lan <ip> [port] | --png");
    process.exit(2);
  }
  console.log(`Sent ${job.length} bytes to ${mode} ${target}`);
} catch (e) {
  const err = e as { code?: string; messageAr?: string };
  console.error("FAILED:", err.code, err.messageAr ?? e);
  process.exit(1);
}
