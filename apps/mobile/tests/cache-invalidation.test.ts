import { describe, expect, it } from "vitest";
import { CACHE_INVALIDATION, prefixesForOperation } from "../src/lib/cacheInvalidation";

describe("cache invalidation map", () => {
  it("maps each money/stock write to affected cache prefixes", () => {
    expect(prefixesForOperation("sale.create")).toEqual(["products", "phones", "sales"]);
    expect(prefixesForOperation("sale.return")).toEqual(["sales", "products", "phones"]);
    expect(prefixesForOperation("purchase.create")).toEqual(["purchases", "products", "phones", "suppliers"]);
    expect(prefixesForOperation("purchase.update")).toEqual(["purchases", "products", "phones", "suppliers"]);
    expect(prefixesForOperation("purchase.return")).toEqual(["purchases", "products", "phones", "suppliers"]);
    expect(prefixesForOperation("product.save")).toEqual(["products"]);
    expect(prefixesForOperation("phone.save")).toEqual(["phones", "products"]);
    expect(prefixesForOperation("repair.deposit")).toEqual(["repairs"]);
    expect(prefixesForOperation("repair.deliver")).toEqual(["repairs"]);
    expect(prefixesForOperation("repair.part.add")).toEqual(["repairs", "products"]);
    expect(prefixesForOperation("repair.part.void")).toEqual(["repairs", "products"]);
  });

  it("covers every declared operation", () => {
    expect(Object.keys(CACHE_INVALIDATION).sort()).toEqual([
      "phone.save",
      "product.save",
      "purchase.create",
      "purchase.return",
      "purchase.update",
      "repair.deliver",
      "repair.deposit",
      "repair.part.add",
      "repair.part.void",
      "sale.create",
      "sale.return",
    ]);
  });
});
