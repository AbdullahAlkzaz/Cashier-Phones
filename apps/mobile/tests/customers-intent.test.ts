import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  consumeAddCustomer,
  onAddCustomerRequest,
  requestAddCustomer,
} from "../src/customers/intent";

beforeEach(() => {
  consumeAddCustomer(0);
});

describe("customer add intent", () => {
  it("consumes a request once and drops a stale one", () => {
    requestAddCustomer(1_000);
    expect(consumeAddCustomer(1_001)).toBe(true);
    expect(consumeAddCustomer(1_002)).toBe(false);

    requestAddCustomer(1_000);
    expect(consumeAddCustomer(16_001)).toBe(false);
  });

  it("notifies listeners and unsubscribes", () => {
    const onAdd = vi.fn();
    const off = onAddCustomerRequest(onAdd);

    requestAddCustomer(1_000);
    expect(onAdd).toHaveBeenCalledTimes(1);

    off();
    requestAddCustomer(2_000);
    expect(onAdd).toHaveBeenCalledTimes(1);
  });
});
