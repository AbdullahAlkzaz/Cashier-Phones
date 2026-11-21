import fs from "node:fs";
import path from "node:path";
import sharp from "sharp";
import { AppError } from "../errors.js";

/** Logo files live in <imageDir>/shop/ ; settings.logo_path holds "shop/logo-<ts>.png". */
const SUBDIR = "shop";
const MAX_INPUT_BYTES = 5 * 1024 * 1024;
const MAX_STORED_BYTES = 1024 * 1024;
const ALLOWED = new Set(["png", "jpeg", "webp"]);

const shopDir = (imageDir: string) => path.resolve(imageDir, SUBDIR);

export const logoErrors = {
  badImage: () =>
    new AppError(400, "LOGO_BAD_IMAGE", "ملف الشعار غير صالح. اختر صورة PNG أو JPG أو WebP"),
  tooBig: () => new AppError(413, "LOGO_TOO_BIG", "حجم الصورة كبير. الحد الأقصى 5 ميجابايت"),
  notFound: () => new AppError(404, "LOGO_NOT_FOUND", "لا يوجد شعار"),
  noStorage: () => new AppError(500, "LOGO_STORAGE_UNAVAILABLE", "مكان حفظ الصور غير مضبوط"),
};

/** Validates + resizes (max 576x300, PNG, <= 1 MB) and stores. Returns the relative path for settings.logo_path. */
export async function saveShopLogo(imageDir: string, input: Buffer): Promise<string> {
  if (input.length > MAX_INPUT_BYTES) throw logoErrors.tooBig();
  let out: Buffer;
  try {
    const image = sharp(input, { failOn: "error", limitInputPixels: 40_000_000 });
    const meta = await image.metadata();
    if (!meta.format || !ALLOWED.has(meta.format)) throw logoErrors.badImage();
    out = await image
      .rotate()
      .flatten({ background: "#ffffff" })
      .resize({ width: 576, height: 300, fit: "inside", withoutEnlargement: true })
      .png({ compressionLevel: 9, palette: true })
      .toBuffer();
  } catch (e) {
    throw e instanceof AppError ? e : logoErrors.badImage();
  }
  if (out.length > MAX_STORED_BYTES) throw logoErrors.tooBig();
  const dir = shopDir(imageDir);
  fs.mkdirSync(dir, { recursive: true });
  const name = `logo-${Date.now()}.png`;
  const tmp = path.join(dir, `${name}.tmp`);
  fs.writeFileSync(tmp, out);
  fs.renameSync(tmp, path.join(dir, name));
  return `${SUBDIR}/${name}`;
}

/** Absolute path of a stored logo, only if it really is inside <imageDir>/shop/. */
export function resolveShopLogoFile(imageDir: string, relPath: string | undefined): string | undefined {
  if (!relPath) return undefined;
  const dir = shopDir(imageDir);
  const file = path.resolve(imageDir, relPath);
  if (!file.startsWith(dir + path.sep)) return undefined;
  return fs.existsSync(file) ? file : undefined;
}

export function removeShopLogoFile(imageDir: string, relPath: string | undefined): void {
  const file = resolveShopLogoFile(imageDir, relPath);
  if (file) fs.rmSync(file, { force: true });
}
