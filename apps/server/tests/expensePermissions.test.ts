import { describe, expect, it } from "vitest";
import { buildApp } from "../src/app.js";
import { freshDb } from "../src/testUtils.js";

async function make() {
  const db = freshDb();
  const app = await buildApp({ db });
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

  const { id: userId } = (
    await app.inject({
      method: "POST",
      url: "/api/v1/users",
      headers: { "x-owner-token": ownerToken },
      payload: { name: "أحمد", role: "cashier", pin: "1234" },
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
      payload: { code, name: "الكاشير", lan_key: lanKey },
    })
  ).json() as { token: string };
  const { session_token: sessionToken } = (
    await app.inject({
      method: "POST",
      url: "/api/v1/auth/login",
      headers: { "x-device-token": deviceToken },
      payload: { secret: "1234" },
    })
  ).json() as { session_token: string };

  const headers = {
    "x-device-token": deviceToken,
    "x-session-token": sessionToken,
  };
  const categoryId = (name: string) =>
    (
      db.prepare("SELECT id FROM expense_categories WHERE name = ?").get(name) as {
        id: number;
      }
    ).id;
  const postExpense = (categoryId: number, account = "shop", description?: string) =>
    app.inject({
      method: "POST",
      url: "/api/v1/accounts/expenses",
      headers,
      payload: {
        account,
        category_id: categoryId,
        amount: 100,
        ...(description ? { description } : {}),
      },
    });

  return { app, db, ownerToken, userId, headers, categoryId, postExpense };
}

describe("cashier expense permission", () => {
  it("allows ordinary shop expenses, rejects main, and follows live permissions", async () => {
    const { app, db, ownerToken, postExpense, categoryId } = await make();
    db.prepare("UPDATE settings SET value='1' WHERE key='auth_enforced'").run();
    const power = categoryId("كهرباء");

    expect((await postExpense(power)).statusCode).toBe(201);
    expect((await postExpense(power, "main")).statusCode).toBe(403);

    const replaced = await app.inject({
      method: "PUT",
      url: `/api/v1/users/${(db.prepare("SELECT id FROM users WHERE name='أحمد'").get() as { id: number }).id}/permissions`,
      headers: { "x-owner-token": ownerToken },
      payload: { permissions: ["action.sale.create"] },
    });
    expect(replaced.statusCode).toBe(200);
    expect((await postExpense(power)).statusCode).toBe(403);

    await app.close();
    db.close();
  });

  it("allows only the two hardcoded categories and rejects the rest in Arabic", async () => {
    const { app, db, categoryId, postExpense } = await make();
    db.prepare("UPDATE settings SET value='1' WHERE key='auth_enforced'").run();

    for (const name of ["كهرباء", "متنوعة"]) {
      const allowed = await postExpense(categoryId(name), "shop", `تصنيف ${name}`);
      expect(allowed.statusCode, name).toBe(201);
    }
    for (const name of ["إيجار", "إنترنت", "مرتبات", "مسحوبات المالك"]) {
      const denied = await postExpense(categoryId(name), "shop", `تصنيف ${name}`);
      expect(denied.statusCode, name).toBe(403);
      expect(denied.json(), name).toMatchObject({
        code: "EXPENSE_CATEGORY_OWNER_ONLY",
        message_ar: "هذا التصنيف للمالك فقط",
      });
    }

    await app.close();
    db.close();
  });

  it("lets a PIN cashier use ordinary expenses with auth_enforced = 0, but keeps owner paths closed", async () => {
    const { app, db, ownerToken, headers, categoryId, postExpense } = await make();
    expect(
      (db.prepare("SELECT value FROM settings WHERE key='auth_enforced'").get() as { value: string }).value,
    ).toBe("0");

    const categories = await app.inject({
      method: "GET",
      url: "/api/v1/accounts/expense-categories",
      headers,
    });
    expect(categories.statusCode).toBe(200);
    const names = (categories.json() as Array<{ name: string }>).map((row) => row.name);
    expect(names).toHaveLength(2);
    expect(names).toEqual(expect.arrayContaining(["متنوعة", "كهرباء"]));

    for (const name of ["متنوعة", "كهرباء"]) {
      const created = await app.inject({
        method: "POST",
        url: "/api/v1/accounts/expenses",
        headers,
        payload: { account: "shop", category_id: categoryId(name), amount: 200 },
      });
      expect(created.statusCode, name).toBe(201);
    }

    const mine = await app.inject({
      method: "GET",
      url: "/api/v1/accounts/my-expenses?page=1&pageSize=10",
      headers,
    });
    expect(mine.statusCode).toBe(200);
    expect(mine.json()).toMatchObject({ count: 2, total_amount: 400, actor_name: "أحمد" });

    for (const name of ["إيجار", "مرتبات"]) {
      expect((await postExpense(categoryId(name))).statusCode, name).toBe(403);
    }
    expect((await postExpense(categoryId("كهرباء"), "main")).statusCode).toBe(403);

    for (const method of ["PUT", "DELETE"] as const) {
      const image = await app.inject({
        method,
        url: "/api/v1/accounts/expenses/1/image",
        headers,
        payload: { ignored: true },
      });
      expect(image.statusCode, method).toBe(403);
      expect(image.json()).toMatchObject({
        code: "EXPENSE_IMAGE_OWNER_ONLY",
        message_ar: "تغيير صورة الفاتورة أو حذفها للمالك فقط",
      });
    }

    // No session at all keeps the old owner-token rule; the PIN session above
    // is what changes the outcome while enforcement is off.
    const anonymous = await app.inject({
      method: "POST",
      url: "/api/v1/accounts/expenses",
      payload: { account: "shop", category_id: categoryId("متنوعة"), amount: 200 },
    });
    expect(anonymous.statusCode).toBe(403);
    expect(anonymous.json().code).toBe("OWNER_REQUIRED");
    const legacyOwner = await app.inject({
      method: "POST",
      url: "/api/v1/accounts/expenses",
      headers: { "x-owner-token": ownerToken },
      payload: { account: "shop", category_id: categoryId("متنوعة"), amount: 200 },
    });
    expect(legacyOwner.statusCode).toBe(201);

    await app.close();
    db.close();
  });

  it("reads only the signed-in user's own expenses for today with the actor name", async () => {
    const { app, db, ownerToken, userId, headers, categoryId, postExpense } = await make();
    db.prepare("UPDATE settings SET value='1' WHERE key='auth_enforced'").run();

    const first = await postExpense(categoryId("كهرباء"), "shop", "كهرباء اليوم");
    const second = await postExpense(categoryId("متنوعة"), "repair", "متنوعة اليوم");
    expect(first.statusCode).toBe(201);
    expect(second.statusCode).toBe(201);

    const stored = db
      .prepare("SELECT user_id FROM transactions WHERE description = ?")
      .get("كهرباء اليوم") as { user_id: number | null };
    expect(stored.user_id).toBe(userId);
    const audit = db
      .prepare("SELECT user_id FROM audit_log WHERE action = 'expense.create' ORDER BY id DESC LIMIT 1")
      .get() as { user_id: number | null };
    expect(audit.user_id).toBe(userId);

    const shopId = (db.prepare("SELECT id FROM accounts WHERE code='shop'").get() as { id: number }).id;
    const power = categoryId("كهرباء");
    const otherId = (
      db.prepare("INSERT INTO users(name, role, pin_hash) VALUES (?,?,?)").run("منى", "cashier", "x")
    ).lastInsertRowid as number;
    const nowUtc = new Date().toISOString().slice(0, 19).replace("T", " ");
    const insertOther = db.prepare(
      `INSERT INTO transactions(account_id, direction, amount, kind, expense_category_id,
        ref_type, description, business_unit, at, user_id)
       VALUES (?, 'out', ?, 'expense', ?, 'expense', ?, 'shop', ?, ?)`,
    );
    insertOther.run(shopId, 999_999, power, "لمستخدم آخر", nowUtc, otherId);
    insertOther.run(shopId, 777_777, power, "أمس", "2000-01-01 10:00:00", userId);

    const read = await app.inject({
      method: "GET",
      url: "/api/v1/accounts/my-expenses?page=1&pageSize=10",
      headers,
    });
    expect(read.statusCode).toBe(200);
    const body = read.json() as {
      items: Array<{ description: string | null; actor_name: string | null; amount: number }>;
      count: number;
      total_amount: number;
      actor_name: string | null;
    };
    expect(body.count).toBe(2);
    expect(body.total_amount).toBe(200);
    expect(body.actor_name).toBe("أحمد");
    expect(body.items.map((row) => row.description).sort()).toEqual(["كهرباء اليوم", "متنوعة اليوم"]);
    expect(body.items.every((row) => row.actor_name === "أحمد")).toBe(true);

    const ownerRead = await app.inject({
      method: "GET",
      url: "/api/v1/accounts/my-expenses",
      headers: { "x-owner-token": ownerToken },
    });
    expect(ownerRead.statusCode).toBe(200);
    expect((ownerRead.json() as { count: number }).count).toBe(0);

    await app.close();
    db.close();
  });
});
