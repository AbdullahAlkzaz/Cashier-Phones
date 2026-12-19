import type { QuickAction } from "./quickActions";

export type RegisteredQuickAction = {
  key: string;
  label: string;
  icon: string;
  onPress: () => void;
};

export type QuickActionOverride =
  | { kind: "default" }
  | { kind: "hidden" }
  | { kind: "action"; action: RegisteredQuickAction };

export type ResolvedQuickAction =
  | { kind: "hidden" }
  | { kind: "none" }
  | { kind: "registered"; action: RegisteredQuickAction }
  | { kind: "route"; routeActions: QuickAction[]; allActions: QuickAction[] };

/**
 * Pure resolution for the center "+" FAB.
 * - registered "hidden" => hide FAB (no general sheet).
 * - registered action => use it.
 * - default => fallback to static route map (backward compatible).
 */
export function resolveQuickAction(input: {
  override: QuickActionOverride;
  routeActions: QuickAction[];
  allActions: QuickAction[];
}): ResolvedQuickAction {
  if (input.override.kind === "hidden") return { kind: "hidden" };
  if (input.override.kind === "action") return { kind: "registered", action: input.override.action };
  if (input.allActions.length === 0) return { kind: "none" };
  return { kind: "route", routeActions: input.routeActions, allActions: input.allActions };
}
