import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  consumeAddPurchase,
  onAddPurchaseRequest,
  requestAddPurchase,
} from "../src/purchases/intent";

beforeEach(() => {
  consumeAddPurchase(0);
});

describe("purchase add request", () => {
  it("consumes a request once and drops a stale one", () => {
    requestAddPurchase(1_000);
    expect(consumeAddPurchase(1_001)).toBe(true);
    expect(consumeAddPurchase(1_002)).toBe(false);

    requestAddPurchase(1_000);
    expect(consumeAddPurchase(16_001)).toBe(false);
  });

  it("notifies listeners and unsubscribes", () => {
    const onAdd = vi.fn();
    const off = onAddPurchaseRequest(onAdd);

    requestAddPurchase(1_000);
    expect(onAdd).toHaveBeenCalledTimes(1);

    off();
    requestAddPurchase(2_000);
    expect(onAdd).toHaveBeenCalledTimes(1);
  });
});
