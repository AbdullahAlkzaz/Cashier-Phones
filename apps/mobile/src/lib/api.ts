import { repairQuery, type RepairDetail, type RepairPage, type RepairStats } from "../repairs/logic";
import { IDEMPOTENCY_HEADER } from "../customers/logic";
import type { FetchLike, FetchResponseLike } from "./connection";

export interface Secrets {
  accessKey: string;
  deviceToken: string;
  sessionToken?: string;
  deviceName: string;
}

export interface ApiDeps {
  baseUrl: () => string | undefined | Promise<string | undefined>;
  getSecrets: () => Promise<Secrets>;
  fetcher?: FetchLike;
  /** Re-runs LAN/remote selection once after a GET network failure. */
  refreshBaseUrl?: () => Promise<string | undefined>;
}

export interface ApiRequestOptions {
  method?: "GET" | "POST" | "PUT" | "PATCH" | "DELETE";
  body?: unknown;
  overrides?: Partial<Secrets>;
  headers?: Record<string, string>;
}

export interface Me {
  user: { id: number; name: string; role: string } | null;
  device: { id: number; name: string; kind: string } | null;
  permissions: string[];
  is_owner: boolean;
  auto_lock_minutes: number;
}

export interface LoginResponse {
  session_token: string;
  owner_token?: string;
  expires_in?: number;
}

export interface PairServerInfo {
  server_id: string;
  name: string;
  lan_url: string;
  remote_url: string;
}

export interface PairInput {
  code: string;
  name: string;
  /** Legacy only: omitted when the user did not type a LAN key. */
  lan_key?: string;
}

export interface PairResult {
  token: string;
  server: PairServerInfo;
}

/** The 6-digit code is enough; only include `lan_key` when a key was actually typed. */
export function pairBody(input: {
  code: string;
  name: string;
  lanKey?: string;
}): PairInput {
  const lanKey = input.lanKey?.trim();
  return {
    code: input.code,
    name: input.name,
    ...(lanKey ? { lan_key: lanKey } : {}),
  };
}

export type SearchType =
  | "product"
  | "phone"
  | "customer"
  | "supplier"
  | "sale"
  | "purchase"
  | "repair";

export interface SearchResult {
  type: SearchType;
  id: number;
  title: string;
  subtitle?: string;
  number?: number;
  route: string;
  exact: boolean;
  score: number;
  meta?: { amount?: number; date?: string };
}

export interface SearchResponse {
  query: string;
  normalized: string;
  groups: Record<SearchType, SearchResult[]>;
  items: SearchResult[];
  total: number;
}

export interface ProductListItem {
  id: number;
  name: string;
  sku?: string | null;
  barcode?: string | null;
  type: "accessory" | "spare_part";
  category_name?: string | null;
  sale_price: number;
  min_qty: number;
  image_path?: string | null;
  thumb_path?: string | null;
  is_active: number | boolean;
  current_qty: number;
  stock_status: "in" | "low" | "out";
  /** Hidden by the server for users without view.cost. */
  cost_price?: number | null;
  margin_percent?: number | null;
}

export interface InventorySummary {
  active_products: number;
  low_stock_products: number;
  out_of_stock_products: number;
  /** Hidden by the server for users without view.cost. */
  stock_value?: number;
  phones_total: number;
  phones_available: number;
  phones_available_cost?: number;
  phones_sold_this_month: number;
  month: string;
}

export interface ShortageRow {
  product_id: number;
  name: string;
  sku: string | null;
  barcode: string | null;
  category_name: string | null;
  current_qty: number;
  min_qty: number;
  status: "out" | "low" | "manual";
  suggested_qty: number;
  last_supplier_id: number | null;
  last_supplier_name: string | null;
  last_unit_cost?: number | null;
  shortage_item_id?: number | null;
  saved_qty_needed?: number | null;
  saved_supplier_id?: number | null;
  saved_supplier_name?: string | null;
  saved_note?: string | null;
  saved_status?: "open" | "ordered" | null;
  is_auto_shortage?: number;
  ordered_at?: string | null;
}

export interface ShortageItemRow {
  id: number;
  product_id: number;
  product_name: string;
  current_qty: number;
  min_qty: number;
  qty_needed: number;
  supplier_id: number | null;
  supplier_name: string | null;
  note: string | null;
  status: "open" | "ordered";
  created_by: number | null;
  created_at: string;
  ordered_at: string | null;
}

export interface ShortageItemUpsertBody {
  product_id: number;
  qty_needed: number;
  supplier_id?: number | null;
  note?: string;
}

export interface ShortagePage {
  items: ShortageRow[];
  page: number;
  page_size: number;
  total: number;
  out_count: number;
  low_count: number;
}


export interface ProductListResponse {
  items: ProductListItem[];
  page: number;
  page_size: number;
  total: number;
}

export interface CategoryListItem {
  id: number;
  name: string;
  is_active: number | boolean;
  product_count: number;
}

export interface ProductWriteBody {
  name?: string;
  type?: "accessory" | "spare_part";
  category_id?: number | null;
  sku?: string;
  barcode?: string | null;
  cost_price?: number;
  sale_price?: number;
  opening_qty?: number;
  min_qty?: number;
}

/** Product row returned by create/update/activate/deactivate. */
export interface SavedProduct {
  id: number;
  name: string;
  sku?: string | null;
  barcode?: string | null;
  type: string;
  category_id?: number | null;
  category_name?: string | null;
  cost_price?: number | null;
  sale_price: number;
  min_qty?: number | null;
  image_path?: string | null;
  thumb_path?: string | null;
  is_active: number | boolean;
  current_qty?: number | null;
}

/** A local file from expo-image-picker, sent as multipart/form-data. */
export interface UploadFile {
  uri: string;
  name: string;
  type: string;
}

export interface ProductProfileProduct {
  id: number;
  name: string;
  type: "accessory" | "spare_part" | string;
  sku?: string | null;
  barcode?: string | null;
  category_id?: number | null;
  category_name?: string | null;
  cost_price: number;
  sale_price: number;
  min_qty?: number | null;
  image_path?: string | null;
  thumb_path?: string | null;
  is_active: number | boolean;
  created_at?: string | null;
  current_qty?: number | null;
}

export interface ProductMovement {
  id: number;
  qty_change: number;
  reason: string;
  ref_type?: string | null;
  ref_id?: number | null;
  unit_cost?: number | null;
  at: string;
  balance_after: number;
  invoice_number?: number | null;
  original_invoice_number?: number | null;
}

export interface ProductPurchaseRow {
  id: number;
  number: number;
  invoice_date: string;
  status: string;
  qty: number;
  unit_cost: number;
  supplier_name?: string | null;
}

export interface ProductSaleRow {
  id: number;
  number: number;
  invoice_date: string;
  status: string;
  qty: number;
  unit_price: number;
  unit_cost?: number | null;
}

export interface ProductPriceChange {
  id: number;
  at: string;
  action: string;
  before: Record<string, unknown> | null;
  after: Record<string, unknown> | null;
}

export interface ProductProfileResponse {
  product: ProductProfileProduct;
  balance: number;
  movements: ProductMovement[];
  movements_total: number;
  movements_page: number;
  movements_page_size: number;
  purchases: ProductPurchaseRow[];
  sales: ProductSaleRow[];
  price_changes: ProductPriceChange[];
}

export interface PhoneListItem {
  id: number;
  brand: string;
  model: string;
  storage?: string | null;
  color?: string | null;
  imei: string;
  imei2?: string | null;
  condition: "new" | "used";
  sale_price: number;
  status: "in_stock" | "sold" | "returned_to_supplier" | "damaged" | "reserved";
  thumb_path?: string | null;
  cost_price?: number | null;
  days_in_stock?: number | null;
}

export interface PhoneListResponse {
  items: PhoneListItem[];
  page: number;
  page_size: number;
  total: number;
}

/** One device in a new-phone batch; empty optional fields are omitted, never sent as "". */
export interface NewPhoneItemBody {
  storage?: string;
  color?: string;
  serial?: string;
  imei: string;
  imei2?: string;
  cost_price: number;
  sale_price: number;
}

export interface NewPhonesBody {
  /** Explicit brand from catalog pick; omitted for manual/legacy input. */
  brand?: string;
  model_name: string;
  items: NewPhoneItemBody[];
}

export interface UsedPhoneBody {
  /** Explicit brand from catalog pick; omitted for manual/legacy input. */
  brand?: string;
  model_name: string;
  imei: string;
  imei2?: string;
  serial?: string;
  cost_price: number;
  sale_price: number;
  min_sale_price: number;
  condition_notes: string;
}

export interface SavedPhoneRef {
  id: number;
}

export interface PaymentMethod {
  code: string;
  name: string;
  type: "cash" | "wallet" | "instapay";
  identifier: string | null;
  brand: string | null;
  holder_name: string | null;
  balance?: number;
}

export interface CustomerListItem {
  id: number;
  name: string;
  phone: string | null;
  notes?: string | null;
  credit_limit: number | null;
  is_active?: number | boolean;
  created_at?: string | null;
  remaining?: number;
  oldest_doc_date?: string | null;
  document_count?: number;
}

export interface CustomerListResponse {
  items: CustomerListItem[];
  page: number;
  page_size: number;
  total: number;
}

export interface CustomerSummary {
  customer: { id: number; name: string; phone?: string | null };
  stats: {
    invoice_count: number;
    opening_count: number;
    sales_total: number;
    openings_total: number;
    collected: number;
    returned: number;
    remaining: number;
    credit_limit: number | null;
  };
}

export interface CustomerStatementLine {
  key: string;
  date: string;
  type: "sale" | "opening" | "payment" | "return" | string;
  number: number | null;
  doc_type?: "sales_invoice" | "customer_opening" | string | null;
  doc_id?: number | null;
  amount: number;
  balance_after: number;
  at?: string;
  created_at?: string | null;
  refund_amount?: number;
  debt_reduction?: number;
  origin?: string | null;
  method: string | null;
  method_code?: string | null;
  status: "paid" | "unpaid" | string;
  recorder: string | null;
  note: string | null;
}

export interface CustomerStatementDocument {
  id: number;
  doc_type: "sales_invoice" | "customer_opening" | string;
  number: number;
  date: string;
  total: number;
  paid: number;
  returned: number;
  remaining: number;
}

export interface CustomerStatement {
  customer: { id: number; name: string; phone: string | null };
  documents: CustomerStatementDocument[];
  total_remaining: number;
  lines: CustomerStatementLine[];
  cards: {
    sales: number;
    openings: number;
    returns: number;
    collected: number;
    remaining: number;
  };
}

export interface CustomerPaymentAllocation {
  doc_id: number;
  doc_type?: "sales_invoice" | "customer_opening" | string;
  number?: number;
  date?: string;
  amount: number;
}

export interface CustomerPaymentResult {
  dry_run: boolean;
  allocations: CustomerPaymentAllocation[];
  transaction_id?: number;
  warning?: { code: "SAFE_LOW" | "DRAWER_LOW" | "WALLET_LOW" | string; message_ar: string };
}

export interface SaleListItem {
  id: number;
  number: number;
  kind: string;
  customer_id: number | null;
  customer_name: string | null;
  customer_phone: string | null;
  invoice_date: string;
  subtotal: number;
  tax: number;
  total: number;
  status: string;
  created_at: string;
  returned_qty: number;
  returned_total: number;
  return_status: "none" | "partial" | "full";
}

export interface SalePage {
  items: SaleListItem[];
  page: number;
  page_size: number;
  total: number;
}

export interface SaleDetailItem {
  id: number;
  qty: number;
  unit_price: number;
  line_total: number;
  product_name: string | null;
  phone_brand: string | null;
  phone_model: string | null;
  imei: string | null;
}

export interface SaleDetail extends SaleListItem {
  seller_name?: string | null;
  sale_kind?: "products" | "phones" | "mixed" | null;
  profit?: number;
  returns?: Array<{ id: number; number: number; return_date: string; total_refund: number }>;
  paid?: number;
  remaining?: number;
  payment_status?: "paid" | "partial" | "unpaid";
  items: SaleDetailItem[];
  payments: Array<{ account: string; name: string; type: string; amount: number }>;
}

export interface SaleCreateResponse {
  id: number;
  number: number;
  total: number;
  paid: number;
  remaining: number;
  payment_status?: string;
  customer_name?: string | null;
}

export interface SaleReturnableItem {
  id: number;
  product_id: number | null;
  phone_id: number | null;
  qty: number;
  unit_price: number;
  line_total: number;
  product_name: string | null;
  phone_brand: string | null;
  phone_model: string | null;
  imei: string | null;
  phone_status: string | null;
  returned_qty: number;
  returnable_qty: number;
}

export interface SaleReturnableResponse {
  invoice: { id: number; number: number; status?: string };
  items: SaleReturnableItem[];
}

export interface SaleReturnCreateBody {
  request_id: string;
  sales_invoice_id: number;
  return_date: string;
  reason?: string;
  items: Array<{ sales_item_id: number; qty: number; restock: boolean }>;
  payments?: Array<{ account: string; amount: number }>;
}

export interface SaleReturnCreateResponse {
  id: number;
  number: number;
  total_refund: number;
  debt_reduction?: number;
  cash_refund?: number;
}

export interface PurchaseListItem {
  id: number;
  number: number;
  kind: "products" | "phones" | string;
  invoice_date: string;
  subtotal: number;
  tax: number;
  total: number;
  status: "posted" | "void" | string;
  supplier_id: number | null;
  supplier_name: string | null;
  seller_name: string | null;
  created_at: string;
  is_individual: number | boolean;
  paid: number;
  returned: number;
  remaining: number;
  payment_status: "paid" | "partial" | "unpaid" | string;
}

export interface PurchasePage {
  items: PurchaseListItem[];
  page: number;
  page_size: number;
  total: number;
  has_unposted?: boolean;
}

export interface PurchaseSummary {
  month_purchases: number;
  month_invoice_count: number;
  month_returns: number;
  payable: number;
  overdue_count: number;
  overdue_amount: number;
}

export interface PurchaseDetailItem {
  id: number;
  product_id: number | null;
  phone_id: number | null;
  description: string | null;
  qty: number;
  unit_cost: number;
  discount: number;
  line_total: number;
  product_name: string | null;
  category_name: string | null;
  phone_brand: string | null;
  phone_model: string | null;
  imei: string | null;
}

export interface PurchaseDetail {
  id: number;
  number: number;
  request_id?: string | null;
  kind: "products" | "phones" | string;
  supplier_id: number | null;
  supplier_name: string | null;
  invoice_date: string;
  subtotal: number;
  discount?: number;
  tax_rate_bp?: number;
  tax: number;
  total: number;
  notes: string | null;
  status: "posted" | "void" | string;
  created_at?: string;
  is_individual: number | boolean;
  items: PurchaseDetailItem[];
}

export interface IndividualPurchaseListItem {
  id: number;
  number: number;
  kind: "products" | "phones" | string;
  invoice_date: string;
  total: number;
  status: "posted" | "void" | string;
  seller_name: string | null;
  seller_phone: string | null;
  national_id_masked: string | null;
  paid: number;
  returned: number;
  remaining: number;
  payment_status: "paid" | "partial" | "unpaid" | string;
  devices: string | null;
}

export interface IndividualPurchasePage {
  items: IndividualPurchaseListItem[];
  page: number;
  page_size: number;
  total: number;
}

export interface IndividualPurchaseDetail {
  id: number;
  number: number;
  kind: "products" | "phones" | string;
  supplier_id: number | null;
  supplier_name: string | null;
  invoice_date: string;
  subtotal: number;
  discount?: number;
  tax_rate_bp?: number;
  tax: number;
  total: number;
  notes: string | null;
  status: "posted" | "void" | string;
  created_at?: string;
  is_individual: number | boolean;
  seller: { name: string | null; phone: string | null; national_id: string | null };
  items: PurchaseDetailItem[];
}

export interface PurchaseReturnListItem {
  id: number;
  number: number;
  return_date: string;
  total_refund: number;
  debt_reduction: number;
  cash_refund: number;
  reason: string | null;
  purchase_invoice_id: number;
  invoice_number: number | null;
  supplier_name: string | null;
  created_at: string;
}

export interface PurchaseReturnPage {
  items: PurchaseReturnListItem[];
  page: number;
  page_size: number;
  total: number;
}

export interface PurchaseReturnDetailItem {
  id: number;
  purchase_item_id: number;
  product_id: number | null;
  phone_id: number | null;
  qty: number;
  unit_cost: number;
  line_total: number;
  product_name: string | null;
  phone_brand: string | null;
  phone_model: string | null;
  imei: string | null;
}

export interface PurchaseReturnDetail {
  id: number;
  number: number;
  return_date: string;
  total_refund: number;
  debt_reduction: number;
  reason: string | null;
  invoice_number: number | null;
  supplier_name: string | null;
  items: PurchaseReturnDetailItem[];
}

export interface PurchaseCreateResponse {
  id: number;
  number: number;
  kind: "products" | "phones" | string;
  supplier_id: number | null;
  supplier_name?: string | null;
  invoice_date: string;
  subtotal: number;
  tax_rate_bp?: number;
  tax: number;
  total: number;
  notes: string | null;
  status: "posted" | "void" | string;
  is_individual: number | boolean;
  items: PurchaseDetailItem[];
  warning?: { code: string; message_ar: string } | null;
}

export interface IndividualSellerLookup {
  name: string | null;
  phone: string | null;
  national_id: string | null;
}

export interface PurchaseAttachment {
  id: number;
  invoice_id: number;
  original_name: string;
  mime: string;
  size: number;
  created_at: string;
}

export interface PurchaseReturnableItem {
  id: number;
  product_id: number | null;
  phone_id: number | null;
  qty: number;
  unit_cost: number;
  line_total: number;
  product_name: string | null;
  phone_brand: string | null;
  phone_model: string | null;
  imei: string | null;
  phone_status: string | null;
  returned_qty: number;
  lot_remaining: number | null;
  returnable_qty: number;
}

export interface PurchaseReturnable {
  invoice: {
    id: number;
    number: number;
    status: string;
    tax_rate_bp: number;
    supplier_id: number | null;
    total: number;
  };
  items: PurchaseReturnableItem[];
}

export interface PurchaseReturnCreateBody {
  purchase_invoice_id: number;
  return_date: string;
  reason?: string;
  items: Array<{ purchase_item_id: number; qty: number }>;
  request_id: string;
}

export interface PurchaseReturnCreateResponse {
  id: number;
  number: number;
  return_date: string;
  total_refund: number;
  debt_reduction: number;
  reason: string | null;
  invoice_number: number | null;
  supplier_name: string | null;
  items: PurchaseReturnDetailItem[];
}

export type PurchaseOrderStatus = "open" | "converted" | "cancelled";
export type PurchaseOrderKind = "products" | "phones";

export interface PurchaseOrderItem {
  id: number;
  product_id: number | null;
  product_name: string | null;
  product_sku: string | null;
  device_model_id: number | null;
  device_model_name: string | null;
  device_brand_name: string | null;
  description: string | null;
  qty_ordered: number;
  qty_received: number;
  qty_remaining: number;
  note: string | null;
}

export interface PurchaseOrderRow {
  id: number;
  number: number;
  supplier_id: number;
  supplier_name: string;
  kind: PurchaseOrderKind;
  status: PurchaseOrderStatus;
  note: string | null;
  created_at: string;
  updated_at: string;
  item_count: number;
  total_ordered: number;
  total_received: number;
  total_remaining: number;
  items?: PurchaseOrderItem[];
}

export interface PurchaseOrderPage {
  items: PurchaseOrderRow[];
  page: number;
  page_size: number;
  total: number;
}

export class ApiError extends Error {
  constructor(
    public status: number,
    public code: string,
    public messageAr: string,
    public details?: Record<string, unknown>,
    public fields?: Array<{ path: string; message_ar: string }>,
  ) {
    super(messageAr);
    this.name = "ApiError";
  }
}

/** x-session-token is omitted until login; device name is URL-encoded for the server. */
export function buildHeaders(
  secrets: Secrets,
  overrides: Partial<Secrets> = {},
  hasBody = false,
): Record<string, string> {
  const merged: Secrets = { ...secrets, ...overrides };
  const headers: Record<string, string> = {
    "x-device-token": merged.deviceToken,
    "x-device-name": encodeURIComponent(merged.deviceName || "جوال"),
  };
  // Server only falls back to the LAN key when no own credential (paired device
  // token / valid session / owner token) is present. Keep sending it for the
  // pre-pair case (no device token) to preserve pairing behavior.
  if (!merged.deviceToken) headers["x-access-key"] = merged.accessKey;
  if (hasBody) headers["content-type"] = "application/json";
  if (merged.sessionToken) headers["x-session-token"] = merged.sessionToken;
  return headers;
}

function errorFromResponse(status: number, payload: unknown): ApiError {
  const body =
    payload && typeof payload === "object"
      ? (payload as Record<string, unknown>)
      : {};
  const details =
    body.details && typeof body.details === "object" && !Array.isArray(body.details)
      ? (body.details as Record<string, unknown>)
      : undefined;
  const fields = Array.isArray(body.fields)
    ? body.fields
        .filter(
          (field): field is { path: string; message_ar: string } =>
            !!field &&
            typeof field === "object" &&
            typeof (field as Record<string, unknown>).path === "string" &&
            typeof (field as Record<string, unknown>).message_ar === "string",
        )
        .map((field) => ({ path: field.path, message_ar: field.message_ar }))
    : undefined;
  return new ApiError(
    status,
    typeof body.code === "string" ? body.code : "UNKNOWN",
    typeof body.message_ar === "string"
      ? body.message_ar
      : "حدث خطأ غير متوقع",
    details,
    fields,
  );
}

export const REQUEST_TIMEOUT_MS = 15_000;

interface FetchResult {
  response: FetchResponseLike;
  payload: unknown;
}

async function fetchOnce(
  fetcher: FetchLike,
  url: string,
  init: RequestInit,
  timeoutMs: number = REQUEST_TIMEOUT_MS,
): Promise<FetchResult> {
  const controller = new AbortController();
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, timeoutMs);

  try {
    const response = await fetcher(url, { ...init, signal: controller.signal });
    let payload: unknown;
    try {
      payload = await response.json();
    } catch {
      payload = undefined;
    }
    if (timedOut)
      throw new ApiError(0, "TIMEOUT", "انتهت مهلة الاتصال بالخادم");
    return { response, payload };
  } catch (error) {
    if (timedOut)
      throw new ApiError(0, "TIMEOUT", "انتهت مهلة الاتصال بالخادم");
    throw error;
  } finally {
    clearTimeout(timer);
  }
}

async function fetchBinaryOnce(
  fetcher: FetchLike,
  url: string,
  init: RequestInit,
  timeoutMs: number = REQUEST_TIMEOUT_MS,
): Promise<{ response: FetchResponseLike; bytes: ArrayBuffer; text: string | null; contentDisposition: string | null }> {
  const controller = new AbortController();
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, timeoutMs);

  try {
    const response = await fetcher(url, { ...init, signal: controller.signal });
    const full = response as unknown as {
      arrayBuffer?: () => Promise<ArrayBuffer>;
      text?: () => Promise<string>;
      headers?: { get?: (name: string) => string | null };
    };
    const bytes = full.arrayBuffer ? await full.arrayBuffer() : new ArrayBuffer(0);
    let text: string | null = null;
    try {
      text = new TextDecoder().decode(bytes);
    } catch {
      text = null;
    }
    if (timedOut) throw new ApiError(0, "TIMEOUT", "انتهت مهلة الاتصال بالخادم");
    const contentDisposition = full.headers?.get?.("content-disposition") ?? null;
    return { response, bytes, text, contentDisposition };
  } catch (error) {
    if (timedOut) throw new ApiError(0, "TIMEOUT", "انتهت مهلة الاتصال بالخادم");
    throw error;
  } finally {
    clearTimeout(timer);
  }
}

/** Binary POST (e.g. xlsx export). Same credentials/headers as apiRequest; never retried automatically. */
export async function apiDownloadPost(
  deps: ApiDeps,
  path: string,
  body: unknown,
): Promise<{ bytes: ArrayBuffer; filename: string | null }> {
  const baseUrl = await deps.baseUrl();
  if (!baseUrl) throw new ApiError(0, "NO_CONNECTION", "لا يوجد اتصال بالخادم");

  const secrets = await deps.getSecrets();
  const fetcher: FetchLike = deps.fetcher ?? ((url, init) => globalThis.fetch(url, init));
  const baseHeaders = buildHeaders(secrets, {}, true);
  const init: RequestInit = {
    method: "POST",
    headers: baseHeaders,
    body: JSON.stringify(body),
  };
  const result = await fetchBinaryOnce(fetcher, `${baseUrl}/api/v1${path}`, init, 60_000);
  if (!result.response.ok) {
    let payload: unknown = undefined;
    if (result.text) {
      try { payload = JSON.parse(result.text); } catch { payload = undefined; }
    }
    throw errorFromResponse(result.response.status, payload);
  }
  const match = result.contentDisposition?.match(/filename="?([^";]+)"?/i) ?? null;
  return { bytes: result.bytes, filename: match?.[1] ?? null };
}

export async function apiRequest<T>(
  deps: ApiDeps,
  path: string,
  options: ApiRequestOptions = {},
): Promise<T> {
  const baseUrl = await deps.baseUrl();
  if (!baseUrl)
    throw new ApiError(0, "NO_CONNECTION", "لا يوجد اتصال بالخادم");

  const method = options.method ?? "GET";
  const hasBody = options.body !== undefined;
  const secrets = await deps.getSecrets();
  const fetcher: FetchLike =
    deps.fetcher ?? ((url, init) => globalThis.fetch(url, init));
  const baseHeaders = buildHeaders(secrets, options.overrides, hasBody);
  const init: RequestInit = {
    method,
    headers: options.headers ? { ...baseHeaders, ...options.headers } : baseHeaders,
    ...(hasBody ? { body: JSON.stringify(options.body) } : {}),
  };
  const send = (target: string) =>
    fetchOnce(fetcher, `${target}/api/v1${path}`, init);

  let result: FetchResult;
  try {
    result = await send(baseUrl);
  } catch (error) {
    // Money writes must never be retried automatically: only a GET network
    // failure may refresh LAN/remote selection and repeat once.
    if (method !== "GET" || error instanceof ApiError || !deps.refreshBaseUrl)
      throw error;
    let nextBaseUrl: string | undefined;
    try {
      nextBaseUrl = await deps.refreshBaseUrl();
    } catch {
      throw error;
    }
    if (!nextBaseUrl) throw error;
    result = await send(nextBaseUrl);
  }

  if (!result.response.ok)
    throw errorFromResponse(result.response.status, result.payload);
  return result.payload as T;
}

/**
 * Multipart upload (product image). Same credentials as `apiRequest`, but never retried:
 * a duplicate POST would upload twice, and the product itself was already saved by the caller.
 */
export async function apiUpload<T>(
  deps: ApiDeps,
  path: string,
  file: UploadFile,
  field = "image",
): Promise<T> {
  const baseUrl = await deps.baseUrl();
  if (!baseUrl) throw new ApiError(0, "NO_CONNECTION", "لا يوجد اتصال بالخادم");

  const secrets = await deps.getSecrets();
  const fetcher: FetchLike =
    deps.fetcher ?? ((url, init) => globalThis.fetch(url, init));
  const body = new FormData();
  body.append(field, file as unknown as Blob);
  const init: RequestInit = {
    method: "POST",
    headers: buildHeaders(secrets),
    body,
  };
  // A 5 MB photo over the shop LAN is fine, but phone data is slow: allow more than
  // the normal request timeout. The upload is still never retried.
  const result = await fetchOnce(fetcher, `${baseUrl}/api/v1${path}`, init, 60_000);
  if (!result.response.ok)
    throw errorFromResponse(result.response.status, result.payload);
  return result.payload as T;
}

/** Multipart upload of several files (phone photos). Never retried, same rules as `apiUpload`. */
export async function apiUploadMany<T>(
  deps: ApiDeps,
  path: string,
  files: UploadFile[],
  field = "image",
): Promise<T> {
  const baseUrl = await deps.baseUrl();
  if (!baseUrl) throw new ApiError(0, "NO_CONNECTION", "لا يوجد اتصال بالخادم");

  const secrets = await deps.getSecrets();
  const fetcher: FetchLike =
    deps.fetcher ?? ((url, init) => globalThis.fetch(url, init));
  const body = new FormData();
  for (const file of files) body.append(field, file as unknown as Blob);
  const init: RequestInit = {
    method: "POST",
    headers: buildHeaders(secrets),
    body,
  };
  const result = await fetchOnce(fetcher, `${baseUrl}/api/v1${path}`, init, 60_000);
  if (!result.response.ok)
    throw errorFromResponse(result.response.status, result.payload);
  return result.payload as T;
}

/** One client for every `/api/v1` call; storage is imported lazily so pure helpers stay testable. */
let cachedDeps: ApiDeps | undefined;

async function appDeps(): Promise<ApiDeps> {
  if (cachedDeps) return cachedDeps;
  const [storage, connection] = await Promise.all([
    import("./storage"),
    import("./connection"),
  ]);
  cachedDeps = {
    baseUrl: () =>
      connection.verifiedBaseUrl(storage.secureStore, (url, init) =>
        globalThis.fetch(url, init),
      ),
    refreshBaseUrl: async () => {
      const { mode, urls } = await connection.refreshConnection(
        storage.secureStore,
        (url, init) => globalThis.fetch(url, init),
      );
      return connection.activeBaseUrl(mode, urls);
    },
    getSecrets: storage.getSecrets,
  };
  return cachedDeps;
}

export async function request<T>(
  path: string,
  options?: ApiRequestOptions,
): Promise<T> {
  return apiRequest<T>(await appDeps(), path, options);
}

export async function getApiImageContext(): Promise<{
  baseUrl: string;
  headers: Record<string, string>;
} | null> {
  const deps = await appDeps();
  const baseUrl = await deps.baseUrl();
  if (!baseUrl) return null;
  const secrets = await deps.getSecrets();
  return { baseUrl, headers: buildHeaders(secrets) };
}

export interface SalesReportSummary {
  invoice_count: number;
  sales_total: number;
  returns_count: number;
  returns_total: number;
  net_total: number;
}

export interface SalesReport {
  period: { from: string; to: string };
  summary: SalesReportSummary;
  days: Array<{
    date: string;
    invoice_count: number;
    sales_total: number;
    returns_count: number;
    returns_total: number;
    net_total: number;
  }>;
}

export interface RepairsReport {
  period: { from: string; to: string };
  open_now: { received: number; in_progress: number; ready: number; total: number };
}

export const api = {
  me: () => request<Me>("/auth/me"),
  login: (secret: string) =>
    request<LoginResponse>("/auth/login", {
      method: "POST",
      body: { secret },
    }),
  pair: (input: PairInput) =>
    request<PairResult>("/devices/pair", {
      method: "POST",
      body: input,
    }),
  logout: () => request<{ ok: true }>("/auth/logout", { method: "POST" }),
  search: (q: string, limit = 5) =>
    request<SearchResponse>(
      `/search?q=${encodeURIComponent(q)}&limit=${limit}`,
    ),
  searchDeviceCatalog: (q: string, limit = 8) =>
    request<unknown>(`/device-catalog/search?q=${encodeURIComponent(q)}&limit=${limit}`),
  listProducts: (params: {
    search?: string;
    page?: number;
    page_size?: number;
    active?: "0" | "1";
    stock?: "low" | "out";
    category_id?: number;
  }) => {
    const qs = new URLSearchParams();
    if (params.search) qs.set("search", params.search);
    if (params.page) qs.set("page", String(params.page));
    if (params.page_size) qs.set("page_size", String(params.page_size));
    if (params.active) qs.set("active", params.active);
    if (params.stock) qs.set("stock", params.stock);
    if (params.category_id) qs.set("category_id", String(params.category_id));
    const suffix = qs.toString();
    return request<ProductListResponse>(`/products${suffix ? `?${suffix}` : ""}`);
  },
  getInventorySummary: () => request<InventorySummary>("/inventory/summary"),
  listShortages: (params: {
    search?: string;
    supplier_id?: number;
    category_id?: number;
    status?: "all" | "out" | "low";
    page?: number;
    page_size?: number;
  }) => {
    const qs = new URLSearchParams();
    if (params.search) qs.set("search", params.search);
    if (params.supplier_id !== undefined) qs.set("supplier_id", String(params.supplier_id));
    if (params.category_id !== undefined) qs.set("category_id", String(params.category_id));
    if (params.status) qs.set("status", params.status);
    if (params.page) qs.set("page", String(params.page));
    if (params.page_size) qs.set("page_size", String(params.page_size));
    const suffix = qs.toString();
    return request<ShortagePage>(`/inventory/shortages${suffix ? `?${suffix}` : ""}`);
  },
  exportShortages: async (body: { items: Array<{ product_id: number; qty_requested: number; supplier_id?: number }>; include_last_cost: boolean }) =>
    apiDownloadPost(await appDeps(), "/inventory/shortages/export", body),
  upsertShortageItem: (body: ShortageItemUpsertBody) =>
    request<ShortageItemRow>("/inventory/shortages/items", { method: "POST", body }),
  setShortageItemStatus: (id: number, status: "open" | "ordered") =>
    request<ShortageItemRow>(`/inventory/shortages/items/${id}`, { method: "PATCH", body: { status } }),
  deleteShortageItem: (id: number) =>
    request<{ ok: true }>(`/inventory/shortages/items/${id}`, { method: "DELETE" }),
  listShortageSuppliers: () => request<Array<{ id: number; name: string }>>("/inventory/shortages/suppliers"),
  listShortageItems: () => request<ShortageItemRow[]>("/inventory/shortages/items"),
  listCategories: () => request<CategoryListItem[]>("/categories"),
  createProduct: (body: ProductWriteBody) =>
    request<SavedProduct>("/products", { method: "POST", body }),
  updateProduct: (id: number, body: ProductWriteBody) =>
    request<SavedProduct>(`/products/${id}`, { method: "PATCH", body }),
  /** Activates or deactivates a product; history and stock are untouched. */
  setProductActive: (id: number, active: boolean) =>
    request<SavedProduct>(`/products/${id}/${active ? "activate" : "deactivate"}`, {
      method: "POST",
      body: {},
    }),
  uploadProductImage: async (id: number, file: UploadFile) =>
    apiUpload<SavedProduct>(await appDeps(), `/products/${id}/image`, file),
  deleteProductImage: (id: number) =>
    request<{ ok: true }>(`/products/${id}/image`, { method: "DELETE" }),
  getProductProfile: (id: number, params: { page?: number; page_size?: number } = {}) => {
    const qs = new URLSearchParams();
    if (params.page) qs.set("page", String(params.page));
    if (params.page_size) qs.set("page_size", String(params.page_size));
    const suffix = qs.toString();
    return request<ProductProfileResponse>(`/products/${id}/profile${suffix ? `?${suffix}` : ""}`);
  },
  listPhones: (params: {
    search?: string;
    page?: number;
    page_size?: number;
    status?: string;
  }) => {
    const qs = new URLSearchParams();
    if (params.search) qs.set("search", params.search);
    if (params.page) qs.set("page", String(params.page));
    if (params.page_size) qs.set("page_size", String(params.page_size));
    if (params.status) qs.set("status", params.status);
    const suffix = qs.toString();
    return request<PhoneListResponse>(`/phones${suffix ? `?${suffix}` : ""}`);
  },
  /** Opening-balance stock: records phones without a cash movement or a supplier. */
  createNewPhones: (body: NewPhonesBody) =>
    request<SavedPhoneRef[]>("/phones/new", { method: "POST", body }),
  createUsedPhone: (body: UsedPhoneBody) =>
    request<SavedPhoneRef>("/phones/used", { method: "POST", body }),
  uploadPhoneImages: async (id: number, files: UploadFile[]) =>
    apiUploadMany<unknown>(await appDeps(), `/phones/${id}/images`, files),
  listPaymentMethods: (unit: "shop" | "repair" = "shop", options?: { includeMain?: boolean }) => {
    const qs = new URLSearchParams();
    qs.set("unit", unit);
    if (options?.includeMain) qs.set("include_main", "1");
    return request<PaymentMethod[]>(`/accounts/payment-methods?${qs.toString()}`);
  },
  listCustomers: (params: { search?: string; page?: number; page_size?: number; status?: string; due_only?: boolean } = {}) => {
    const qs = new URLSearchParams();
    if (params.search) qs.set("search", params.search);
    if (params.page) qs.set("page", String(params.page));
    if (params.page_size) qs.set("page_size", String(params.page_size));
    if (params.status) qs.set("status", params.status);
    if (params.due_only) qs.set("due_only", "1");
    const suffix = qs.toString();
    return request<CustomerListResponse>(`/customers${suffix ? `?${suffix}` : ""}`);
  },
  createCustomer: (body: { name: string; phone?: string; notes?: string; credit_limit?: number | null }) =>
    request<CustomerListItem>("/customers", { method: "POST", body }),
  updateCustomer: (id: number, body: Record<string, unknown>) =>
    request<CustomerListItem>(`/customers/${id}`, { method: "PATCH", body }),
  setCustomerStatus: (id: number, body: { is_active: boolean; reason?: string }) =>
    request<CustomerListItem>(`/customers/${id}/status`, { method: "PATCH", body }),
  getCustomerSummary: (id: number) => request<CustomerSummary>(`/customers/${id}/summary`),
  getCustomerStatement: (
    id: number,
    params?: { status?: "all" | "paid" | "unpaid"; date_from?: string; date_to?: string },
  ) => {
    const qs = new URLSearchParams();
    if (params?.status) qs.set("status", params.status);
    if (params?.date_from) qs.set("date_from", params.date_from);
    if (params?.date_to) qs.set("date_to", params.date_to);
    const suffix = qs.toString();
    return request<CustomerStatement>(`/customers/${id}/statement${suffix ? `?${suffix}` : ""}`);
  },
  collectCustomer: (id: number, body: unknown, idempotencyKey: string) =>
    request<CustomerPaymentResult>(`/customers/${id}/collections`, {
      method: "POST",
      body,
      headers: { [IDEMPOTENCY_HEADER]: idempotencyKey },
    }),
  createCustomerOpening: (id: number, body: unknown, idempotencyKey?: string) =>
    request<{ ok: true; id: number }>(`/customers/${id}/opening`, {
      method: "POST",
      body,
      ...(idempotencyKey ? { headers: { [IDEMPOTENCY_HEADER]: idempotencyKey } } : {}),
    }),
  createSale: (body: unknown) =>
    request<SaleCreateResponse>("/sales", { method: "POST", body }),
  listSales: (params: { search?: string; return_filter?: string; page?: number; page_size?: number }) => {
    const qs = new URLSearchParams();
    if (params.search) qs.set("search", params.search);
    if (params.return_filter && params.return_filter !== "all") qs.set("return_filter", params.return_filter);
    if (params.page) qs.set("page", String(params.page));
    if (params.page_size) qs.set("page_size", String(params.page_size));
    const suffix = qs.toString();
    return request<SalePage>(`/sales${suffix ? `?${suffix}` : ""}`);
  },
  getSale: (id: number) => request<SaleDetail>(`/sales/${id}`),
  getSaleReturnable: (id: number) =>
    request<SaleReturnableResponse>(`/sales/${id}/returnable`),
  /** Creates a sale return. Never retried automatically (money/stock). Caller supplies idempotency key. */
  createSaleReturn: (body: SaleReturnCreateBody) =>
    request<SaleReturnCreateResponse>("/sale-returns", { method: "POST", body }),
  /** Asks the server to print the sale receipt. Never retried automatically (it would print twice). */
  printSale: (id: number) =>
    request<{ ok: true; bytes: number }>(`/print/sales/${id}`, { method: "POST" }),
  listPurchases: (params: {
    search?: string;
    kind?: string;
    payment_status?: string;
    supplier_id?: number;
    date_from?: string;
    date_to?: string;
    page?: number;
    page_size?: number;
  }) => {
    const qs = new URLSearchParams();
    if (params.search) qs.set("search", params.search);
    if (params.kind) qs.set("kind", params.kind);
    if (params.payment_status) qs.set("payment_status", params.payment_status);
    if (params.supplier_id) qs.set("supplier_id", String(params.supplier_id));
    if (params.date_from) qs.set("date_from", params.date_from);
    if (params.date_to) qs.set("date_to", params.date_to);
    if (params.page) qs.set("page", String(params.page));
    if (params.page_size) qs.set("page_size", String(params.page_size));
    const suffix = qs.toString();
    return request<PurchasePage>(`/purchases${suffix ? `?${suffix}` : ""}`);
  },
  getPurchase: (id: number) => request<PurchaseDetail>(`/purchases/${id}`),
  getPurchaseSummary: () => request<PurchaseSummary>("/purchases/summary"),
  listIndividualPurchases: (params: { search?: string; page?: number; page_size?: number }) => {
    const qs = new URLSearchParams();
    if (params.search) qs.set("search", params.search);
    if (params.page) qs.set("page", String(params.page));
    if (params.page_size) qs.set("page_size", String(params.page_size));
    const suffix = qs.toString();
    return request<IndividualPurchasePage>(`/individual-purchases${suffix ? `?${suffix}` : ""}`);
  },
  getIndividualPurchase: (id: number) =>
    request<IndividualPurchaseDetail>(`/individual-purchases/${id}`),
  listPurchaseReturns: (params: { search?: string; page?: number; page_size?: number }) => {
    const qs = new URLSearchParams();
    if (params.search) qs.set("search", params.search);
    if (params.page) qs.set("page", String(params.page));
    if (params.page_size) qs.set("page_size", String(params.page_size));
    const suffix = qs.toString();
    return request<PurchaseReturnPage>(`/purchase-returns${suffix ? `?${suffix}` : ""}`);
  },
  getPurchaseReturn: (id: number) =>
    request<PurchaseReturnDetail>(`/purchase-returns/${id}`),
  createPurchase: (body: unknown) =>
    request<PurchaseCreateResponse>("/purchases", { method: "POST", body }),
  updatePurchase: (id: number, body: { supplier_id?: number; notes?: string; reason: string }) =>
    request<PurchaseDetail>(`/purchases/${id}`, { method: "PATCH", body }),
  getPurchaseReturnable: (id: number) =>
    request<PurchaseReturnable>(`/purchases/${id}/returnable`),
  createPurchaseReturn: (body: unknown) =>
    request<PurchaseReturnCreateResponse>("/purchase-returns", { method: "POST", body }),
  listPurchaseOrders: (params: { search?: string; status?: PurchaseOrderStatus; kind?: PurchaseOrderKind; page?: number; page_size?: number } = {}) => {
    const qs = new URLSearchParams();
    if (params.search) qs.set("search", params.search);
    if (params.status) qs.set("status", params.status);
    if (params.kind) qs.set("kind", params.kind);
    if (params.page) qs.set("page", String(params.page));
    if (params.page_size) qs.set("page_size", String(params.page_size));
    const suffix = qs.toString();
    return request<PurchaseOrderPage>(`/purchase-orders${suffix ? `?${suffix}` : ""}`);
  },
  getPurchaseOrder: (id: number) => request<PurchaseOrderRow>(`/purchase-orders/${id}`),
  createPurchaseOrder: (body: unknown) =>
    request<PurchaseOrderRow>("/purchase-orders", { method: "POST", body }),
  updatePurchaseOrder: (id: number, body: { supplier_id?: number; note?: string | null }) =>
    request<PurchaseOrderRow>(`/purchase-orders/${id}`, { method: "PATCH", body }),
  cancelPurchaseOrder: (id: number) =>
    request<PurchaseOrderRow>(`/purchase-orders/${id}/cancel`, { method: "POST" }),
  addPurchaseOrderItems: (id: number, body: { items: unknown[] }) =>
    request<PurchaseOrderRow>(`/purchase-orders/${id}/items`, { method: "POST", body }),
  updatePurchaseOrderItem: (orderId: number, itemId: number, body: { qty_ordered?: number; note?: string | null }) =>
    request<PurchaseOrderRow>(`/purchase-orders/${orderId}/items/${itemId}`, { method: "PATCH", body }),
  deletePurchaseOrderItem: (orderId: number, itemId: number) =>
    request<PurchaseOrderRow>(`/purchase-orders/${orderId}/items/${itemId}`, { method: "DELETE" }),
  convertPurchaseOrder: (id: number, body: unknown) =>
    request<{ order: PurchaseOrderRow; invoice: PurchaseDetail }>(`/purchase-orders/${id}/convert`, { method: "POST", body }),
  lookupIndividualSeller: (phone: string) => {
    const qs = new URLSearchParams({ phone });
    return request<IndividualSellerLookup | null>(`/individual-purchases/lookup?${qs.toString()}`);
  },
  uploadPurchaseAttachment: async (id: number, file: UploadFile) =>
    apiUpload<PurchaseAttachment>(await appDeps(), `/purchases/${id}/attachments`, file, "file"),
  listPurchaseAttachments: (id: number) =>
    request<PurchaseAttachment[]>(`/purchases/${id}/attachments`),
  deletePurchaseAttachment: (id: number, attachmentId: number, reason: string) =>
    request<{ ok: true }>(`/purchases/${id}/attachments/${attachmentId}`, {
      method: "DELETE",
      body: { reason },
    }),
  getSettings: () => request<Record<string, string>>("/settings"),
  // Server returns a plain SupplierRow[] (see desktop PurchasesPage.tsx api<SupplierRow[]> and
  // server routes/suppliersRoutes.ts -> service.getSuppliers). Normalize at the call site with
  // normalizeSupplierListResponse() to keep a single safe conversion.
  listSuppliers: (params: { search?: string; status?: "active" | "inactive" | "all" } = {}) => {
    const qs = new URLSearchParams();
    if (params.search) qs.set("search", params.search);
    if (params.status) qs.set("status", params.status);
    const suffix = qs.toString();
    return request<unknown>(`/suppliers${suffix ? `?${suffix}` : ""}`);
  },
  getSupplier: (id: number) => request<unknown>(`/suppliers/${id}/summary`),
  getSupplierSummary: (id: number) => request<unknown>(`/suppliers/${id}/summary`),
  getSupplierStatement: (id: number, params?: { status?: "all" | "paid" | "unpaid"; date_from?: string; date_to?: string }) => {
    const qs = new URLSearchParams();
    if (params?.status) qs.set("status", params.status);
    if (params?.date_from) qs.set("date_from", params.date_from);
    if (params?.date_to) qs.set("date_to", params.date_to);
    const suffix = qs.toString();
    return request<unknown>(`/suppliers/${id}/statement${suffix ? `?${suffix}` : ""}`);
  },
  listSupplierPurchases: (id: number, params?: { page?: number; page_size?: number; status?: "posted" | "void" | "all" }) => {
    const qs = new URLSearchParams();
    if (params?.page) qs.set("page", String(params.page));
    if (params?.page_size) qs.set("page_size", String(params.page_size));
    if (params?.status) qs.set("status", params.status);
    const suffix = qs.toString();
    return request<unknown>(`/suppliers/${id}/purchases${suffix ? `?${suffix}` : ""}`);
  },
  listSupplierProducts: (id: number, params?: { limit?: number }) => {
    const qs = new URLSearchParams();
    qs.set("limit", String(params?.limit ?? 50));
    const suffix = qs.toString();
    return request<unknown>(`/suppliers/${id}/top-products${suffix ? `?${suffix}` : ""}`);
  },
  getSupplierSchedule: (id: number) => request<unknown>(`/suppliers/${id}/schedule`),
  getSupplierOverdueAlert: () => request<unknown>("/suppliers/schedule/overdue-alert"),
  createSupplierSchedule: (id: number, body: unknown) =>
    request<unknown>(`/suppliers/${id}/schedule`, { method: "POST", body }),
  updateSupplierSchedule: (id: number, scheduleId: number, body: unknown) =>
    request<unknown>(`/suppliers/${id}/schedule/${scheduleId}`, { method: "PATCH", body }),
  postponeSupplierSchedule: (id: number, scheduleId: number, body: unknown) =>
    request<unknown>(`/suppliers/${id}/schedule/${scheduleId}/postpone`, { method: "POST", body }),
  cancelSupplierSchedule: (id: number, scheduleId: number, body: unknown) =>
    request<unknown>(`/suppliers/${id}/schedule/${scheduleId}/cancel`, { method: "POST", body }),
  paySupplier: (id: number, body: unknown, idempotencyKey: string) =>
    request<unknown>(`/suppliers/${id}/payments`, { method: "POST", body, headers: { "X-Idempotency-Key": idempotencyKey } }),
  createSupplier: (body: unknown) =>
    request<unknown>("/suppliers", { method: "POST", body }),
  updateSupplier: (id: number, body: unknown) =>
    request<unknown>(`/suppliers/${id}`, { method: "PATCH", body }),
  setSupplierStatus: (id: number, body: { is_active: boolean; reason?: string }) =>
    request<unknown>(`/suppliers/${id}/status`, { method: "PATCH", body }),
  getSalesReport: (from: string, to: string) =>
    request<SalesReport>(
      `/reports/sales?date_from=${encodeURIComponent(from)}&date_to=${encodeURIComponent(to)}`,
    ),
  getRepairsReport: (from: string, to: string) =>
    request<RepairsReport>(
      `/reports/repairs?date_from=${encodeURIComponent(from)}&date_to=${encodeURIComponent(to)}`,
    ),
  listReadyRepairs: (pageSize: number) =>
    request<RepairPage>(`/repairs?status=ready&page=1&page_size=${pageSize}`),
  listRepairs: (params: { status: string; search: string; page: number }) =>
    request<RepairPage>(`/repairs?${repairQuery(params)}`),
  repairStats: (params: { status: string; search: string }) =>
    request<RepairStats>(`/repairs/stats?${repairQuery(params)}`),
  getRepair: (id: number) => request<RepairDetail>(`/repairs/${id}`),
  /** Server-side receipt / sticker printing. Never retried automatically (it would print twice). */
  printRepair: (id: number) =>
    request<{ ok: true; bytes: number }>(`/print/repairs/${id}`, { method: "POST" }),
  printRepairSticker: (id: number) =>
    request<{ ok: true; bytes: number }>(`/print/repairs/${id}/sticker`, { method: "POST" }),
  createRepair: (body: unknown) =>
    request<RepairDetail>("/repairs", { method: "POST", body }),
  addRepairDeposit: (id: number, body: unknown) =>
    request<RepairDetail>(`/repairs/${id}/deposit`, { method: "POST", body }),
  /** Delivers a ready ticket. Not retried automatically; the server refuses a second delivery. */
  deliverRepair: (
    id: number,
    body: { final_price: number; payments?: Array<{ account: string; amount: number }> },
  ) => request<RepairDetail>(`/repairs/${id}/deliver`, { method: "POST", body }),
  /** Status change (start/finish). Not retried automatically (state-changing). */
  setRepairStatus: (id: number, status: "in_progress" | "ready") =>
    request<RepairDetail>(`/repairs/${id}/status`, { method: "POST", body: { status } }),
  /** Adds a part to the ticket. Not retried automatically (can consume stock). */
  addRepairPart: (id: number, body: unknown) =>
    request<RepairDetail>(`/repairs/${id}/parts`, { method: "POST", body }),
  /** Voids a part (owner only). Not retried automatically. */
  voidRepairPart: (id: number, partId: number) =>
    request<RepairDetail>(`/repairs/${id}/parts/${partId}/void`, { method: "POST", body: {} }),
  /** Edits ticket data (no prices). Not retried automatically. */
  updateRepair: (id: number, body: unknown) =>
    request<RepairDetail>(`/repairs/${id}/update`, { method: "POST", body }),
  /** Creates a price-change request. Not retried automatically. */
  createRepairPriceRequest: (id: number, body: { new_price: number; reason: string }) =>
    request<RepairDetail>(`/repairs/${id}/price-requests`, { method: "POST", body }),
  /** Records the customer's decision on a price request. Not retried automatically. */
  decideRepairPriceRequest: (
    id: number,
    reqId: number,
    body: { decision: "approve" | "reject"; channel: "phone" | "in_person" | "message"; note?: string },
  ) =>
    request<RepairDetail>(`/repairs/${id}/price-requests/${reqId}/decide`, {
      method: "POST",
      body,
    }),
};
