import { describe, expect, it } from "vitest";
import { idempotencyFor } from "./idempotency";

const body = { from: "shop", to: "main", amount: 5000 };
const attempt = (extra: object = {}) =>
  idempotencyFor("POST", "/accounts/transfers", { ...body, ...extra })!;

describe("idempotency keys", () => {
  it("keeps the key until the server answers for certain, then uses a new one", () => {
    const first = attempt();
    expect(attempt().key).toBe(first.key); // no answer: same operation
    first.answered(500);
    expect(attempt().key).toBe(first.key);
    first.answered(401);
    expect(attempt().key).toBe(first.key);
    first.answered(201);
    expect(attempt().key).not.toBe(first.key);
  });

  it("separates different data and skips reads, previews and other routes", () => {
    expect(attempt({ amount: 1 }).key).not.toBe(attempt({ amount: 2 }).key);
    expect(idempotencyFor("GET", "/accounts/deposits", undefined)).toBeNull();
    expect(idempotencyFor("POST", "/suppliers/3/payments", { dry_run: true })).toBeNull();
    expect(idempotencyFor("POST", "/suppliers/3/payments", { amount: 1 })).not.toBeNull();
    expect(idempotencyFor("POST", "/sales", body)).toBeNull();
  });
});
