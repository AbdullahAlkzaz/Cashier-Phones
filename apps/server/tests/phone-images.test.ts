import { afterEach, beforeEach, describe, expect, it } from "vitest";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import sharp from "sharp";
import { openDb, migrate, type Db } from "../src/db/index.js";
import * as repo from "../src/repositories/inventoryRepository.js";
import { savePhoneImages } from "../src/services/productImageService.js";

let db: Db;
let dir: string;
beforeEach(async () => {
  db = openDb(":memory:");
  migrate(db);
  dir = await fs.mkdtemp(path.join(os.tmpdir(), "cashier-phone-img-"));
});
afterEach(async () => {
  db.close();
  await fs.rm(dir, { recursive: true, force: true });
});

function addPhone(): number {
  return repo.insertPhone(db, {
    brand: "سامسونج",
    model: "A15",
    storage: null,
    color: null,
    serial: null,
    imei: "356938035643809",
    imei2: null,
    condition: "new",
    condition_notes: null,
    cost_price: 100000,
    sale_price: 120000,
    min_sale_price: 0,
  });
}
const png = () =>
  sharp({
    create: { width: 20, height: 20, channels: 3, background: "#2563eb" },
  })
    .png()
    .toBuffer();
const part = (buffer: Buffer) => ({ toBuffer: async () => buffer });
const filesOnDisk = () =>
  fs.readdir(path.join(dir, "phones")).catch(() => [] as string[]);

describe("phone images", () => {
  it("stores several images with ordinals, as WebP plus thumbnails", async () => {
    const id = addPhone();
    const rows = await savePhoneImages(
      db,
      id,
      [part(await png()), part(await png())],
      dir,
    );
    expect(rows.map((r) => r.ordinal)).toEqual([0, 1]);
    expect((await filesOnDisk()).length).toBe(4);
  });

  it("rejects more than 5 images in total and changes nothing", async () => {
    const id = addPhone();
    const four = await Promise.all([png(), png(), png(), png()]);
    await savePhoneImages(db, id, four.map(part), dir);
    await expect(
      savePhoneImages(db, id, [part(await png()), part(await png())], dir),
    ).rejects.toMatchObject({ code: "PHONE_IMAGES_LIMIT" });
    expect(repo.listPhoneImages(db, id)).toHaveLength(4);
    expect((await filesOnDisk()).length).toBe(8);
  });

  it("keeps nothing when one of the images is invalid", async () => {
    const id = addPhone();
    await expect(
      savePhoneImages(
        db,
        id,
        [part(await png()), part(Buffer.from("not an image"))],
        dir,
      ),
    ).rejects.toMatchObject({ code: "IMAGE_INVALID" });
    expect(repo.listPhoneImages(db, id)).toHaveLength(0);
    expect(await filesOnDisk()).toEqual([]);
  });

  it("rejects an unknown phone", async () => {
    await expect(
      savePhoneImages(db, 9999, [part(await png())], dir),
    ).rejects.toMatchObject({ code: "PHONE_NOT_FOUND" });
  });
});
