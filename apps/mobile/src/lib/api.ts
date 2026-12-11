import { repairQuery, type RepairDetail, type RepairPage, type RepairStats } from "../repairs/logic";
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

export interface ProductListResponse {
  items: ProductListItem[];
  page: number;
  page_size: number;
  total: number;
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
  remaining?: number;
}

export interface CustomerListResponse {
  items: CustomerListItem[];
  page: number;
  page_size: number;
  total: number;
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

export class ApiError extends Error {
  constructor(
    public status: number,
    public code: string,
    public messageAr: string,
    public details?: Record<string, unknown>,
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
  return new ApiError(
    status,
    typeof body.code === "string" ? body.code : "UNKNOWN",
    typeof body.message_ar === "string"
      ? body.message_ar
      : "حدث خطأ غير متوقع",
    details,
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
): Promise<FetchResult> {
  const controller = new AbortController();
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, REQUEST_TIMEOUT_MS);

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
  const init: RequestInit = {
    method,
    headers: buildHeaders(secrets, options.overrides, hasBody),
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
  listPaymentMethods: (unit: "shop" | "repair" = "shop") =>
    request<PaymentMethod[]>(`/accounts/payment-methods?unit=${unit}`),
  listCustomers: (params: { search?: string; page?: number; page_size?: number; status?: string } = {}) => {
    const qs = new URLSearchParams();
    if (params.search) qs.set("search", params.search);
    if (params.page) qs.set("page", String(params.page));
    if (params.page_size) qs.set("page_size", String(params.page_size));
    if (params.status) qs.set("status", params.status);
    const suffix = qs.toString();
    return request<CustomerListResponse>(`/customers${suffix ? `?${suffix}` : ""}`);
  },
  createCustomer: (body: { name: string; phone?: string; notes?: string; credit_limit?: number | null }) =>
    request<CustomerListItem>("/customers", { method: "POST", body }),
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
