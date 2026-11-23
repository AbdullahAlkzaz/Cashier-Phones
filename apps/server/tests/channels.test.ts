import { beforeEach, describe, expect, it } from "vitest";
import { openDb, migrate, type Db } from "../src/db/index.js";
import {
  activateChannel,
  createChannel,
  getPaymentMethods,
  updateChannel,
} from "../src/services/accountsService.js";
import { buildApp } from "../src/app.js";
import { OwnerSessions } from "../src/auth/ownerSession.js";
import { normalizeEgyptMobile } from "@cashier/shared";
import { signedSum } from "../src/testUtils.js";
import * as accountsRepo from "../src/repositories/accountsRepository.js";
import { AppError } from "../src/errors.js";

let db: Db;

const ctx = {};

function capture(fn: () => void): AppError | undefined {
  try {
    fn();
  } catch (e) {
    return e as AppError;
  }
  return undefined;
}
const one = <T>(sql: string, ...params: unknown[]): T => db.prepare(sql).get(...params) as T;
const auditOf = (action: string) =>
  one<{ before_json: string | null; after_json: string | null } | undefined>(
    "SELECT before_json, after_json FROM audit_log WHERE action = ? ORDER BY id DESC LIMIT 1",
    action,
  );

function accountIdOf(code: string): number {
  return accountsRepo.findAccount(db, code)!.id;
}

const M = "01009993570"; // Egyptian mobile: 0 + 10 digits
const AR = "٠١٠٠٩٩٩٣٥٧٠"; // same number in Arabic digits — normalizes to M

beforeEach(() => {
  db = openDb(":memory:");
  migrate(db);
});

describe("payment channels (wallets) + holder name (0017)", () => {
  it("wallet: valid mobile identifier, no opening balance → no adjustment", () => {
    const view = createChannel(db, { type: "wallet", name: "فودافون", identifier: M, is_service: false, brand: "vodafone" }, ctx);
    expect(view.identifier).toBe(M);
    expect(view.holder_name).toBeNull();
    expect(view.balance).toBe(0);
    expect(
      one<{ n: number }>("SELECT COUNT(*) AS n FROM transactions WHERE ref_type = 'opening_balance'").n,
    ).toBe(0);
    expect(accountsRepo.balanceOf(db, accountIdOf(view.code))).toBe(0);
  });

  it("instapay: mobile (spaces + Arabic digits + +20) → normalized to the app form; opening balance posted", () => {
    expect(normalizeEgyptMobile(AR)).toBe(M);
    const view = createChannel(
      db,
      { type: "instapay", name: "محفظة إنستاباي", identifier: "+20 100 999 3570", is_service: true, brand: "instapay", opening_balance: 5000 },
      ctx,
    );
    expect(view.identifier).toBe(M);
    const row = one<Record<string, unknown>>(
      "SELECT direction, amount, kind, ref_type, description, business_unit FROM transactions WHERE ref_type = 'opening_balance'",
    );
    expect(row).toMatchObject({ direction: "in", amount: 5000, kind: "adjustment", business_unit: "service" });
    expect(row.description).toBe(`رصيد افتتاحي ${view.name}`);
    const id = accountIdOf(view.code);
    expect(accountsRepo.balanceOf(db, id)).toBe(5000);
    expect(accountsRepo.balanceOf(db, id)).toBe(signedSum(db, id)); // invariant (a)
  });

  it("instapay: Arabic digits identifier is normalized too", () => {
    const view = createChannel(db, { type: "instapay", name: "جيب", identifier: AR, is_service: false }, ctx);
    expect(view.identifier).toBe(M);
  });

  it("instapay: address is lowercased", () => {
    const view = createChannel(db, { type: "instapay", name: "متجر", identifier: "TESTING@InstaPay.IO", is_service: false }, ctx);
    expect(view.identifier).toBe("testing@instapay.io");
  });

  it("rejects invalid values with a clear Arabic error", () => {
    // address without @
    expect(() => createChannel(db, { type: "instapay", name: "x", identifier: "namenobank", is_service: false }, ctx)).toThrow(AppError);
    // wrong-length mobile for instapay and wallet
    expect(() => createChannel(db, { type: "instapay", name: "x", identifier: "0123", is_service: true }, ctx)).toThrow(AppError);
    expect(() => createChannel(db, { type: "wallet", name: "x", identifier: "12345", is_service: false }, ctx)).toThrow(AppError);
    // address for wallet
    expect(() => createChannel(db, { type: "wallet", name: "x", identifier: "a@b.io", is_service: false }, ctx)).toThrow(AppError);
  });

  it("duplicate identifier after normalization rejected; other type is a different namespace", () => {
    createChannel(db, { type: "instapay", name: "أ", identifier: M, is_service: true }, ctx);
    expect(() => createChannel(db, { type: "instapay", name: "ب", identifier: "+20 100 999 3570", is_service: true }, ctx)).toThrow(AppError);
    const wallet = createChannel(db, { type: "wallet", name: "و", identifier: M, is_service: false }, ctx);
    expect(wallet.code).toMatch(/^wallet_\d+$/);
  });

  it("opening_balance = 0 posts no adjustment", () => {
    createChannel(db, { type: "wallet", name: "محفظة", identifier: "01010101010", is_service: false, opening_balance: 0 }, ctx);
    expect(one<{ n: number }>("SELECT COUNT(*) AS n FROM transactions WHERE ref_type = 'opening_balance'").n).toBe(0);
  });

  it("holder_name: saved, edited, audited, empty → null", () => {
    const view = createChannel(db, { type: "wallet", name: "محفظة", identifier: "01010101010", is_service: false, holder_name: "عبدالله" }, ctx);
    expect(view.holder_name).toBe("عبدالله");
    updateChannel(db, view.code, { holder_name: "عبدالرحمن" }, ctx);
    const id = accountIdOf(view.code);
    expect(one<{ holder_name: string | null }>("SELECT holder_name FROM accounts WHERE id = ?", id).holder_name).toBe("عبدالرحمن");
    const audit = auditOf("channel.update_holder_name");
    expect(audit?.after_json && JSON.parse(audit.after_json)).toMatchObject({ account: view.code, holder_name: "عبدالرحمن" });
    expect(audit?.before_json && JSON.parse(audit.before_json)).toMatchObject({ account: view.code, holder_name: "عبدالله" });
    updateChannel(db, view.code, { holder_name: "" }, ctx);
    expect(one<{ holder_name: string | null }>("SELECT holder_name FROM accounts WHERE id = ?", id).holder_name).toBeNull();
  });

  it("updateChannel: normalizes identifier to the app form", () => {
    const view = createChannel(db, { type: "instapay", name: "جيب", identifier: "testing@instapay.io", is_service: false }, ctx);
    expect(view.identifier).toBe("testing@instapay.io");
    updateChannel(db, view.code, { identifier: "TESTING2@InstaPay.IO" }, ctx);
    expect(one<{ identifier: string }>("SELECT identifier FROM accounts WHERE id = ?", accountIdOf(view.code)).identifier).toBe("testing2@instapay.io");
  });

  it("disable rejected while the balance is non-zero; allowed when zero", () => {
    const withBalance = createChannel(db, { type: "wallet", name: "باب", identifier: "01011111111", is_service: false, opening_balance: 500 }, ctx);
    expect(() => updateChannel(db, withBalance.code, { is_active: false }, ctx)).toThrow(AppError);
    const withoutBalance = createChannel(db, { type: "wallet", name: "جيب", identifier: "01022222222", is_service: false }, ctx);
    updateChannel(db, withoutBalance.code, { is_active: false }, ctx);
    expect(one<{ is_active: number }>("SELECT is_active FROM accounts WHERE id = ?", accountIdOf(withoutBalance.code))).toMatchObject({ is_active: 0 });
  });

  it("staff: getPaymentMethods returns holder_name but never balances", () => {
    const view = createChannel(db, { type: "wallet", name: "فودافون", identifier: "01009993570", is_service: false, holder_name: "عبدالله", opening_balance: 1000 }, ctx);
    const m = getPaymentMethods(db, "shop").find((x) => x.code === view.code);
    expect(m?.holder_name).toBe("عبدالله");
    expect(m?.identifier).toBe("01009993570");
    expect("balance" in (m ?? {})).toBe(false);
  });
  it("createChannel: duplicate identifier on a DISABLED wallet → CHANNEL_ACTIVATE_INSTEAD + reactivate code", () => {
    const a = createChannel(db, { type: "wallet", name: "فودافون", identifier: M, is_service: false, brand: "vodafone" }, ctx);
    updateChannel(db, a.code, { is_active: false }, ctx);
    const err = capture(() =>
      createChannel(db, { type: "wallet", name: "فودافون جديد", identifier: M, is_service: false }, ctx),
    );
    expect(err?.code).toBe("CHANNEL_ACTIVATE_INSTEAD");
    expect((err?.details as { code?: string } | undefined)?.code).toBe(a.code);
    expect(err?.messageAr).toContain("معطلة");
  });

  it("activateChannel: reactivates + audit_log", () => {
    const a = createChannel(db, { type: "wallet", name: "فودافون", identifier: M, is_service: false, holder_name: "عبدالله" }, ctx);
    updateChannel(db, a.code, { is_active: false }, ctx);
    const view = activateChannel(db, a.code, ctx);
    expect(view.is_active).toBe(true);
    expect(view.holder_name).toBe("عبدالله");
    const audit = one<{ action: string; after_json: string | null }>(
      "SELECT action, after_json FROM audit_log WHERE action = 'channel.activate' ORDER BY id DESC LIMIT 1",
    );
    expect(audit.action).toBe("channel.activate");
    expect(JSON.parse(audit.after_json!)).toMatchObject({ code: a.code, is_active: 1 });
  });

  it("activateChannel: rejects when another ACTIVE account has the same identifier", () => {
    const a = createChannel(db, { type: "wallet", name: "أ", identifier: M, is_service: false }, ctx);
    updateChannel(db, a.code, { is_active: false }, ctx);
    // Another active wallet with the same identifier (inserted directly, bypassing createChannel's dup check).
    const bId = accountsRepo.insertChannel(db, { type: "wallet", name: "ب", identifier: M, isService: false, brand: null, holder_name: null });
    accountsRepo.setAccountCode(db, bId, `wallet_${bId}`);
    expect(capture(() => activateChannel(db, a.code, ctx))?.code).toBe("CHANNEL_EXISTS");
  });

  it("disabled wallet not in getPaymentMethods (المعطّلة لا تظهر في اختيار طريقة الدفع)", () => {
    const a = createChannel(db, { type: "wallet", name: "فودافون", identifier: M, is_service: false, holder_name: "عبدالله" }, ctx);
    updateChannel(db, a.code, { is_active: false }, ctx);
    expect(getPaymentMethods(db, "shop").map((m) => m.code)).not.toContain(a.code);
  });

  it("route: activate endpoint blocked for staff (OWNER_REQUIRED — الموظف ممنوع)", async () => {
    const sessions = new OwnerSessions(() => 0);
    const app = await buildApp({ db, sessions });
    const w = createChannel(db, { type: "wallet", name: "فودافون", identifier: M, is_service: false }, ctx);
    updateChannel(db, w.code, { is_active: false }, ctx);
    const res = await app.inject({ method: "POST", url: `/api/v1/accounts/channels/${w.code}/activate`, payload: {} });
    expect(res.statusCode).toBe(403);
    expect(res.json().code).toBe("OWNER_REQUIRED");
    await app.close();
  });
});
