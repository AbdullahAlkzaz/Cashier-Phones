import { describe, expect, it } from "vitest";
import { isPermission } from "@cashier/shared";
import { ICON_DATA, NOTCH_DATA, isIconName } from "../src/components/iconData";
import { MAX_VISIBLE_TABS, tabLayout } from "../src/navigation/nav";
import { MOBILE_SCREENS } from "../src/navigation/screens";
import { QUICK_ACTION_HANDLERS, handlerForQuickAction } from "../src/navigation/quickActionHandlers";
import {
  QUICK_ACTIONS,
  contextAction,
  contextActions,
  splitTabs,
  visibleQuickActions,
} from "../src/navigation/quickActions";
import { TAB_ICON, repairTabs } from "../src/repairs/logic";

const canOnly =
  (...allowed: string[]) =>
  (permission: string) =>
    allowed.includes(permission);

describe("quick actions", () => {
  it("uses real permissions, real icons and real screens", () => {
    const routes = new Set(MOBILE_SCREENS.map((screen) => screen.route));
    for (const action of QUICK_ACTIONS) {
      expect(isPermission(action.permission)).toBe(true);
      expect(isIconName(action.icon)).toBe(true);
      expect(routes.has(action.route)).toBe(true);
    }
  });

  it("shows only what the user may do", () => {
    const keys = (...allowed: string[]) =>
      visibleQuickActions(canOnly(...allowed)).map((a) => a.key);
    expect(keys()).toEqual([]);
    expect(keys("action.sale.create")).toEqual(["new-sale"]);
    expect(keys("action.sale.create", "action.repair.intake")).toEqual(["repair-intake", "new-sale"]);
    expect(keys("action.product.manage", "action.phone.manage")).toEqual(["add-product", "add-phone"]);
    expect(keys("action.purchase.create")).toEqual(["new-purchase"]);
    expect(keys("action.customer.manage")).toEqual(["add-customer"]);
  });

  it("opens one action directly and both inventory actions through the chooser", () => {
    const all = canOnly(...QUICK_ACTIONS.map((a) => a.permission));
    expect(contextActions("inventory", all).map((a) => a.key)).toEqual(["add-product", "add-phone"]);
    expect(contextActions("inventory", canOnly("action.phone.manage")).map((a) => a.key)).toEqual([
      "add-phone",
    ]);
    expect(contextActions("inventory", canOnly("action.product.manage")).map((a) => a.key)).toEqual([
      "add-product",
    ]);
    expect(contextActions("sales", all).map((a) => a.key)).toEqual(["new-sale"]);
  });

  it("marks customer quick action as available", () => {
    expect(QUICK_ACTIONS.find((a) => a.key === "add-customer")?.available).toBe(true);
  });

  it("every available quick action has a TabBar handler (intent wiring)", () => {
    for (const action of QUICK_ACTIONS.filter((a) => a.available)) {
      const handler = handlerForQuickAction(action);
      expect(handler, `${action.key} must have a TabBar handler`).toBeTypeOf("function");
      expect(QUICK_ACTION_HANDLERS[action.key]).toBe(handler);
    }
    // explicit known actions
    expect(handlerForQuickAction({ key: "new-purchase" })).toBeTypeOf("function");
    expect(handlerForQuickAction({ key: "add-supplier" })).toBeTypeOf("function");
    expect(handlerForQuickAction({ key: "add-customer" })).toBeTypeOf("function");
  });

  it("follows the screen the user is on", () => {
    const all = canOnly(...QUICK_ACTIONS.map((a) => a.permission));
    expect(contextAction("repairs", all)?.key).toBe("repair-intake");
    expect(contextAction("sales", all)?.key).toBe("new-sale");
    expect(contextAction("purchases", all)?.key).toBe("new-purchase");
    expect(contextAction("inventory", all)?.key).toBe("add-product");
    expect(contextAction("accounts", all)?.key).toBe("new-expense");
    expect(contextAction("customers", all)?.key).toBe("add-customer");
    expect(contextAction("dashboard", all)).toBeUndefined();
    expect(contextAction("repairs", canOnly("action.sale.create"))).toBeUndefined();
  });

  it("keeps the middle button between the tab groups", () => {
    expect(splitTabs([1, 2, 3, 4], true)).toEqual({ start: [1, 2], end: [3, 4] });
    expect(splitTabs([1, 2, 3], true)).toEqual({ start: [1, 2], end: [3] });
    expect(splitTabs([1, 2, 3], false)).toEqual({ start: [1, 2, 3], end: [] });
  });
});

describe("tab bar", () => {
  it("has at most 4 items, plus the middle button", () => {
    expect(MAX_VISIBLE_TABS).toBe(4);
    const layout = tabLayout(MOBILE_SCREENS);
    expect(layout.tabs.map((s) => s.id)).toEqual(["dashboard", "sales", "repairs"]);
    expect(layout.more.length).toBeGreaterThan(0);
  });

  it("no longer has a search tab", () => {
    expect(MOBILE_SCREENS.some((screen) => screen.route === "search")).toBe(false);
  });
});

describe("icons", () => {
  it("covers every screen, repair tab and the menu icon", () => {
    for (const screen of MOBILE_SCREENS) expect(isIconName(screen.icon)).toBe(true);
    for (const tab of repairTabs(() => true)) expect(isIconName(TAB_ICON[tab.key] ?? "")).toBe(true);
    expect(isIconName("menu")).toBe(true);
  });

  it("bundles PNG data", () => {
    for (const data of [...Object.values(ICON_DATA), NOTCH_DATA])
      expect(data.startsWith("data:image/png;base64,")).toBe(true);
  });
});
