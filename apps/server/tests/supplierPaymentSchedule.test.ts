import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { buildApp } from "../src/app.js";
import { freshDb } from "../src/testUtils.js";
import * as allocationsRepo from "../src/repositories/paymentAllocationsRepository.js";
import * as suppliersRepo from "../src/repositories/suppliersRepository.js";
import { Errors } from "../src/errors.js";
import { paySupplier } from "../src/services/supplierPaymentsService.js";
import { SupplierPaymentScheduleService } from "../src/services/supplierPaymentScheduleService.js";
import type { Db } from "../src/db/index.js";

type App = Awaited<ReturnType<typeof buildApp>>;

function seedSupplier(db: Db): number {
  return suppliersRepo.insertSupplier(db, {
    name: "مورد المواعيد",
    phone: null,
    address: null,
    business: null,
    notes: null,
  });
}

function txCount(db: Db): number {
  return (db.prepare("SELECT COUNT(*) c FROM transactions").get() as { c: number }).c;
}

/** AppError sets Error.message to its code; assert on that stable code. */
function expectErrorCode(run: () => void, code: string): void {
  try {
    run();
  } catch (error) {
    expect((error as { code?: string }).code).toBe(code);
    return;
  }
  throw new Error(`Expected an error with code ${code}`);
}

describe("supplier payment schedule service (Cairo clock injected)", () => {
  let db: Db;
  // 23:00 UTC on 29 Nov is already 01:00 on 30 Nov in Cairo (UTC+2).
  let now = Date.UTC(2026, 10, 29, 23, 0);
  const clock = () => now;

  beforeEach(() => {
    db = freshDb();
    now = Date.UTC(2026, 10, 29, 23, 0);
  });
  afterEach(() => db.close());

  it("is a plan only: no cash row and no supplier balance change", () => {
    const service = new SupplierPaymentScheduleService(db, clock);
    const supplierId = seedSupplier(db);
    const before = txCount(db);

    const row = service.create(supplierId, {
      due_date: "2026-11-28",
      amount: 12050,
      note: "دفعة النصف",
    });

    expect(row.original_due_date).toBe("2026-11-28");
    expect(row.status).toBe("scheduled");
    expect(txCount(db)).toBe(before);
    expect(allocationsRepo.supplierRemaining(db, supplierId)).toBe(0);
    expect(service.list(supplierId)[0]!.overdue).toBe(true);
  });

  it("derives overdue at read time and rejects a past or today postponement", () => {
    const service = new SupplierPaymentScheduleService(db, clock);
    const supplierId = seedSupplier(db);
    const row = service.create(supplierId, {
      due_date: "2026-11-28",
      amount: 5000,
    });

    const postponed = service.postpone(supplierId, row.id, {
      due_date: "2026-12-02",
      reason: "المورد وافق",
    });
    expect(postponed.due_date).toBe("2026-12-02");
    expect(postponed.original_due_date).toBe("2026-11-28");
    expect(postponed.postpone_count).toBe(1);
    expect(service.list(supplierId)[0]!.overdue).toBe(false);

    expectErrorCode(
      () => service.postpone(supplierId, row.id, { due_date: "2026-11-30" }),
      Errors.supplierSchedulePastDate().code,
    );
    expect(() =>
      service.postpone(supplierId, row.id, { due_date: "2026-12-01" }),
    ).not.toThrow();
    expect(service.list(supplierId)[0]!.postpone_count).toBe(2);

    const later = service.create(supplierId, {
      due_date: "2026-11-29",
      amount: 7000,
    });
    const alert = service.overdueAlert();
    expect(alert.items.map((item) => item.id)).toContain(later.id);
    expect(alert.total).toBe(7000);
  });

  it("rejects a non-positive amount and a closed row edit", () => {
    const service = new SupplierPaymentScheduleService(db, clock);
    const supplierId = seedSupplier(db);
    const row = service.create(supplierId, {
      due_date: "2026-12-05",
      amount: 1000,
    });
    expect(() =>
      service.create(supplierId, { due_date: "2026-12-06", amount: 0 }),
    ).toThrow();
    service.cancel(supplierId, row.id, { reason: "اتفقنا على غيره" });
    expectErrorCode(
      () => service.update(supplierId, row.id, { amount: 2000 }),
      Errors.supplierScheduleClosed().code,
    );
  });

  it("links a real payment in the same transaction and marks the schedule paid", () => {
    const service = new SupplierPaymentScheduleService(db, clock);
    const supplierId = seedSupplier(db);
    db.prepare(
      `INSERT INTO purchase_invoices(number, kind, supplier_id, invoice_date, subtotal, total, status)
       VALUES (1, 'products', ?, '2026-11-20', 10000, 10000, 'posted')`,
    ).run(supplierId);
    const row = service.create(supplierId, {
      due_date: "2026-12-01",
      amount: 10000,
    });

    const dry = paySupplier(db, supplierId, {
      amount: 10000,
      schedule_id: row.id,
      dry_run: true,
    });
    expect(dry.dry_run).toBe(true);
    expect(txCount(db)).toBe(0);

    const paid = paySupplier(db, supplierId, {
      amount: 10000,
      schedule_id: row.id,
    });
    const after = service.list(supplierId).find((item) => item.id === row.id)!;
    expect(after.status).toBe("paid");
    expect(after.payment_transaction_id).toBe(paid.transaction_id);
    expect(allocationsRepo.supplierRemaining(db, supplierId)).toBe(0);
  });
});

describe("supplier schedule routes under auth_enforced = 0", () => {
  let db: Db;
  let app: App;
  let ownerToken: string;
  let userId: number;
  let headers: Record<string, string>;
  let supplierId: number;

  beforeEach(async () => {
    db = freshDb();
    app = await buildApp({ db });
    const setup = await app.inject({
      method: "POST",
      url: "/api/v1/setup",
      payload: { password: "supersecret1" },
    });
    const { lan_access_key: lanKey } = setup.json() as { lan_access_key: string };
    ({ token: ownerToken } = (
      await app.inject({
        method: "POST",
        url: "/api/v1/owner/unlock",
        payload: { password: "supersecret1" },
      })
    ).json() as { token: string });
    ({ id: userId } = (
      await app.inject({
        method: "POST",
        url: "/api/v1/users",
        headers: { "x-owner-token": ownerToken },
        payload: { name: "كاشير المواعيد", role: "cashier", pin: "1234" },
      })
    ).json() as { id: number });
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
    headers = {
      "x-device-token": deviceToken,
      "x-session-token": sessionToken,
    };
    supplierId = (
      (
        await app.inject({
          method: "POST",
          url: "/api/v1/suppliers",
          headers: { "x-owner-token": ownerToken },
          payload: { name: "مورد الصلاحيات" },
        })
      ).json() as { id: number }
    ).id;
  });
  afterEach(async () => {
    await app.close();
    db.close();
  });

  async function grant(permissions: string[]) {
    const response = await app.inject({
      method: "PUT",
      url: `/api/v1/users/${userId}/permissions`,
      headers: { "x-owner-token": ownerToken },
      payload: { permissions },
    });
    expect(response.statusCode).toBe(200);
  }

  it("allows schedule management only with its permission and the alert only with pay permission", async () => {
    await grant(["action.supplier.schedule.manage"]);
    const created = await app.inject({
      method: "POST",
      url: `/api/v1/suppliers/${supplierId}/schedule`,
      headers,
      payload: { due_date: "2026-12-10", amount: 2500, note: "قسط" },
    });
    expect(created.statusCode).toBe(201);
    const scheduleId = (created.json() as { id: number }).id;

    expect(
      (
        await app.inject({
          method: "GET",
          url: `/api/v1/suppliers/${supplierId}/schedule`,
          headers,
        })
      ).statusCode,
    ).toBe(200);
    expect(
      (
        await app.inject({
          method: "POST",
          url: `/api/v1/suppliers/${supplierId}/schedule/${scheduleId}/postpone`,
          headers,
          payload: { due_date: "2026-12-11" },
        })
      ).statusCode,
    ).toBe(200);
    expect(
      (
        await app.inject({
          method: "GET",
          url: "/api/v1/suppliers/schedule/overdue-alert",
          headers,
        })
      ).statusCode,
    ).toBe(403);

    await grant([
      "action.supplier.schedule.manage",
      "action.supplier.pay",
    ]);
    expect(
      (
        await app.inject({
          method: "GET",
          url: "/api/v1/suppliers/schedule/overdue-alert",
          headers,
        })
      ).json(),
    ).toMatchObject({ count: 0, total: 0 });

    await grant(["action.supplier.pay"]);
    const denied = await app.inject({
      method: "GET",
      url: `/api/v1/suppliers/${supplierId}/schedule`,
      headers,
    });
    expect(denied.statusCode).toBe(403);
    expect(denied.json().code).toBe("PERMISSION_REQUIRED");
  });
});
