import { randomUUID } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import sharp, { type Metadata } from "sharp";
import type { Db } from "../db/index.js";
import { AppError, Errors } from "../errors.js";
import * as repo from "../repositories/inventoryRepository.js";

const MAX_BYTES = 5 * 1024 * 1024;
const MAX_DIMENSION = 6000;
const ALLOWED_FORMATS = new Set(["jpeg", "png", "webp"]);
export const MAX_PHONE_IMAGES = 5;

function safeStoredPath(
  value: string | null | undefined,
  imageDir: string,
): string | undefined {
  if (!value) return undefined;
  const root = path.resolve(imageDir);
  const candidate = path.resolve(root, value);
  return candidate === root || candidate.startsWith(`${root}${path.sep}`)
    ? candidate
    : undefined;
}

async function removeStoredFile(
  value: string | null | undefined,
  imageDir: string,
): Promise<void> {
  const file = safeStoredPath(value, imageDir);
  if (file) await fs.rm(file, { force: true });
}

export async function saveProductImage(
  db: Db,
  productId: number,
  input: Buffer,
  imageDir: string,
): Promise<Record<string, unknown> | undefined> {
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

  const product = repo.findProduct(db, productId);
  if (!product) throw Errors.productNotFound();
  const folder = path.join(imageDir, "products");
  await fs.mkdir(folder, { recursive: true });
  const id = randomUUID();
  const fullName = `${id}.webp`;
  const thumbName = `${id}-thumb.webp`;
  const fullTemp = path.join(folder, `${id}.tmp.webp`);
  const thumbTemp = path.join(folder, `${id}-thumb.tmp.webp`);
  const fullStored = path.posix.join("products", fullName);
  const thumbStored = path.posix.join("products", thumbName);
  try {
    await sharp(input, { failOn: "error" })
      .rotate()
      .webp({ quality: 85 })
      .toFile(fullTemp);
    await sharp(input, { failOn: "error" })
      .rotate()
      .resize({
        width: 200,
        height: 200,
        fit: "inside",
        withoutEnlargement: true,
      })
      .webp({ quality: 82 })
      .toFile(thumbTemp);
    await fs.rename(fullTemp, path.join(folder, fullName));
    await fs.rename(thumbTemp, path.join(folder, thumbName));
    try {
      db.transaction(() =>
        repo.updateProductImages(db, productId, fullStored, thumbStored),
      )();
    } catch (error) {
      await removeStoredFile(fullStored, imageDir);
      await removeStoredFile(thumbStored, imageDir);
      throw error;
    }
    await removeStoredFile(product.image_path as string | null, imageDir);
    await removeStoredFile(product.thumb_path as string | null, imageDir);
    return repo.findProduct(db, productId);
  } catch (error) {
    await fs.rm(fullTemp, { force: true });
    await fs.rm(thumbTemp, { force: true });
    if (error instanceof AppError) throw error;
    throw new AppError(500, "IMAGE_SAVE_FAILED", "تعذر حفظ صورة المنتج");
  }
}

export async function deleteProductImage(
  db: Db,
  productId: number,
  imageDir: string,
): Promise<Record<string, unknown> | undefined> {
  const product = repo.findProduct(db, productId);
  if (!product) throw Errors.productNotFound();
  db.transaction(() => repo.updateProductImages(db, productId, null, null))();
  await removeStoredFile(product.image_path as string | null, imageDir);
  await removeStoredFile(product.thumb_path as string | null, imageDir);
  return repo.findProduct(db, productId);
}

export function phoneImageFile(
  db: Db,
  imageId: number,
  imageDir: string,
  variant: "image" | "thumb" = "image",
): string | undefined {
  const image = repo.findPhoneImage(db, imageId);
  if (!image) throw Errors.phoneNotFound();
  return safeStoredPath(
    variant === "thumb" ? image.thumb_path : image.path,
    imageDir,
  );
}

export function productImageFile(
  db: Db,
  productId: number,
  variant: "image" | "thumb",
  imageDir: string,
): string | undefined {
  const product = repo.findProduct(db, productId);
  if (!product) throw Errors.productNotFound();
  return safeStoredPath(
    (variant === "thumb" ? product.thumb_path : product.image_path) as
      string | null,
    imageDir,
  );
}

async function validateImageBuffer(input: Buffer): Promise<void> {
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

/** Append images to a phone (max MAX_PHONE_IMAGES). All images are validated first; if anything fails nothing is kept. */
export async function savePhoneImages(
  db: Db,
  phoneId: number,
  parts: Array<{ toBuffer: () => Promise<Buffer> }>,
  imageDir: string,
): Promise<
  Array<{ id: number; path: string; thumb_path: string; ordinal: number }>
> {
  const phone = repo.findPhone(db, phoneId);
  if (!phone) throw Errors.phoneNotFound();
  const existing = repo.listPhoneImages(db, phoneId);
  if (existing.length + parts.length > MAX_PHONE_IMAGES)
    throw new AppError(
      409,
      "PHONE_IMAGES_LIMIT",
      `الحد الأقصى ${MAX_PHONE_IMAGES} صور للهاتف`,
    );
  const inputs: Buffer[] = [];
  for (const part of parts) {
    const input = await part.toBuffer();
    await validateImageBuffer(input);
    inputs.push(input);
  }
  const folder = path.join(imageDir, "phones");
  await fs.mkdir(folder, { recursive: true });
  const saved: Array<{ path: string; thumb_path: string; ordinal: number }> =
    [];
  try {
    for (const input of inputs) {
      const id = randomUUID();
      const fullName = `${id}.webp`;
      const thumbName = `${id}-thumb.webp`;
      const fullTemp = path.join(folder, `${id}.tmp.webp`);
      const thumbTemp = path.join(folder, `${id}-thumb.tmp.webp`);
      try {
        await sharp(input, { failOn: "error" })
          .rotate()
          .webp({ quality: 85 })
          .toFile(fullTemp);
        await sharp(input, { failOn: "error" })
          .rotate()
          .resize({
            width: 200,
            height: 200,
            fit: "inside",
            withoutEnlargement: true,
          })
          .webp({ quality: 82 })
          .toFile(thumbTemp);
        await fs.rename(fullTemp, path.join(folder, fullName));
        await fs.rename(thumbTemp, path.join(folder, thumbName));
      } catch (error) {
        await fs.rm(fullTemp, { force: true });
        await fs.rm(thumbTemp, { force: true });
        await fs.rm(path.join(folder, fullName), { force: true });
        await fs.rm(path.join(folder, thumbName), { force: true });
        throw error;
      }
      saved.push({
        path: path.posix.join("phones", fullName),
        thumb_path: path.posix.join("phones", thumbName),
        ordinal: existing.length + saved.length,
      });
    }
    db.transaction(() => repo.insertPhoneImages(db, phoneId, saved))();
  } catch (error) {
    for (const item of saved) {
      await removeStoredFile(item.path, imageDir);
      await removeStoredFile(item.thumb_path, imageDir);
    }
    if (error instanceof AppError) throw error;
    throw new AppError(500, "IMAGE_SAVE_FAILED", "تعذر حفظ صورة الهاتف");
  }
  return repo.listPhoneImages(db, phoneId);
}

export async function deletePhoneImage(
  db: Db,
  phoneId: number,
  imageId: number,
  imageDir: string,
): Promise<void> {
  const phone = repo.findPhone(db, phoneId);
  if (!phone) throw Errors.phoneNotFound();
  const image = repo.findPhoneImage(db, imageId);
  if (!image || image.phone_id !== phoneId) throw Errors.phoneNotFound();
  db.transaction(() => repo.deletePhoneImageRow(db, imageId))();
  await removeStoredFile(image.path, imageDir);
  await removeStoredFile(image.thumb_path, imageDir);
}
