import fs from "node:fs";
import path from "node:path";
import type { Db } from "../../db/index.js";
import { getPublicSettings } from "../settingsService.js";
import { getSaleById } from "../salesService.js";
import { receiptJob } from "./escpos.js";
import { renderReceipt } from "./receiptRenderer.js";
import { buildTestSale, paperDots, prepareLogo, str, toReceiptData, type Row } from "./receiptData.js";
import { PrintErrors, defaultSender, resolvePrinter, type Sender } from "./transport.js";

export interface PrintDeps {
  send?: Sender;
  imageDir?: string;
}

export async function buildSaleReceiptJob(db: Db, saleId: number, deps: PrintDeps = {}) {
  const settings = getPublicSettings(db);
  const sale = getSaleById(db, saleId) as Row;
  if (sale.status === "void") throw PrintErrors.saleVoided();
  const width = paperDots(settings);
  const data = toReceiptData(settings, sale);
  Object.assign(data, await prepareLogo(str(settings.logo_path), deps.imageDir, width));
  const { bitmap, png } = renderReceipt(data, width);
  return { settings, payload: receiptJob(bitmap), png, width, height: bitmap.height };
}

/** Debug aid: CASHIER_PRINT_DUMP=<dir> saves the exact bytes (.bin) and the image (.png) of every job. */
function dumpJob(name: string, payload: Buffer, png?: Buffer): void {
  const dir = process.env.CASHIER_PRINT_DUMP;
  if (!dir) return;
  try {
    fs.mkdirSync(dir, { recursive: true });
    const base = path.join(dir, `${name}-${Date.now()}`);
    fs.writeFileSync(`${base}.bin`, payload);
    if (png) fs.writeFileSync(`${base}.png`, png);
  } catch {
    /* debugging only; never block printing */
  }
}

export async function printSaleReceipt(db: Db, saleId: number, deps: PrintDeps = {}) {
  const { settings, payload, png } = await buildSaleReceiptJob(db, saleId, deps);
  dumpJob(`sale-${saleId}`, payload, png);
  // Resolve the printer AFTER rendering so a missing printer setting is reported clearly,
  // but before sending anything.
  const target = resolvePrinter(settings, "receipt_printer");
  await (deps.send ?? defaultSender)(target, payload);
  return { ok: true as const, bytes: payload.length };
}

/** Prints a fake receipt with the CURRENT saved shop/printer settings (Settings page button). */
export async function printTestReceipt(db: Db, deps: PrintDeps = {}) {
  const settings = getPublicSettings(db);
  const width = paperDots(settings);
  const data = toReceiptData(settings, buildTestSale());
  Object.assign(data, await prepareLogo(str(settings.logo_path), deps.imageDir, width));
  const { bitmap } = renderReceipt(data, width);
  const payload = receiptJob(bitmap);
  await (deps.send ?? defaultSender)(resolvePrinter(settings, "receipt_printer"), payload);
  return { ok: true as const, bytes: payload.length };
}
