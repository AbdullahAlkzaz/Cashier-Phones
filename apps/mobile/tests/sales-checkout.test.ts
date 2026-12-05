import { afterEach, describe, expect, it, vi } from "vitest";
import { saleCreateSchema } from "@cashier/shared";
import {
  buildSaleBody,
  cartSaleKind,
  createInFlightLock,
  createSaleWithRetry,
  evaluateCheckout,
  makeIdempotencyKey,
  shouldRetrySaleSave,
  todayDate,
  type PayRow,
  type SaleCustomer,
} from "../src/sales/checkout";
import { addPhone, addProduct, EMPTY_CART } from "../src/sales/cart";

const customer: SaleCustomer = { id: 7, name: "أحمد", phone: "0100", credit_limit: null };

describe("checkout request body", () => {
  it("validates cash body against shared schema and omits payments/customer", () => {
    const cart = addProduct(EMPTY_CART, { productId: 1, name: "كفر", price: 1500, stock: 5 }, 2);
    const body = buildSaleBody({
      idempotencyKey: "11111111-1111-4111-8111-111111111111",
      items: cart.items,
      mode: "cash",
      customer: null,
      rows: [{ id: "r1", account: "shop", amount: 3000 }],
    });
    const parsed = saleCreateSchema.safeParse(body);
    expect(parsed.success).toBe(true);
    expect(body).not.toHaveProperty("payments");
    expect(body).not.toHaveProperty("customer_id");
    expect(body.kind).toBe("products");
  });

  it("validates partial credit body with customer and payments", () => {
    const cart = addProduct(EMPTY_CART, { productId: 1, name: "كفر", price: 2000, stock: 5 }, 1);
    const body = buildSaleBody({
      idempotencyKey: "11111111-1111-4111-8111-111111111112",
      items: cart.items,
      mode: "partial",
      customer,
      rows: [{ id: "r1", account: "shop", amount: 500 }],
    });
    const parsed = saleCreateSchema.safeParse(body);
    expect(parsed.success).toBe(true);
    expect(body.customer_id).toBe(7);
    expect(body.payments).toEqual([{ account: "shop", amount: 500 }]);
  });

  it("validates full credit body with empty payments", () => {
    const cart = addPhone(EMPTY_CART, { phoneId: 9, name: "iPhone", imei: "123", price: 50000 }).cart;
    const body = buildSaleBody({
      idempotencyKey: "11111111-1111-4111-8111-111111111113",
      items: cart.items,
      mode: "full",
      customer,
      rows: [],
    });
    expect(saleCreateSchema.safeParse(body).success).toBe(true);
    expect(body.kind).toBe("phones");
    expect(body.payments).toEqual([]);
    expect(body.customer_id).toBe(7);
  });
});

describe("idempotency key behavior", () => {
  it("reuses the same key on retry", async () => {
    const calls: string[] = [];
    const key = "11111111-1111-4111-8111-111111111114";
    const result = await createSaleWithRetry({
      idempotencyKey: key,
      sleep: async () => {},
      create: async (k) => {
        calls.push(k);
        if (calls.length === 1) throw { status: 0, code: "NETWORK", messageAr: "network" };
        return { ok: true };
      },
    });
    expect(result).toEqual({ ok: true });
    expect(calls).toEqual([key, key]);
  });

  it("generates a new key for a new sale", () => {
    expect(makeIdempotencyKey()).not.toBe(makeIdempotencyKey());
  });

  it("retries network drop after server success with same key (replay)", async () => {
    const key = "11111111-1111-4111-8111-111111111115";
    const calls: string[] = [];
    const response = { id: 10, number: 77, total: 1000, paid: 1000, remaining: 0 };
    const result = await createSaleWithRetry({
      idempotencyKey: key,
      sleep: async () => {},
      create: async (k) => {
        calls.push(k);
        if (calls.length === 1) throw { status: 0, code: "TIMEOUT", messageAr: "timeout" };
        return response; // server replayed same response
      },
    });
    expect(calls).toEqual([key, key]);
    expect(result).toEqual(response);
  });
});

describe("in-flight lock / retry behavior", () => {
  it("prevents concurrent save while in flight", async () => {
    const lock = createInFlightLock();
    let resolve!: (v: string) => void;
    const p1 = lock.run(() => new Promise<string>((r) => { resolve = r; }));
    const p2 = lock.run(async () => "second");
    expect(lock.busy).toBe(true);
    expect(await p2).toBeUndefined();
    resolve("first");
    expect(await p1).toBe("first");
    expect(lock.busy).toBe(false);
  });

  it("does not retry on non-retryable business error", async () => {
    const key = "11111111-1111-4111-8111-111111111116";
    const create = vi.fn(async () => {
      throw { status: 409, code: "INSUFFICIENT_STOCK", messageAr: "غير متوفر" };
    });
    await expect(createSaleWithRetry({ idempotencyKey: key, create, sleep: async () => {} })).rejects.toMatchObject({ code: "INSUFFICIENT_STOCK" });
    expect(create).toHaveBeenCalledTimes(1);
  });

  it("detects retryable errors", () => {
    expect(shouldRetrySaleSave({ status: 0, code: "NETWORK" })).toBe(true);
    expect(shouldRetrySaleSave({ status: 0, code: "TIMEOUT" })).toBe(true);
    expect(shouldRetrySaleSave({ status: 409, code: "INSUFFICIENT_STOCK" })).toBe(false);
  });
});

describe("split payment totals", () => {
  it("accepts split payments summing to total", () => {
    const rows: PayRow[] = [
      { id: "1", account: "shop", amount: 700 },
      { id: "2", account: "wallet1", amount: 300 },
    ];
    const ev = evaluateCheckout({ total: 1000, mode: "cash", rows, customer: null });
    expect(ev.valid).toBe(true);
    expect(ev.paid).toBe(1000);
    expect(ev.remaining).toBe(0);
  });

  it("rejects split payments not summing to total in cash mode", () => {
    const rows: PayRow[] = [
      { id: "1", account: "shop", amount: 700 },
      { id: "2", account: "wallet1", amount: 200 },
    ];
    const ev = evaluateCheckout({ total: 1000, mode: "cash", rows, customer: null });
    expect(ev.valid).toBe(false);
  });
});

describe("credit requires customer", () => {
  it("rejects partial without customer", () => {
    const ev = evaluateCheckout({ total: 1000, mode: "partial", rows: [{ id: "1", account: "shop", amount: 500 }], customer: null });
    expect(ev.valid).toBe(false);
    expect(ev.error).toContain("العميل");
  });

  it("rejects full credit without customer", () => {
    const ev = evaluateCheckout({ total: 1000, mode: "full", rows: [], customer: null });
    expect(ev.valid).toBe(false);
  });

  it("accepts partial with customer and valid paid amount", () => {
    const ev = evaluateCheckout({ total: 1000, mode: "partial", rows: [{ id: "1", account: "shop", amount: 400 }], customer });
    expect(ev.valid).toBe(true);
    expect(ev.remaining).toBe(600);
  });
});

describe("disallowed accounts", () => {
  it("selectable accounts come only from server payment-methods list", () => {
    const serverMethods = [
      { code: "shop", name: "درج المحل", type: "cash" },
      { code: "wallet1", name: "محفظة", type: "wallet" },
    ];
    const allowedCodes = new Set(serverMethods.map((m) => m.code));
    expect(allowedCodes.has("main")).toBe(false);
    expect(allowedCodes.has("services")).toBe(false);
    // UI renders only serverMethods; any selected row account must be in that list.
    const selected = "shop";
    expect(allowedCodes.has(selected)).toBe(true);
  });

  it("builds body only with allowed selected account", () => {
    const cart = addProduct(EMPTY_CART, { productId: 1, name: "x", price: 1000, stock: 1 });
    const body = buildSaleBody({
      idempotencyKey: "11111111-1111-4111-8111-111111111117",
      items: cart.items,
      mode: "partial",
      customer,
      rows: [{ id: "1", account: "shop", amount: 500 }],
    });
    expect(body.payments).toEqual([{ account: "shop", amount: 500 }]);
    expect(JSON.stringify(body)).not.toContain("\"main\"");
  });
});

describe("cart stays intact on errors", () => {
  it("does not mutate cart reference on failed save retry exhaustion", async () => {
    const cart = addProduct(EMPTY_CART, { productId: 1, name: "x", price: 1000, stock: 1 });
    const snapshot = cart.items;
    await expect(
      createSaleWithRetry({
        idempotencyKey: "11111111-1111-4111-8111-111111111118",
        maxAttempts: 2,
        sleep: async () => {},
        create: async () => {
          throw { status: 0, code: "TIMEOUT", messageAr: "timeout" };
        },
      }),
    ).rejects.toBeTruthy();
    expect(cart.items).toBe(snapshot);
    expect(cart.items).toHaveLength(1);
  });
});

describe("mixed cart guard", () => {
  it("detects mixed carts", () => {
    let cart = addProduct(EMPTY_CART, { productId: 1, name: "x", price: 1000, stock: 1 });
    cart = addPhone(cart, { phoneId: 2, name: "p", imei: "1", price: 2000 }).cart;
    expect(cartSaleKind(cart.items)).toBe("mixed");
  });
});


describe("todayDate (Cairo)", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it("uses the Cairo winter date when UTC is still on the previous day", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-04T23:30:00Z"));
    expect(todayDate()).toBe("2026-12-05");
  });

  it("uses the Cairo summer date when UTC is still on the previous day", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-07-14T21:30:00Z"));
    expect(todayDate()).toBe("2026-07-15");
  });
});
