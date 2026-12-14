import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  consumeAddSupplier,
  onAddSupplierRequest,
  requestAddSupplier,
} from "../src/suppliers/intent";

beforeEach(() => {
  consumeAddSupplier(0);
});

describe("supplier add intent", () => {
  it("consumes a request once and drops a stale one", () => {
    requestAddSupplier(1_000);
    expect(consumeAddSupplier(1_001)).toBe(true);
    expect(consumeAddSupplier(1_002)).toBe(false);

    requestAddSupplier(1_000);
    expect(consumeAddSupplier(16_001)).toBe(false);
  });

  it("notifies listeners and unsubscribes", () => {
    const onAdd = vi.fn();
    const off = onAddSupplierRequest(onAdd);

    requestAddSupplier(1_000);
    expect(onAdd).toHaveBeenCalledTimes(1);

    off();
    requestAddSupplier(2_000);
    expect(onAdd).toHaveBeenCalledTimes(1);
  });
});
