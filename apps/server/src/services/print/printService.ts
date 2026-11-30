import fs from "node:fs";
import path from "node:path";
import type { Db } from "../../db/index.js";
import { AppError } from "../../errors.js";
import { getPublicSettings } from "../settingsService.js";
import { getSaleById } from "../salesService.js";
import { getRepairById } from "../repairsService.js";
import { customerRemaining } from "../customersService.js";
import { findCollection } from "../../repositories/customersRepository.js";
import { receiptJob } from "./escpos.js";
import { renderReceipt } from "./receiptRenderer.js";
import { buildTestSale, paperDots, prepareLogo, str, toCustomerCollectionReceiptData, toReceiptData, toRepairReceiptData, type Row } from "./receiptData.js";
import { PrintErrors, defaultSender, resolvePrinter, type Sender } from "./transport.js";
import { calibrationJob, labelJob, labelSpec, mmToDots } from "./tspl.js";
import { renderSticker, stickerLogoPaperWidth } from "./stickerRenderer.js";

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

export type SettingsMap = Record<string, string | undefined>;

/** Shared build step: fake test sale -> rendered receipt PNG. Used by BOTH print test and preview. */
export async function buildTestReceipt(settings: SettingsMap, imageDir?: string) {
  const width = paperDots(settings);
  const data = toReceiptData(settings, buildTestSale());
  Object.assign(data, await prepareLogo(str(settings.logo_path), imageDir, width));
  const { bitmap, png } = renderReceipt(data, width);
  return { width, height: bitmap.height, bitmap, png };
}

/** Prints a fake receipt with the CURRENT saved shop/printer settings (Settings page button). */
export async function printTestReceipt(db: Db, deps: PrintDeps = {}) {
  const settings = getPublicSettings(db);
  const { bitmap } = await buildTestReceipt(settings, deps.imageDir);
  const payload = receiptJob(bitmap);
  await (deps.send ?? defaultSender)(resolvePrinter(settings, "receipt_printer"), payload);
  return { ok: true as const, bytes: payload.length };
}

/** Preview only: render PNG, never send anything to the printer. Partial settings merged over saved. */
export async function previewTestReceipt(db: Db, overrides: Record<string, string> = {}, imageDir?: string): Promise<Buffer> {
  const settings: SettingsMap = { ...getPublicSettings(db), ...overrides };
  const { png } = await buildTestReceipt(settings, imageDir);
  return png;
}

export async function buildRepairReceiptJob(db: Db, ticketId: number, deps: PrintDeps = {}) {
  const settings = getPublicSettings(db);
  const ticket = getRepairById(db, ticketId) as Row;
  if (ticket.status === "cancelled")
    throw new AppError(409, "REPAIR_CANCELLED", "لا يمكن طباعة تذكرة ملغاة");
  const width = paperDots(settings);
  const data = toRepairReceiptData(settings, ticket);
  Object.assign(data, await prepareLogo(str(settings.logo_path), deps.imageDir, width));
  const { bitmap, png } = renderReceipt(data, width);
  return { settings, payload: receiptJob(bitmap), png, width, height: bitmap.height };
}

export async function printRepairReceipt(db: Db, ticketId: number, deps: PrintDeps = {}) {
  const { settings, payload, png } = await buildRepairReceiptJob(db, ticketId, deps);
  dumpJob(`repair-${ticketId}`, payload, png);
  const target = resolvePrinter(settings, "receipt_printer");
  await (deps.send ?? defaultSender)(target, payload);
  return { ok: true as const, bytes: payload.length };
}

export async function buildCustomerCollectionReceiptJob(
  db: Db,
  customerId: number,
  transactionId: number,
  deps: PrintDeps = {},
) {
  const collection = findCollection(db, customerId, transactionId);
  if (!collection)
    throw new AppError(404, "COLLECTION_NOT_FOUND", "إيصال التحصيل غير موجود");
  const settings = getPublicSettings(db);
  const width = paperDots(settings);
  const data = toCustomerCollectionReceiptData(
    settings,
    collection,
    customerRemaining(db, customerId),
  );
  Object.assign(data, await prepareLogo(str(settings.logo_path), deps.imageDir, width));
  const { bitmap, png } = renderReceipt(data, width);
  return { settings, payload: receiptJob(bitmap), png, width, height: bitmap.height };
}

export async function printCustomerCollectionReceipt(
  db: Db,
  customerId: number,
  transactionId: number,
  deps: PrintDeps = {},
) {
  const { settings, payload, png } = await buildCustomerCollectionReceiptJob(
    db,
    customerId,
    transactionId,
    deps,
  );
  dumpJob(`customer-collection-${transactionId}`, payload, png);
  await (deps.send ?? defaultSender)(
    resolvePrinter(settings, "receipt_printer"),
    payload,
  );
  return { ok: true as const, bytes: payload.length };
}

export async function buildRepairStickerJob(db: Db, ticketId: number, imageDir?: string) {
  const settings = getPublicSettings(db);
  const ticket = getRepairById(db, ticketId) as Row;
  if (ticket.status === "cancelled")
    throw new AppError(409, "REPAIR_CANCELLED", "لا يمكن طباعة استيكر تذكرة ملغاة");
  if (ticket.status === "delivered")
    throw new AppError(409, "REPAIR_DELIVERED", "تم تسليم هذا الجهاز، لا يُطبع استيكر لتذكرة مسلّمة");
  // Log ids only; never user text, lock code, or customer data.
  console.info("[label] printing sticker", { ticketId });
  const spec = labelSpecFromSettings(settings);
  const w = mmToDots(spec.widthMm);
  const h = mmToDots(spec.heightMm);
  const logo = await prepareLogo(str(settings.logo_path), imageDir, stickerLogoPaperWidth(w, h));
  const { bitmap, png } = renderSticker(
    { number: Number(ticket.number), fault: str(ticket.fault), ...logo },
    w,
    h,
  );
  return { settings, payload: labelJob(bitmap, spec), png };
}

export type StickerPrintResult = { ok: true; bytes: number };

/** Single-print guard: a second request for the same ticket within 3 s returns the first result. */
const STICKER_DUPLICATE_WINDOW_MS = 3000;
const recentStickerPrints = new Map<number, { at: number; result: Promise<StickerPrintResult> }>();

export function resetStickerPrintGuard(): void {
  recentStickerPrints.clear();
}

export async function printRepairSticker(db: Db, ticketId: number, deps: PrintDeps = {}): Promise<StickerPrintResult> {
  const now = Date.now();
  const existing = recentStickerPrints.get(ticketId);
  if (existing && now - existing.at < STICKER_DUPLICATE_WINDOW_MS) return existing.result;

  const result: Promise<StickerPrintResult> = printRepairStickerInner(db, ticketId, deps);
  recentStickerPrints.set(ticketId, { at: now, result });
  try {
    return await result;
  } catch (e) {
    const current = recentStickerPrints.get(ticketId);
    if (current?.result === result) recentStickerPrints.delete(ticketId);
    throw e;
  }
}

async function printRepairStickerInner(db: Db, ticketId: number, deps: PrintDeps): Promise<StickerPrintResult> {
  const { settings, payload, png } = await buildRepairStickerJob(db, ticketId, deps.imageDir);
  dumpJob(`sticker-${ticketId}`, payload, png);
  const target = resolvePrinter(settings, "label_printer");
  await (deps.send ?? defaultSender)(target, payload);
  return { ok: true as const, bytes: payload.length };
}

export const STICKER_SAMPLE_FAULT = "هذا استيكر تجربة للتأكد من الطباعة";
export const STICKER_SAMPLE_NUMBER = 123;

/** Shared build step: sample sticker -> rendered PNG. `calibration` adds test border/crosshair. Never sends TSPL. */
export async function buildTestSticker(settings: SettingsMap, imageDir?: string, calibration = false) {
  const spec = labelSpecFromSettings(settings);
  const w = mmToDots(spec.widthMm);
  const h = mmToDots(spec.heightMm);
  const logo = await prepareLogo(str(settings.logo_path), imageDir, stickerLogoPaperWidth(w, h));
  const { bitmap, png } = renderSticker(
    { number: STICKER_SAMPLE_NUMBER, fault: STICKER_SAMPLE_FAULT, ...logo },
    w,
    h,
    { calibration },
  );
  return { spec, w, h, bitmap, png };
}

export async function printTestSticker(db: Db, deps: PrintDeps = {}) {
  const settings = getPublicSettings(db);
  const { spec, bitmap, png } = await buildTestSticker(settings, deps.imageDir, true);
  const payload = labelJob(bitmap, spec);
  dumpJob("sticker-test", payload, png);
  const target = resolvePrinter(settings, "label_printer");
  await (deps.send ?? defaultSender)(target, payload);
  return { ok: true as const, bytes: payload.length };
}

/** Preview only: render sticker PNG WITHOUT calibration overlay, NO labelJob, nothing sent. */
export async function previewTestSticker(db: Db, overrides: Record<string, string> = {}, imageDir?: string): Promise<Buffer> {
  const settings: SettingsMap = { ...getPublicSettings(db), ...overrides };
  const { png } = await buildTestSticker(settings, imageDir, false);
  return png;
}

/** "معايرة الورق": send GAPDETECT once so the printer re-measures the real label gap; nothing is printed. */
export async function calibrateLabelPaper(db: Db, deps: PrintDeps = {}) {
  const settings = getPublicSettings(db);
  const spec = labelSpecFromSettings(settings);
  const payload = calibrationJob(spec);
  dumpJob("sticker-calibrate", payload);
  const target = resolvePrinter(settings, "label_printer");
  await (deps.send ?? defaultSender)(target, payload);
  return { ok: true as const, bytes: payload.length };
}

/** The sticker size comes ONLY from the settings page; no hidden default size. */
function labelSpecFromSettings(settings: Record<string, string | undefined>) {
  const w = Number(settings.label_width_mm);
  const h = Number(settings.label_height_mm);
  if (!(w > 0) || !(h > 0))
    throw new AppError(400, "LABEL_SIZE_NOT_SET", "حدّد عرض وارتفاع الاستيكر في الإعدادات");
  const spec = labelSpec(settings);
  // Numeric only; no user text.
  console.info("[label] sticker size", {
    widthMm: spec.widthMm,
    heightMm: spec.heightMm,
    gapMm: spec.gapMm,
    density: spec.density,
    speed: spec.speed,
    direction: spec.direction,
    offsetX: spec.offsetX,
    offsetY: spec.offsetY,
  });
  return spec;
}
