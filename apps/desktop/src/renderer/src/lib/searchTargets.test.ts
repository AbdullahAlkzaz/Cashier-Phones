import { describe, expect, it } from "vitest";
import { resolveSearchTarget } from "./searchTargets";

describe("resolveSearchTarget", () => {
  it.each([
    ["sale", "sales"],
    ["purchase", "purchases"],
    ["repair", "repairs"],
    ["customer", "customers"],
    ["supplier", "suppliers"],
    ["product", "inventory"],
    ["phone", "inventory"],
  ])("%s opens the item on the %s page", (type, page) => {
    expect(resolveSearchTarget({ type, id: 7, route: "ignored" })).toEqual({
      page,
      focus: { type, id: 7 },
    });
  });

  it("falls back to the route for an unknown type", () => {
    expect(resolveSearchTarget({ type: "x", id: 1, route: "dashboard" })).toEqual({
      page: "dashboard",
      focus: null,
    });
  });
});
