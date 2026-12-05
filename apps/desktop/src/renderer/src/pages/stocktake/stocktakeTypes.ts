export type Phase = "counting" | "review" | "completed" | "cancelled";
export type Scope = "all" | "products" | "phones";

export interface CountHeader {
  id: number;
  count_date: string;
  scope: Scope;
  status: "open" | "completed" | "cancelled";
  notes: string | null;
  created_at: string;
  completed_at: string | null;
  counting_closed_at: string | null;
  cancelled_at: string | null;
  cancel_reason: string | null;
  shortage_cost?: number;
  surplus_cost?: number;
  phase: Phase;
}

export interface CountSummary {
  products_total: number;
  products_counted: number;
  products_with_difference: number;
  phones_total: number;
  phones_found: number;
  phones_not_found: number;
  phones_anomalies: number;
  unknown_imeis: number;
}

export interface CountDetail extends CountHeader {
  summary: CountSummary;
}

export interface Paged<T> {
  items: T[];
  page: number;
  page_size: number;
  total: number;
}

export interface CountItem {
  id: number;
  product_id: number | null;
  phone_id: number | null;
  system_qty: number;
  counted_qty: number | null;
  difference: number | null;
  counted_at: string | null;
  resolution: string | null;
  applied_delta: number | null;
  product_name: string | null;
  product_barcode: string | null;
  product_sku: string | null;
  phone_brand: string | null;
  phone_model: string | null;
  phone_imei: string | null;
  phone_status: string | null;
  phone_condition: string | null;
}

export type ScanResult = "found" | "already_counted" | "not_in_count" | "unknown";

export interface ScanResponse {
  result: ScanResult;
  imei: string;
  phone: { id: number; brand: string; model: string; imei: string; status: string } | null;
}

export interface CountProductResponse {
  item_id: number;
  product_id: number;
  system_qty: number;
  counted_qty: number;
  difference: number;
}

/** Money fields can be missing: the server hides cost from users without view.cost. */
export interface ReviewProduct {
  item_id: number;
  product_id: number;
  name: string;
  barcode: string | null;
  system_qty: number;
  counted_qty: number;
  current_qty: number;
  delta: number;
  changed_since_open: boolean;
  unit_cost?: number;
  value?: number;
  resolution: string | null;
  applied_delta: number | null;
}

export interface ReviewPhone {
  item_id: number;
  phone_id: number;
  brand: string;
  model: string;
  imei: string;
  condition: string;
  status: string;
  cost_price?: number;
  resolution: string | null;
}

export interface ReviewResponse {
  count: CountHeader;
  products: ReviewProduct[];
  uncounted_products: number;
  phones: { found: number; not_found: ReviewPhone[]; anomalies: ReviewPhone[] };
  unknown_imeis: Array<{ id: number; imei: string; at: string }>;
  totals: {
    shortage_units: number;
    surplus_units: number;
    shortage_value?: number;
    surplus_value?: number;
    is_estimate: boolean;
  };
}

export interface ApproveResponse {
  id: number;
  status: "completed";
  products_adjusted: number;
  shortage_units: number;
  surplus_units: number;
  phones_missing_marked: number;
  skipped_changed: number;
  skipped_uncounted: number;
  skipped_phone_not_in_stock: number;
}
