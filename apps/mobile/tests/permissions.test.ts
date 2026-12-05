import { describe, expect, it } from "vitest";
import { visibleHomeTabs } from "../src/lib/permissions";

describe("visibleHomeTabs", () => {
  it("shows nothing for a user with no page permissions", () => {
    expect(visibleHomeTabs([])).toEqual([]);
  });

  it("shows dashboard and search together for page.home", () => {
    expect(visibleHomeTabs(["page.home"])).toEqual(["dashboard", "search"]);
  });

  it("shows repairs only when page.repairs is granted", () => {
    expect(visibleHomeTabs(["page.repairs"])).toEqual(["repairs"]);
  });

  it("does not treat an unknown permission as access", () => {
    expect(visibleHomeTabs(["page.home", "page.unknown"])).toEqual([
      "dashboard",
      "search",
    ]);
  });

  it("gives an owner every tab without relying on permission rows", () => {
    expect(visibleHomeTabs([], true)).toEqual(["dashboard", "search", "repairs"]);
  });
});
