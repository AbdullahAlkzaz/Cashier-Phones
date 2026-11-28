import { randomUUID } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import sharp, { type Metadata } from "sharp";
import type { Db } from "../db/index.js";
import { AppError, Errors } from "../errors.js";
import * as repo from "../repositories/accountsRepository.js";
import { currentActor } from "./actorContext.js";
import { audit } from "./auditService.js";
import { cairoDate, cairoDayRange } from "./cairoTime.js";

const MAX_BYTES = 5 * 1024 * 1024;
const MAX_DIMENSION = 6000;
const ALLOWED_FORMATS = new Set(["jpeg", "png", "webp"]);

export type ExpenseImageVariant = "full" | "thumb";

const E = {
  notFound: () =>
    new AppError(404, "EXPENSE_IMAGE_NOT_FOUND", "لا توجد صورة لهذا المصروف"),
  exists: () =>
    new AppError(409, "EXPENSE_IMAGE_EXISTS", "للمصروف صورة بالفعل. استخدم تغيير الصورة"),
  ownerOnly: () =>
    new AppError(403, "OWNER_ONLY_OPERATION", "تغيير أو حذف صورة المصروف للمالك فقط"),
  saveFailed: () =>
    new AppError(500, "EXPENSE_IMAGE_SAVE_FAILED", "تعذر حفظ صورة الفاتورة"),
};

/** One column stores the full image; the thumbnail name is deterministic, so no second column exists. */
function thumbPath(fullPath: string): string {
  const ext = path.posix.extname(fullPath);
  return `${fullPath.slice(0, -ext.length)}-thumb${ext}`;
}

function resolveStored(
  value: string | null | undefined,
  variant: ExpenseImageVariant,
  imageDir: string,
): string | undefined {
  if (!value) return undefined;
  const root = path.resolve(imageDir);
  const candidate = path.resolve(root, variant === "thumb" ? thumbPath(value) : value);
  return candidate.startsWith(`${root}${path.sep}`) ? candidate : undefined;
}

async function removePair(value: string | null | undefined, imageDir: string): Promise<void> {
  for (const variant of ["full", "thumb"] as const) {
    const file = resolveStored(value, variant, imageDir);
    if (file) await fs.rm(file, { force: true });
  }
}

async function validateImage(input: Buffer): Promise<void> {
  if (input.length > MAX_BYTES) throw Errors.imageTooLarge();
  let metadata: Metadata;
  try {
    metadata = await sharp(input, { failOn: "error" }).metadata();
  } catch {
    throw Errors.imageInvalid();
  }
  if (
    !metadata.format ||
    !ALLOWED_FORMATS.has(metadata.format) ||
    !metadata.width ||
    !metadata.height ||
    metadata.width > MAX_DIMENSION ||
    metadata.height > MAX_DIMENSION
  )
    throw Errors.imageInvalid();
}

/** Writes WebP full + 200px thumbnail; rejects before any file is kept. */
async function writePair(input: Buffer, imageDir: string): Promise<string> {
  const folder = path.join(imageDir, "expenses");
  await fs.mkdir(folder, { recursive: true });
  const id = randomUUID();
  const fullName = `${id}.webp`;
  const thumbName = `${id}-thumb.webp`;
  const fullTemp = path.join(folder, `${id}.tmp.webp`);
  const thumbTemp = path.join(folder, `${id}-thumb.tmp.webp`);
  const fullFinal = path.join(folder, fullName);
  const thumbFinal = path.join(folder, thumbName);
  try {
    await sharp(input, { failOn: "error" }).rotate().webp({ quality: 85 }).toFile(fullTemp);
    await sharp(input, { failOn: "error" })
      .rotate()
      .resize({ width: 200, height: 200, fit: "inside", withoutEnlargement: true })
      .webp({ quality: 82 })
      .toFile(thumbTemp);
    await fs.rename(fullTemp, fullFinal);
    await fs.rename(thumbTemp, thumbFinal);
  } catch (error) {
    await fs.rm(fullTemp, { force: true });
    await fs.rm(thumbTemp, { force: true });
    await fs.rm(fullFinal, { force: true });
    await fs.rm(thumbFinal, { force: true });
    if (error instanceof AppError) throw error;
    throw E.saveFailed();
  }
  return path.posix.join("expenses", fullName);
}

function visibleRow(
  db: Db,
  id: number,
  isOwner: boolean,
): repo.ExpenseImageRow | undefined {
  if (isOwner) return repo.findExpenseImageRow(db, { id });
  const actor = currentActor();
  if (actor.userId === null) return undefined;
  const range = cairoDayRange(cairoDate());
  return repo.findExpenseImageRow(db, {
    id,
    userId: actor.userId,
    fromUtc: range.from,
    toUtc: range.to,
  });
}

function auditImage(
  db: Db,
  action: string,
  id: number,
  deviceName: string | undefined,
  before: boolean,
  after: boolean,
): void {
  const actor = currentActor();
  audit(db, {
    action,
    entity: "expense_receipt",
    entityId: id,
    deviceName,
    before: { has_image: before },
    after: { has_image: after },
    userId: actor.userId,
    deviceId: actor.deviceId,
  });
}

/** Attach one photo while creating (or immediately after saving) an expense. */
export async function attachExpenseReceipt(
  db: Db,
  id: number,
  input: Buffer,
  imageDir: string,
  ctx: { isOwner: boolean; deviceName?: string | undefined },
): Promise<{ id: number; has_receipt_image: 1 }> {
  const row = visibleRow(db, id, ctx.isOwner);
  if (!row) throw E.notFound();
  if (row.expense_image_path) throw E.exists();
  await validateImage(input);
  const imagePath = await writePair(input, imageDir);
  try {
    db.transaction(() => {
      repo.setExpenseImagePath(db, id, imagePath);
      auditImage(db, "expense.receipt.attach", id, ctx.deviceName, false, true);
    })();
  } catch (error) {
    await removePair(imagePath, imageDir);
    throw error instanceof AppError ? error : E.saveFailed();
  }
  return { id, has_receipt_image: 1 };
}

/** Owner-only replacement: only the image path changes, never the amount or category. */
export async function replaceExpenseReceipt(
  db: Db,
  id: number,
  input: Buffer,
  imageDir: string,
  ctx: { isOwner: boolean; deviceName?: string | undefined },
): Promise<{ id: number; has_receipt_image: 1 }> {
  if (!ctx.isOwner) throw E.ownerOnly();
  const row = repo.findExpenseImageRow(db, { id });
  if (!row?.expense_image_path) throw E.notFound();
  await validateImage(input);
  const imagePath = await writePair(input, imageDir);
  try {
    db.transaction(() => {
      repo.setExpenseImagePath(db, id, imagePath);
      auditImage(db, "expense.receipt.replace", id, ctx.deviceName, true, true);
    })();
  } catch (error) {
    await removePair(imagePath, imageDir);
    throw error instanceof AppError ? error : E.saveFailed();
  }
  await removePair(row.expense_image_path, imageDir);
  return { id, has_receipt_image: 1 };
}

/** Owner-only removal: only the image path changes, never the expense row itself. */
export async function removeExpenseReceipt(
  db: Db,
  id: number,
  imageDir: string,
  ctx: { isOwner: boolean; deviceName?: string | undefined },
): Promise<{ id: number; has_receipt_image: 0 }> {
  if (!ctx.isOwner) throw E.ownerOnly();
  const row = repo.findExpenseImageRow(db, { id });
  if (!row?.expense_image_path) throw E.notFound();
  db.transaction(() => {
    repo.setExpenseImagePath(db, id, null);
    auditImage(db, "expense.receipt.delete", id, ctx.deviceName, true, false);
  })();
  // File cleanup is best-effort; the row is already authoritative and no path is returned.
  await removePair(row.expense_image_path, imageDir).catch(() => undefined);
  return { id, has_receipt_image: 0 };
}

/** Permission-checked serve path. Owner sees all; staff sees only their own Cairo-today expense. */
export function expenseReceiptFile(
  db: Db,
  id: number,
  variant: ExpenseImageVariant,
  imageDir: string,
  isOwner: boolean,
): string | undefined {
  const row = visibleRow(db, id, isOwner);
  if (!row) throw E.notFound();
  return resolveStored(row.expense_image_path, variant, imageDir);
}
