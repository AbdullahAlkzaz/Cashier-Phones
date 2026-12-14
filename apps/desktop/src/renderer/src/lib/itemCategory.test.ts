import { describe, expect, it } from "vitest";
import { itemCategoryLabel } from "./itemCategory";

describe("itemCategoryLabel", () => {
  it("shows the product category name", () => {
    expect(itemCategoryLabel({ phone_id: null, category_name: "شواحن" })).toBe("شواحن");
  });
  it("shows a dash when the product has no category", () => {
    expect(itemCategoryLabel({ phone_id: null, category_name: null })).toBe("—");
    expect(itemCategoryLabel({ category_name: "  " })).toBe("—");
    expect(itemCategoryLabel({})).toBe("—");
  });
  it("labels phone lines as phones regardless of category_name", () => {
    expect(itemCategoryLabel({ phone_id: 5 })).toBe("هواتف");
    expect(itemCategoryLabel({ phone_id: 5, category_name: "شواحن" })).toBe("هواتف");
  });
});
