import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  consumeAddPhone,
  consumeAddProduct,
  onAddPhoneRequest,
  onAddProductRequest,
  requestAddPhone,
  requestAddProduct,
} from "../src/inventory/intent";

beforeEach(() => {
  consumeAddPhone(0);
  consumeAddProduct(0);
});

describe("inventory add requests", () => {
  it("keeps product and phone requests separate", () => {
    requestAddProduct(1_000);
    expect(consumeAddPhone(1_001)).toBe(false);
    expect(consumeAddProduct(1_001)).toBe(true);

    requestAddPhone(2_000);
    expect(consumeAddProduct(2_001)).toBe(false);
    expect(consumeAddPhone(2_001)).toBe(true);
  });

  it("consumes a phone request once and drops a stale one", () => {
    requestAddPhone(1_000);
    expect(consumeAddPhone(1_001)).toBe(true);
    expect(consumeAddPhone(1_002)).toBe(false);

    requestAddPhone(1_000);
    expect(consumeAddPhone(16_001)).toBe(false);
  });

  it("notifies each listener only about its own request", () => {
    const onProduct = vi.fn();
    const onPhone = vi.fn();
    const offProduct = onAddProductRequest(onProduct);
    const offPhone = onAddPhoneRequest(onPhone);

    requestAddPhone(1_000);
    expect(onPhone).toHaveBeenCalledTimes(1);
    expect(onProduct).not.toHaveBeenCalled();

    offPhone();
    requestAddPhone(2_000);
    expect(onPhone).toHaveBeenCalledTimes(1);

    requestAddProduct(3_000);
    expect(onProduct).toHaveBeenCalledTimes(1);
    offProduct();
  });
});
