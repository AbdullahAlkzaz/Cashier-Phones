import { describe, expect, it } from "vitest";
import { DEFAULT_TEMPLATES, PERMISSION_CATALOG } from "@cashier/shared";
import { mapApiError, FORBIDDEN_SCREEN_MESSAGE } from "../src/lib/errors";
import { ApiError } from "../src/lib/api";
import {
  canAccessScreen,
  firstAccessibleRoute,
  tabLayout,
  visibleScreens,
  MAX_VISIBLE_TABS,
  MORE_ROUTE,
} from "../src/navigation/nav";
import {
  assertValidScreenRegistry,
  MOBILE_SCREENS,
  validateScreenRegistry,
  type MobileScreenDef,
} from "../src/navigation/screens";

function ids(screens: readonly MobileScreenDef[]): string[] {
  return screens.map((s) => s.id);
}

describe("mobile screen registry", () => {
  it("contains only permission names from the shared catalog", () => {
    expect(validateScreenRegistry(MOBILE_SCREENS)).toEqual([]);
    expect(() => assertValidScreenRegistry(MOBILE_SCREENS)).not.toThrow();
  });

  it("fails when a registry entry uses an unknown permission name", () => {
    const bad: MobileScreenDef[] = [
      {
        id: "bad",
        title: "سيئ",
        tabLabel: "سيئ",
        icon: "x",
        route: "bad",
        permissions: ["page.not_real" as never],
      },
    ];
    const errors = validateScreenRegistry(bad);
    expect(errors.length).toBeGreaterThan(0);
    expect(errors[0]).toContain("unknown permission");
    expect(() => assertValidScreenRegistry(bad)).toThrow(/unknown permission/);
  });
});

describe("visible screens by role template", () => {
  it("shows exactly the cashier-template screens", () => {
    const perms = DEFAULT_TEMPLATES.cashier;
    expect(ids(visibleScreens(MOBILE_SCREENS, perms, false))).toEqual([
      "dashboard",
      "search",
      "sales",
      "repairs",
      "inventory",
      "accounts",
      "account",
    ]);
  });

  it("shows exactly the technician-template screens", () => {
    const perms = DEFAULT_TEMPLATES.technician;
    expect(ids(visibleScreens(MOBILE_SCREENS, perms, false))).toEqual([
      "dashboard",
      "search",
      "repairs",
      "account",
    ]);
  });

  it("shows every screen for an owner session", () => {
    expect(ids(visibleScreens(MOBILE_SCREENS, [], true))).toEqual(
      ids(MOBILE_SCREENS),
    );
  });
});

describe("runtime permission changes", () => {
  it("makes a screen appear when its permission is added", () => {
    const before = visibleScreens(MOBILE_SCREENS, ["page.home"], false);
    expect(ids(before)).not.toContain("sales");
    const after = visibleScreens(
      MOBILE_SCREENS,
      ["page.home", "action.sale.create"],
      false,
    );
    expect(ids(after)).toContain("sales");
  });

  it("removes a screen when access is lost", () => {
    const before = visibleScreens(MOBILE_SCREENS, ["page.home", "page.repairs"], false);
    expect(ids(before)).toContain("repairs");
    const after = visibleScreens(MOBILE_SCREENS, ["page.home"], false);
    expect(ids(after)).not.toContain("repairs");
  });
});

describe("tab layout", () => {
  it("keeps 5 or fewer screens as tabs with no more bucket", () => {
    const layout = tabLayout(MOBILE_SCREENS.slice(0, 4));
    expect(layout.tabs).toHaveLength(4);
    expect(layout.more).toHaveLength(0);
  });

  it("splits into 4 tabs plus more when more than 5 are visible", () => {
    const layout = tabLayout(MOBILE_SCREENS.slice(0, 6));
    expect(layout.tabs).toHaveLength(4);
    expect(layout.more).toHaveLength(2);
    expect(layout.tabs.length + layout.more.length).toBe(6);
  });

  it("never shows more than 5 visible tab slots", () => {
    const layout = tabLayout(MOBILE_SCREENS);
    const visibleSlots = layout.tabs.length + (layout.more.length > 0 ? 1 : 0);
    expect(visibleSlots).toBeLessThanOrEqual(MAX_VISIBLE_TABS);
  });
});

describe("direct navigation guard", () => {
  it("denies a screen the user cannot open", () => {
    const sales = MOBILE_SCREENS.find((s) => s.route === "sales");
    expect(sales).toBeDefined();
    expect(canAccessScreen(sales!, ["page.home"], false)).toBe(false);
    expect(canAccessScreen(sales!, ["action.sale.create"], false)).toBe(true);
  });

  it("always allows the public account screen", () => {
    const account = MOBILE_SCREENS.find((s) => s.route === "account");
    expect(account).toBeDefined();
    expect(canAccessScreen(account!, [], false)).toBe(true);
  });

  it("falls back to first accessible route", () => {
    expect(firstAccessibleRoute(MOBILE_SCREENS, ["page.repairs"], false)).toBe(
      "repairs",
    );
    expect(firstAccessibleRoute(MOBILE_SCREENS, [], false)).toBe("account");
  });

  it("exposes a stable more route id", () => {
    expect(MORE_ROUTE).toBe("__more__");
  });
});

describe("403 handling", () => {
  it("shows the same permission message for a 403 response", () => {
    const view = mapApiError(
      new ApiError(403, "FORBIDDEN", "غير مسموح", { permission: "page.sales" }),
    );
    expect(view.message).toBe(FORBIDDEN_SCREEN_MESSAGE);
    expect(view.message).toBe("ليس لديك صلاحية لهذه الشاشة");
  });

  it("keeps the same message for unknown 403 codes", () => {
    const view = mapApiError(new ApiError(403, "SOMETHING_ELSE", "لا"));
    expect(view.message).toBe(FORBIDDEN_SCREEN_MESSAGE);
  });

  it("does not override LOCAL_ONLY with the generic forbidden message", () => {
    const view = mapApiError(
      new ApiError(403, "LOCAL_ONLY", "هذه العملية متاحة من جهاز الكاشير فقط"),
    );
    expect(view.message).not.toBe(FORBIDDEN_SCREEN_MESSAGE);
  });
});

describe("catalog sanity", () => {
  it("registry permissions are a subset of the shared catalog", () => {
    const catalog = new Set<string>(PERMISSION_CATALOG);
    for (const screen of MOBILE_SCREENS) {
      for (const perm of screen.permissions) {
        expect(catalog.has(perm)).toBe(true);
      }
    }
  });
});
