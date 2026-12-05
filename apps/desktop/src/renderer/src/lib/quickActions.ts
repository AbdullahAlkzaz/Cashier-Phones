export type QuickAction = "sale" | "repair" | "purchase" | "expense" | "closing";

const TTL_MS = 5000;
let pending: { action: QuickAction; at: number } | null = null;

/** The dashboard asks the next page to open a form. It is only honoured for a few seconds. */
export function requestQuickAction(action: QuickAction, now: number = Date.now()): void {
  pending = { action, at: now };
}

/** Pure read, safe to call while rendering. */
export function peekQuickAction(action: QuickAction, now: number = Date.now()): boolean {
  return pending !== null && pending.action === action && now - pending.at <= TTL_MS;
}

/** Called by the page once it has read the request. */
export function clearQuickAction(action: QuickAction): void {
  if (pending?.action === action) pending = null;
}
