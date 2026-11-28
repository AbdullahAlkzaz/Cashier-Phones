import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import sharp from "sharp";
import { describe, expect, it } from "vitest";
import { buildApp } from "../src/app.js";
import { freshDb } from "../src/testUtils.js";

type Headers = Record<string, string>;

function multipartImage(buffer: Buffer, filename = "receipt.png"): { body: Buffer; contentType: string } {
  const boundary = "cashier-expense-image-boundary";
  const head = Buffer.from(
    `--${boundary}\r\nContent-Disposition: form-data; name="image"; filename="${filename}"\r\nContent-Type: image/png\r\n\r\n`,
  );
  const tail = Buffer.from(`\r\n--${boundary}--\r\n`);
  return {
    body: Buffer.concat([head, buffer, tail]),
    contentType: `multipart/form-data; boundary=${boundary}`,
  };
}

async function validImage(): Promise<Buffer> {
  return sharp({ create: { width: 400, height: 300, channels: 3, background: "#fafafa" } })
    .png()
    .toBuffer();
}

async function make() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "cashier-expense-image-"));
  const db = freshDb();
  const app = await buildApp({ db, imageDir: dir });
  const setup = await app.inject({
    method: "POST",
    url: "/api/v1/setup",
    payload: { password: "supersecret1" },
  });
  const { lan_access_key: lanKey } = setup.json() as { lan_access_key: string };
  const { token: ownerToken } = (
    await app.inject({
      method: "POST",
      url: "/api/v1/owner/unlock",
      payload: { password: "supersecret1" },
    })
  ).json() as { token: string };

  const staff = async (name: string, pin: string) => {
    const { id: userId } = (
      await app.inject({
        method: "POST",
        url: "/api/v1/users",
        headers: { "x-owner-token": ownerToken },
        payload: { name, role: "cashier", pin },
      })
    ).json() as { id: number };
    const { code } = (
      await app.inject({
        method: "POST",
        url: "/api/v1/pairing-codes",
        headers: { "x-owner-token": ownerToken },
        payload: { kind: "cashier_pc" },
      })
    ).json() as { code: string };
    const { token: deviceToken } = (
      await app.inject({
        method: "POST",
        url: "/api/v1/devices/pair",
        payload: { code, name: `جهاز ${name}`, lan_key: lanKey },
      })
    ).json() as { token: string };
    const { session_token: sessionToken } = (
      await app.inject({
        method: "POST",
        url: "/api/v1/auth/login",
        headers: { "x-device-token": deviceToken },
        payload: { secret: pin },
      })
    ).json() as { session_token: string };
    return { userId, headers: { "x-device-token": deviceToken, "x-session-token": sessionToken } };
  };

  const a = await staff("أحمد", "1234");
  const b = await staff("منى", "2345");
  db.prepare("UPDATE settings SET value='1' WHERE key='auth_enforced'").run();

  const categoryId = (
    db.prepare("SELECT id FROM expense_categories WHERE name='كهرباء'").get() as { id: number }
  ).id;
  const createExpense = async (headers: Headers, description: string) => {
    const res = await app.inject({
      method: "POST",
      url: "/api/v1/accounts/expenses",
      headers,
      payload: { account: "shop", category_id: categoryId, amount: 12_500, description },
    });
    expect(res.statusCode).toBe(201);
    return (res.json() as { id: number }).id;
  };
  const upload = async (id: number, headers: Headers, buffer: Buffer, method = "POST") => {
    const part = multipartImage(buffer);
    return app.inject({
      method,
      url: `/api/v1/accounts/expenses/${id}/image`,
      headers: { ...headers, "content-type": part.contentType },
      payload: part.body,
    });
  };
  const ownerHeaders = { "x-owner-token": ownerToken };

  return {
    app,
    db,
    dir,
    a,
    b,
    ownerHeaders,
    categoryId,
    createExpense,
    upload,
    async close() {
      await app.close();
      db.close();
      fs.rmSync(dir, { recursive: true, force: true });
    },
  };
}

describe("expense receipt image", () => {
  it("attaches one image, serves thumb/full through permission checks, and never returns raw paths", async () => {
    const f = await make();
    try {
      const id = await f.createExpense(f.a.headers, "كهرباء بصورة");
      const uploaded = await f.upload(id, f.a.headers, await validImage());
      expect(uploaded.statusCode).toBe(201);
      expect(uploaded.json()).toEqual({ id, has_receipt_image: 1 });

      for (const variant of ["full", "thumb"] as const) {
        const served = await f.app.inject({
          method: "GET",
          url: `/api/v1/accounts/expenses/${id}/image?variant=${variant}`,
          headers: f.a.headers,
        });
        expect(served.statusCode).toBe(200);
        expect(served.headers["content-type"]).toContain("image/webp");
        const meta = await sharp(served.rawPayload).metadata();
        if (variant === "thumb") expect(meta.width).toBeLessThanOrEqual(200);
        if (variant === "full") expect(meta.width).toBe(400);
      }

      const mine = await f.app.inject({
        method: "GET",
        url: "/api/v1/accounts/my-expenses?page=1&pageSize=10",
        headers: f.a.headers,
      });
      expect(mine.statusCode).toBe(200);
      const mineBody = mine.json() as { items: Array<{ has_receipt_image: number }> };
      expect(mineBody.items[0]?.has_receipt_image).toBe(1);
      expect(mine.body).not.toContain("expenses/");
      expect(mine.body).not.toContain(".webp");

      const ledger = await f.app.inject({
        method: "GET",
        url: "/api/v1/accounts/shop/transactions?page=1&pageSize=10&kind=expense",
        headers: f.ownerHeaders,
      });
      expect(ledger.statusCode).toBe(200);
      const ledgerBody = ledger.json() as {
        items: Array<{ id: number; has_receipt_image: number }>;
      };
      expect(ledgerBody.items.find((row) => row.id === id)?.has_receipt_image).toBe(1);
      expect(ledger.body).not.toContain("expenses/");
      expect(ledger.body).not.toContain(".webp");

      const asOwner = await f.app.inject({
        method: "GET",
        url: `/api/v1/accounts/expenses/${id}/image`,
        headers: { ...f.ownerHeaders, "content-type": "application/json" },
      });
      expect(asOwner.statusCode).toBe(200);
    } finally {
      await f.close();
    }
  });

  it("rejects wrong type and oversized files while an expense without an image still works", async () => {
    const f = await make();
    try {
      const id = await f.createExpense(f.a.headers, "بدون صورة");
      const missing = await f.app.inject({
        method: "GET",
        url: `/api/v1/accounts/expenses/${id}/image`,
        headers: f.a.headers,
      });
      expect(missing.statusCode).toBe(404);
      expect(missing.json()).toMatchObject({
        code: "EXPENSE_IMAGE_NOT_FOUND",
        message_ar: "لا توجد صورة لهذا المصروف",
      });

      const wrongType = await f.upload(id, f.a.headers, Buffer.from("ليست صورة"));
      expect(wrongType.statusCode).toBe(400);
      expect(wrongType.json().code).toBe("IMAGE_INVALID");

      const tooLarge = await f.upload(id, f.a.headers, Buffer.alloc(5 * 1024 * 1024 + 1, 1));
      expect(tooLarge.statusCode).toBe(413);
      expect(tooLarge.json().code).toBe("IMAGE_TOO_LARGE");

      const stored = f.db
        .prepare("SELECT expense_image_path FROM transactions WHERE id=?")
        .get(id) as { expense_image_path: string | null };
      expect(stored.expense_image_path).toBeNull();
    } finally {
      await f.close();
    }
  });

  it("hides another cashier's image from staff and allows the owner to read both", async () => {
    const f = await make();
    try {
      const idA = await f.createExpense(f.a.headers, "صورة أحمد");
      const idB = await f.createExpense(f.b.headers, "صورة منى");
      expect((await f.upload(idA, f.a.headers, await validImage())).statusCode).toBe(201);
      expect((await f.upload(idB, f.b.headers, await validImage())).statusCode).toBe(201);

      const denied = await f.app.inject({
        method: "GET",
        url: `/api/v1/accounts/expenses/${idB}/image`,
        headers: f.a.headers,
      });
      expect(denied.statusCode).toBe(404);
      expect(denied.body).not.toContain("expenses/");

      const shopId = (f.db.prepare("SELECT id FROM accounts WHERE code='shop'").get() as { id: number }).id;
      f.db
        .prepare(
          `INSERT INTO transactions(account_id, direction, amount, kind, expense_category_id,
             ref_type, description, business_unit, at, user_id, expense_image_path)
           VALUES (?, 'out', 100, 'expense', ?, 'expense', 'صورة أمس', 'shop', '2000-01-01 10:00:00', ?, 'expenses/old.webp')`,
        )
        .run(shopId, f.categoryId, f.a.userId);
      const oldId = (f.db.prepare("SELECT id FROM transactions WHERE description='صورة أمس'").get() as { id: number }).id;
      const oldDenied = await f.app.inject({
        method: "GET",
        url: `/api/v1/accounts/expenses/${oldId}/image`,
        headers: f.a.headers,
      });
      expect(oldDenied.statusCode).toBe(404);

      for (const id of [idA, idB]) {
        const asOwner = await f.app.inject({
          method: "GET",
          url: `/api/v1/accounts/expenses/${id}/image`,
          headers: f.ownerHeaders,
        });
        expect(asOwner.statusCode).toBe(200);
      }
    } finally {
      await f.close();
    }
  });

  it("keeps change/delete owner-only and never changes amount or category", async () => {
    const f = await make();
    try {
      const id = await f.createExpense(f.a.headers, "صورة قابلة للتغيير");
      expect((await f.upload(id, f.a.headers, await validImage())).statusCode).toBe(201);
      const before = f.db
        .prepare("SELECT amount, expense_category_id, expense_image_path FROM transactions WHERE id=?")
        .get(id) as { amount: number; expense_category_id: number; expense_image_path: string };

      const staffReplace = await f.upload(id, f.a.headers, await validImage(), "PUT");
      expect(staffReplace.statusCode).toBe(403);
      expect(staffReplace.json()).toMatchObject({
        code: "EXPENSE_IMAGE_OWNER_ONLY",
        message_ar: "تغيير صورة الفاتورة أو حذفها للمالك فقط",
      });
      const staffDelete = await f.app.inject({
        method: "DELETE",
        url: `/api/v1/accounts/expenses/${id}/image`,
        headers: f.a.headers,
      });
      expect(staffDelete.statusCode).toBe(403);
      expect(staffDelete.json()).toMatchObject({
        code: "EXPENSE_IMAGE_OWNER_ONLY",
        message_ar: "تغيير صورة الفاتورة أو حذفها للمالك فقط",
      });
      // The guard is in onRequest, so a non-multipart body is never parsed.
      const badBody = await f.app.inject({
        method: "PUT",
        url: `/api/v1/accounts/expenses/${id}/image`,
        headers: f.a.headers,
        payload: { not: "multipart" },
      });
      expect(badBody.statusCode).toBe(403);
      expect(badBody.json().code).toBe("EXPENSE_IMAGE_OWNER_ONLY");

      const ownerReplace = await f.upload(id, f.ownerHeaders, await validImage(), "PUT");
      expect(ownerReplace.statusCode).toBe(200);
      const afterReplace = f.db
        .prepare("SELECT amount, expense_category_id, expense_image_path FROM transactions WHERE id=?")
        .get(id) as { amount: number; expense_category_id: number; expense_image_path: string };
      expect(afterReplace.amount).toBe(before.amount);
      expect(afterReplace.expense_category_id).toBe(before.expense_category_id);
      expect(afterReplace.expense_image_path).not.toBe(before.expense_image_path);

      const removed = await f.app.inject({
        method: "DELETE",
        url: `/api/v1/accounts/expenses/${id}/image`,
        headers: f.ownerHeaders,
      });
      expect(removed.statusCode).toBe(200);
      expect(removed.json()).toEqual({ id, has_receipt_image: 0 });
      const afterDelete = f.db
        .prepare("SELECT amount, expense_category_id, expense_image_path FROM transactions WHERE id=?")
        .get(id) as { amount: number; expense_category_id: number; expense_image_path: string | null };
      expect(afterDelete.amount).toBe(before.amount);
      expect(afterDelete.expense_category_id).toBe(before.expense_category_id);
      expect(afterDelete.expense_image_path).toBeNull();

      const auditRows = f.db
        .prepare("SELECT action FROM audit_log WHERE entity='expense_receipt' AND entity_id=? ORDER BY id")
        .all(id) as Array<{ action: string }>;
      expect(auditRows.map((row) => row.action)).toEqual([
        "expense.receipt.attach",
        "expense.receipt.replace",
        "expense.receipt.delete",
      ]);
    } finally {
      await f.close();
    }
  });

  it("rejects staff image change/delete with auth_enforced = 0 as well as the elevated owner token", async () => {
    const f = await make();
    try {
      f.db.prepare("UPDATE settings SET value='0' WHERE key='auth_enforced'").run();
      const id = await f.createExpense(f.ownerHeaders, "وضع قديم");
      expect((await f.upload(id, f.ownerHeaders, await validImage())).statusCode).toBe(201);

      const elevated = { ...f.a.headers, "x-owner-token": f.ownerHeaders["x-owner-token"] };
      for (const headers of [f.a.headers, elevated]) {
        for (const method of ["PUT", "DELETE"] as const) {
          const res = await f.app.inject({
            method,
            url: `/api/v1/accounts/expenses/${id}/image`,
            headers,
            payload: { not: "multipart" },
          });
          expect(res.statusCode, `${method} with auth_enforced=0`).toBe(403);
          expect(res.json()).toMatchObject({
            code: "EXPENSE_IMAGE_OWNER_ONLY",
            message_ar: "تغيير صورة الفاتورة أو حذفها للمالك فقط",
          });
        }
      }

      const stored = f.db
        .prepare("SELECT expense_image_path FROM transactions WHERE id=?")
        .get(id) as { expense_image_path: string };
      expect(stored.expense_image_path).not.toBeNull();
      const auditRows = f.db
        .prepare("SELECT action FROM audit_log WHERE entity='expense_receipt' AND entity_id=?")
        .all(id) as Array<{ action: string }>;
      expect(auditRows.map((row) => row.action)).toEqual(["expense.receipt.attach"]);
    } finally {
      await f.close();
    }
  });
});
