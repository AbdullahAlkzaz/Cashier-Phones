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

export type ReceivePurchaseOrderPayload = {
  id: number;
  number: number;
  kind: "products" | "phones";
  supplier_id: number;
  supplier_name: string;
  items: Array<{
    id: number;
    product_id: number | null;
    product_name: string | null;
    description: string | null;
    device_brand_name: string | null;
    device_model_name: string | null;
    qty_ordered: number;
    qty_received: number;
    qty_remaining: number;
  }>;
};

let pendingReceive: { payload: ReceivePurchaseOrderPayload; at: number } | null = null;

export function requestReceivePurchaseOrder(payload: ReceivePurchaseOrderPayload, now: number = Date.now()): void {
  pendingReceive = { payload, at: now };
}

export function peekReceivePurchaseOrder(now: number = Date.now()): ReceivePurchaseOrderPayload | null {
  if (!pendingReceive) return null;
  if (now - pendingReceive.at > TTL_MS) return null;
  return pendingReceive.payload;
}

export function clearReceivePurchaseOrder(): void {
  pendingReceive = null;
}
