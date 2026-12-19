import { describe, expect, it } from "vitest";
import { resolveQuickAction, type RegisteredQuickAction } from "./quickActionResolver";
import type { QuickAction } from "./quickActions";

const makeAction = (key: string): QuickAction => ({
  key,
  label: key,
  icon: "plus",
  route: "purchases",
  permission: "action.purchase.create",
  contextRoutes: ["purchases"],
  available: true,
});

const registered: RegisteredQuickAction = {
  key: "new-phone-order",
  label: "طلب هواتف جديد",
  icon: "smartphone",
  onPress: () => undefined,
};

describe("resolveQuickAction", () => {
  it("hides FAB when override is hidden (no fallback, no general sheet)", () => {
    const resolved = resolveQuickAction({
      override: { kind: "hidden" },
      routeActions: [makeAction("a")],
      allActions: [makeAction("a")],
    });
    expect(resolved).toEqual({ kind: "hidden" });
  });

  it("uses registered action when screen registers one", () => {
    const resolved = resolveQuickAction({
      override: { kind: "action", action: registered },
      routeActions: [makeAction("a")],
      allActions: [makeAction("a"), makeAction("b")],
    });
    expect(resolved).toEqual({ kind: "registered", action: registered });
  });

  it("falls back to static route map when override is default", () => {
    const routeActions = [makeAction("route-a")];
    const allActions = [makeAction("route-a"), makeAction("other")];
    const resolved = resolveQuickAction({
      override: { kind: "default" },
      routeActions,
      allActions,
    });
    expect(resolved).toEqual({ kind: "route", routeActions, allActions });
  });

  it("falls back to route resolution (no route action, but has global actions) so general sheet can open", () => {
    const resolved = resolveQuickAction({
      override: { kind: "default" },
      routeActions: [],
      allActions: [makeAction("x")],
    });
    expect(resolved).toEqual({ kind: "route", routeActions: [], allActions: [makeAction("x")] });
  });

  it("returns none when default and there are no visible actions at all", () => {
    const resolved = resolveQuickAction({
      override: { kind: "default" },
      routeActions: [],
      allActions: [],
    });
    expect(resolved).toEqual({ kind: "none" });
  });
});
