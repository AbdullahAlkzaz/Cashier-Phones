import { describe, it, expect, beforeEach } from "vitest";
import { openDb, migrate, type Db } from "../src/db/index.js";
import { buildApp } from "../src/app.js";
import { OwnerSessions } from "../src/auth/ownerSession.js";

let db: Db;
let now: number;
let sessions: OwnerSessions;
const LAN = "192.168.1.20";
async function make() {
  db = openDb(":memory:");
  migrate(db);
  now = 1_000_000;
  sessions = new OwnerSessions(() => now);
  return buildApp({ db, sessions });
}
const json = (r: { body: string }) => JSON.parse(r.body);

describe("migrations", () => {
  it("creates all tables, seeds settings, and is idempotent", () => {
    const d = openDb(":memory:");
    expect(migrate(d)).toEqual([
      "0001_init.sql",
      "0002_phone_serial.sql",
      "0003_phone_min_price.sql",
      "0004_purchase_attachments.sql",
      "0005_supplier_details.sql",
      "0006_supplier_report_indexes.sql",
      "0007_individual_sellers.sql",
      "0008_stock_lots.sql",
      "0009_repairs.sql",
      "0010_repair_part_price.sql",
      "0011_closing_review.sql",
      "0012_payment_channels.sql",
      "0013_repair_price_requests.sql",
      "0014_cashbox_fixes.sql",
      "0015_supplier_debts.sql",
      "0016_wallet_brand.sql",
      "0017_wallet_account_holder.sql",
      "0018_sticker_alignment.sql",
      "0019_closing_basics.sql",
      "0020_main_safe_and_deposits.sql",
      "0021_owner_draws_and_low_balance.sql",
      "0022_recurring_expenses.sql",
      "0023_users_devices_actors.sql",
      "0024_user_permissions.sql",
      "0025_repair_part_source.sql",
      "0026_expense_receipt_image.sql",
      "0027_supplier_payment_schedule.sql",
      "0028_owner_identity.sql",
      "0029_sale_payment_allocations.sql",
      "0030_performance_indexes.sql",
      "0031_cleanup_duplicate_local_devices.sql",
      "0032_stock_movement_opening_reasons.sql",
      "0033_import_batches.sql",
      "0034_customer_debts.sql",
      "0035_customer_credit_limit_nullable.sql",
      "0036_search_fts.sql",
      "0037_repair_lock_type.sql",
      "0038_phone_missing_status.sql",
      "0039_stocktake.sql",
      "0040_idempotency_keys.sql",
      "0041_device_catalog.sql",
      "0042_shortage_items.sql",
      "0043_purchase_orders.sql",
      "0044_cashier_inventory_tabs.sql",
    ]);
    expect(migrate(d)).toEqual([]);
    const n = (
      d
        .prepare(
          "SELECT count(*) c FROM sqlite_master WHERE type='table' AND name NOT LIKE '\\_%' ESCAPE '\\' AND name NOT LIKE 'sqlite_%'",
        )
        .get() as { c: number }
    ).c;
    expect(n).toBe(62); // ... 0036 adds search_fts plus its five FTS5 shadow tables; 0039 adds stock_count_unknowns; 0040 adds idempotency_keys; 0041 adds device_brands and device_models; 0042 adds shortage_items; 0043 adds purchase_orders and purchase_order_items
    expect(
      (
        d
          .prepare("SELECT value FROM settings WHERE key='tax_enabled'")
          .get() as { value: string }
      ).value,
    ).toBe("0");
  });
});

describe("setup + owner auth", () => {
  let app: Awaited<ReturnType<typeof make>>;
  beforeEach(async () => {
    app = await make();
  });

  it("allows the Vite origin to preflight PATCH with Cashier auth headers", async () => {
    await setup();
    const response = await app.inject({
      method: "OPTIONS",
      url: "/api/v1/products/1",
      headers: {
        origin: "http://127.0.0.1:5173",
        "access-control-request-method": "PATCH",
        "access-control-request-headers":
          "content-type,x-cashier-local-token,x-owner-token,x-access-key,x-device-name",
      },
    });
    expect(response.statusCode).toBe(204);
    expect(response.headers["access-control-allow-origin"]).toBe(
      "http://127.0.0.1:5173",
    );
    expect(response.headers["access-control-allow-methods"]).toContain("PATCH");
    expect(response.headers["access-control-allow-headers"]).toContain(
      "x-cashier-local-token",
    );
    const { token } = json(
      await app.inject({
        method: "POST",
        url: "/api/v1/owner/unlock",
        payload: { password: "supersecret1" },
      }),
    );
    const product = await app.inject({
      method: "POST",
      url: "/api/v1/products",
      headers: { "x-owner-token": token },
      payload: {
        name: "كابل",
        type: "accessory",
        cost_price: 100,
        sale_price: 150,
        min_qty: 0,
      },
    });
    expect(product.statusCode).toBe(201);
    const updated = await app.inject({
      method: "PATCH",
      url: `/api/v1/products/${json(product).id}`,
      headers: { origin: "http://127.0.0.1:5173", "x-owner-token": token },
      payload: {
        name: "كابل معدل",
        cost_price: 100,
        sale_price: 150,
        min_qty: 0,
      },
    });
    expect(updated.statusCode).toBe(200);
    expect(json(updated).name).toBe("كابل معدل");
  });

  it("reports not set up, then sets up once and returns secrets once", async () => {
    expect(json(await app.inject("/api/v1/setup/status")).is_setup).toBe(false);
    const r = await app.inject({
      method: "POST",
      url: "/api/v1/setup",
      payload: { password: "supersecret1", shop_name: "محل النور" },
    });
    expect(r.statusCode).toBe(201);
    const body = json(r);
    expect(body.recovery_code).toMatch(/^[A-Z2-9]{4}(-[A-Z2-9]{4}){3}$/);
    expect(body.lan_access_key.length).toBeGreaterThan(20);
    const again = await app.inject({
      method: "POST",
      url: "/api/v1/setup",
      payload: { password: "another-pass1" },
    });
    expect(again.statusCode).toBe(409);
    // password is stored hashed, never in plain text
    const row = db.prepare("SELECT password_hash FROM owner_auth").get() as {
      password_hash: string;
    };
    expect(row.password_hash.startsWith("$argon2id$")).toBe(true);
  });

  it("rejects weak password and remote setup", async () => {
    expect(
      (
        await app.inject({
          method: "POST",
          url: "/api/v1/setup",
          payload: { password: "short" },
        })
      ).statusCode,
    ).toBe(400);
    const r = await app.inject({
      method: "POST",
      url: "/api/v1/setup",
      remoteAddress: LAN,
      payload: { password: "supersecret1" },
    });
    expect(r.statusCode).toBe(403);
  });

  it("allows embedded Cashier setup over its LAN-bound address only with the Main-process token", async () => {
    const tokenApp = await (async () => {
      db = openDb(":memory:");
      migrate(db);
      now = 1_000_000;
      return buildApp({
        db,
        sessions: new OwnerSessions(() => now),
        localSetupToken: "main-process-token",
      });
    })();
    const denied = await tokenApp.inject({
      method: "POST",
      url: "/api/v1/setup",
      remoteAddress: LAN,
      headers: { "x-cashier-local-token": "wrong" },
      payload: { password: "supersecret1" },
    });
    expect(denied.statusCode).toBe(403);
    const allowed = await tokenApp.inject({
      method: "POST",
      url: "/api/v1/setup",
      remoteAddress: LAN,
      headers: { "x-cashier-local-token": "main-process-token" },
      payload: { password: "supersecret1" },
    });
    expect(allowed.statusCode).toBe(201);
    await tokenApp.close();
  });

  it("allows the embedded local token to load settings, while a LAN client without it is rejected", async () => {
    const tokenApp = await (async () => {
      db = openDb(":memory:");
      migrate(db);
      now = 1_000_000;
      return buildApp({
        db,
        sessions: new OwnerSessions(() => now),
        localSetupToken: "main-process-token",
      });
    })();
    const setup = await tokenApp.inject({
      method: "POST",
      url: "/api/v1/setup",
      remoteAddress: LAN,
      headers: { "x-cashier-local-token": "main-process-token" },
      payload: { password: "supersecret1" },
    });
    expect(setup.statusCode).toBe(201);
    const remote = await tokenApp.inject({
      url: "/api/v1/settings",
      remoteAddress: LAN,
    });
    expect(remote.statusCode).toBe(401);
    const local = await tokenApp.inject({
      url: "/api/v1/settings",
      remoteAddress: LAN,
      headers: { "x-cashier-local-token": "main-process-token" },
    });
    expect(local.statusCode).toBe(200);
    await tokenApp.close();
  });

  async function setup() {
    return json(
      await app.inject({
        method: "POST",
        url: "/api/v1/setup",
        payload: { password: "supersecret1" },
      }),
    );
  }

  it("unlock works; settings update needs owner; secrets never exposed; audit written", async () => {
    await setup();
    const denied = await app.inject({
      method: "PUT",
      url: "/api/v1/settings",
      payload: { shop_name: "x" },
    });
    expect(denied.statusCode).toBe(403);
    const un = await app.inject({
      method: "POST",
      url: "/api/v1/owner/unlock",
      payload: { password: "supersecret1" },
    });
    expect(un.statusCode).toBe(200);
    const { token } = json(un);
    const ok = await app.inject({
      method: "PUT",
      url: "/api/v1/settings",
      headers: { "x-owner-token": token },
      payload: { shop_name: "محل النور", qr_enabled: "1" },
    });
    expect(ok.statusCode).toBe(200);
    expect(json(ok).shop_name).toBe("محل النور");
    expect(json(ok).lan_key_hash).toBeUndefined();
    const bad = await app.inject({
      method: "PUT",
      url: "/api/v1/settings",
      headers: { "x-owner-token": token },
      payload: { lan_key_hash: "x" },
    });
    expect(bad.statusCode).toBe(400);
    expect(
      (
        db
          .prepare(
            "SELECT count(*) c FROM audit_log WHERE action='settings.update'",
          )
          .get() as { c: number }
      ).c,
    ).toBe(1);
  });

  it("locks after 5 wrong passwords, and unlocks after the lock time", async () => {
    await setup();
    for (let i = 0; i < 5; i++) {
      const r = await app.inject({
        method: "POST",
        url: "/api/v1/owner/unlock",
        payload: { password: "wrong-pass" },
      });
      expect(r.statusCode).toBe(401);
    }
    const locked = await app.inject({
      method: "POST",
      url: "/api/v1/owner/unlock",
      payload: { password: "supersecret1" },
    });
    expect(locked.statusCode).toBe(429);
    now += 61_000;
    expect(
      (
        await app.inject({
          method: "POST",
          url: "/api/v1/owner/unlock",
          payload: { password: "supersecret1" },
        })
      ).statusCode,
    ).toBe(200);
  });

  it("owner session expires after 10 idle minutes", async () => {
    await setup();
    const { token } = json(
      await app.inject({
        method: "POST",
        url: "/api/v1/owner/unlock",
        payload: { password: "supersecret1" },
      }),
    );
    now += 5 * 60_000;
    expect(
      (
        await app.inject({
          method: "PUT",
          url: "/api/v1/settings",
          headers: { "x-owner-token": token },
          payload: { shop_phone: "1" },
        })
      ).statusCode,
    ).toBe(200); // refreshes
    now += 9 * 60_000;
    expect(
      (
        await app.inject({
          method: "PUT",
          url: "/api/v1/settings",
          headers: { "x-owner-token": token },
          payload: { shop_phone: "2" },
        })
      ).statusCode,
    ).toBe(200);
    now += 11 * 60_000;
    expect(
      (
        await app.inject({
          method: "PUT",
          url: "/api/v1/settings",
          headers: { "x-owner-token": token },
          payload: { shop_phone: "3" },
        })
      ).statusCode,
    ).toBe(403);
  });

  it("auto_lock_minutes = 0 disables idle lock until absolute expiry", async () => {
    const localDb = openDb(":memory:");
    migrate(localDb);
    localDb
      .prepare("UPDATE settings SET value='0' WHERE key='auto_lock_minutes'")
      .run();
    let localNow = 1_000_000;
    const localApp = await buildApp({ db: localDb, authClock: () => localNow });
    await localApp.inject({
      method: "POST",
      url: "/api/v1/setup",
      payload: { password: "supersecret1" },
    });
    const { token } = json(
      await localApp.inject({
        method: "POST",
        url: "/api/v1/owner/unlock",
        payload: { password: "supersecret1" },
      }),
    );

    localNow += 11 * 60_000;
    expect(
      (
        await localApp.inject({
          method: "PUT",
          url: "/api/v1/settings",
          headers: { "x-owner-token": token },
          payload: { shop_phone: "1" },
        })
      ).statusCode,
    ).toBe(200);

    localNow += 16 * 60 * 60 * 1000;
    expect(
      (
        await localApp.inject({
          method: "PUT",
          url: "/api/v1/settings",
          headers: { "x-owner-token": token },
          payload: { shop_phone: "2" },
        })
      ).statusCode,
    ).toBe(403);
    await localApp.close();
    localDb.close();
  });

  it("audit log stores the decoded Arabic device name", async () => {
    await setup();
    await app.inject({
      method: "POST",
      url: "/api/v1/owner/unlock",
      headers: { "x-device-name": encodeURIComponent("الصيانة") },
      payload: { password: "wrong-pass" },
    });
    const row = db
      .prepare(
        "SELECT device_name FROM audit_log WHERE action='owner.unlock_failed'",
      )
      .get() as { device_name: string };
    expect(row.device_name).toBe("الصيانة");
  });

  it("LAN clients need the access key, but the key alone does not open ordinary routes; the Cashier PC (loopback) does not need it", async () => {
    const { lan_access_key } = await setup();
    expect(
      (await app.inject({ url: "/api/v1/settings", remoteAddress: LAN }))
        .statusCode,
    ).toBe(401);
    expect(
      (
        await app.inject({
          url: "/api/v1/settings",
          remoteAddress: LAN,
          headers: { "x-access-key": "wrong" },
        })
      ).statusCode,
    ).toBe(401);
    const keyOnly = await app.inject({
      url: "/api/v1/settings",
      remoteAddress: LAN,
      headers: { "x-access-key": lan_access_key },
    });
    expect(keyOnly.statusCode).toBe(403);
    expect(keyOnly.json().code).toBe("LAN_KEY_SCOPE");
    expect((await app.inject({ url: "/api/v1/settings" })).statusCode).toBe(
      200,
    );
  });

  it("recovery code resets password, rotates code, and kills sessions", async () => {
    const { recovery_code } = await setup();
    const { token } = json(
      await app.inject({
        method: "POST",
        url: "/api/v1/owner/unlock",
        payload: { password: "supersecret1" },
      }),
    );
    const bad = await app.inject({
      method: "POST",
      url: "/api/v1/owner/reset",
      payload: {
        recovery_code: "AAAA-BBBB-CCCC-DDDD",
        new_password: "newpassword1",
      },
    });
    expect(bad.statusCode).toBe(401);
    const r = await app.inject({
      method: "POST",
      url: "/api/v1/owner/reset",
      payload: {
        recovery_code: recovery_code.toLowerCase(),
        new_password: "newpassword1",
      },
    });
    expect(r.statusCode).toBe(200);
    expect(json(r).recovery_code).not.toBe(recovery_code);
    expect(
      (
        await app.inject({
          method: "PUT",
          url: "/api/v1/settings",
          headers: { "x-owner-token": token },
          payload: { shop_phone: "1" },
        })
      ).statusCode,
    ).toBe(403);
    expect(
      (
        await app.inject({
          method: "POST",
          url: "/api/v1/owner/unlock",
          payload: { password: "newpassword1" },
        })
      ).statusCode,
    ).toBe(200);
  });
});

describe("VALIDATION errors (stage 2)", () => {
  it("returns translated fields for Zod failures", async () => {
    const app = await make();
    const res = await app.inject({ method: "POST", url: "/api/v1/accounts/expenses", payload: {}, headers: { "x-owner-token": sessions.create().token } });
    expect(res.statusCode).toBe(400);
    const body = res.json();
    expect(body.code).toBe("VALIDATION");
    expect(Array.isArray(body.fields)).toBe(true);
    expect(body.fields.length).toBeGreaterThan(0);
    expect(body.fields[0]).toMatchObject({ path: expect.any(String), message_ar: expect.any(String) });
    expect(typeof body.message_ar).toBe("string");
    await app.close();
  });
});
