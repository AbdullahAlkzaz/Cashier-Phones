// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { PermissionsProvider } from "../lib/usePermissions";
import { StocktakePage } from "./StocktakePage";

const apiMock = vi.hoisted(() => vi.fn());
const toastMock = vi.hoisted(() => vi.fn());

vi.mock("../lib/api", () => ({
  api: (...args: unknown[]) => apiMock(...args),
  ApiRequestError: class ApiRequestError extends Error {
    status: number;
    code: string;
    messageAr: string;
    constructor(status: number, code: string, messageAr: string) {
      super(messageAr);
      this.status = status;
      this.code = code;
      this.messageAr = messageAr;
    }
  },
}));

vi.mock("../components/Toast", () => ({
  useToast: () => ({ toast: toastMock }),
}));

const header = (over: Record<string, unknown> = {}) => ({
  id: 1,
  count_date: "2026-12-02T10:00:00.000Z",
  scope: "all",
  status: "open",
  notes: null,
  created_at: "2026-12-02T10:00:00.000Z",
  completed_at: null,
  counting_closed_at: null,
  cancelled_at: null,
  cancel_reason: null,
  phase: "counting",
  ...over,
});

const summary = {
  products_total: 2,
  products_counted: 0,
  products_with_difference: 0,
  phones_total: 1,
  phones_found: 0,
  phones_not_found: 0,
  phones_anomalies: 0,
  unknown_imeis: 0,
};

const productItems = {
  items: [
    {
      id: 11,
      product_id: 1,
      phone_id: null,
      system_qty: 6,
      counted_qty: null,
      difference: null,
      counted_at: null,
      resolution: null,
      applied_delta: null,
      product_name: "شاحن سريع",
      product_barcode: "6221234567890",
      product_sku: "CH-1",
      phone_brand: null,
      phone_model: null,
      phone_imei: null,
      phone_status: null,
      phone_condition: null,
    },
  ],
  page: 1,
  page_size: 50,
  total: 1,
};

const phoneItems = {
  items: [
    {
      id: 21,
      product_id: null,
      phone_id: 5,
      system_qty: 1,
      counted_qty: null,
      difference: null,
      counted_at: null,
      resolution: null,
      applied_delta: null,
      product_name: null,
      product_barcode: null,
      product_sku: null,
      phone_brand: "Samsung",
      phone_model: "A15",
      phone_imei: "356938035643809",
      phone_status: "in_stock",
      phone_condition: "new",
    },
  ],
  page: 1,
  page_size: 200,
  total: 1,
};

const review = {
  count: header({ counting_closed_at: "2026-12-02T11:00:00.000Z", phase: "review" }),
  products: [
    {
      item_id: 11,
      product_id: 1,
      name: "شاحن سريع",
      barcode: null,
      system_qty: 6,
      counted_qty: 4,
      current_qty: 6,
      delta: -2,
      changed_since_open: false,
      unit_cost: 10000,
      value: 20000,
      resolution: null,
      applied_delta: null,
    },
    {
      item_id: 12,
      product_id: 2,
      name: "كابل",
      barcode: null,
      system_qty: 10,
      counted_qty: 7,
      current_qty: 8,
      delta: -1,
      changed_since_open: true,
      unit_cost: 5000,
      value: 5000,
      resolution: null,
      applied_delta: null,
    },
  ],
  uncounted_products: 3,
  phones: {
    found: 4,
    not_found: [
      {
        item_id: 21,
        phone_id: 5,
        brand: "Samsung",
        model: "A15",
        imei: "356938035643809",
        condition: "new",
        status: "in_stock",
        cost_price: 500000,
        resolution: null,
      },
    ],
    anomalies: [],
  },
  unknown_imeis: [{ id: 1, imei: "352099001761481", at: "2026-12-02T10:30:00.000Z" }],
  totals: { shortage_units: 3, surplus_units: 0, shortage_value: 525000, surplus_value: 0, is_estimate: true },
};

const staff = ["page.stocktake", "action.stocktake.count"];
const approver = [...staff, "action.stocktake.approve"];

function renderPage(permissions: string[]) {
  return render(
    <PermissionsProvider permissions={permissions} isOwner={false}>
      <StocktakePage />
    </PermissionsProvider>,
  );
}

let detailOverride: Record<string, unknown> = {};

beforeEach(() => {
  apiMock.mockReset();
  toastMock.mockReset();
  detailOverride = {};
  apiMock.mockImplementation((path: string, init?: { method?: string; body?: unknown }) => {
    const method = init?.method ?? "GET";
    const url = String(path);
    if (method === "GET" && url.startsWith("/stocktake?"))
      return Promise.resolve({
        items: [header(), header({ id: 2, status: "completed", phase: "completed", completed_at: "2026-11-30T10:00:00.000Z" })],
        page: 1,
        page_size: 20,
        total: 2,
      });
    if (method === "POST" && url === "/stocktake") return Promise.resolve({ ...header({ id: 3 }), summary });
    if (method === "GET" && /^\/stocktake\/\d+$/.test(url))
      return Promise.resolve({ ...header({ id: Number(url.split("/")[2]), ...detailOverride }), summary });
    if (method === "GET" && url.includes("/items?") && url.includes("kind=products")) return Promise.resolve(productItems);
    if (method === "GET" && url.includes("/items?") && url.includes("kind=phones")) return Promise.resolve(phoneItems);
    if (method === "POST" && url.endsWith("/products/count"))
      return Promise.resolve({ item_id: 11, product_id: 1, system_qty: 6, counted_qty: (init?.body as { counted_qty: number }).counted_qty, difference: -2 });
    if (method === "POST" && url.endsWith("/phones/scan"))
      return Promise.resolve({
        result: "found",
        imei: "356938035643809",
        phone: { id: 5, brand: "Samsung", model: "A15", imei: "356938035643809", status: "in_stock" },
      });
    if (method === "POST" && url.endsWith("/close")) return Promise.resolve({});
    if (method === "GET" && url.endsWith("/review")) return Promise.resolve(review);
    if (method === "POST" && url.endsWith("/approve"))
      return Promise.resolve({ id: 1, status: "completed", products_adjusted: 1, shortage_units: 2, surplus_units: 0, phones_missing_marked: 1, skipped_changed: 1, skipped_uncounted: 3, skipped_phone_not_in_stock: 0 });
    return Promise.reject(new Error(`unmocked ${method} ${url}`));
  });
});

afterEach(() => cleanup());

const calls = (method: string, suffix: string) =>
  apiMock.mock.calls.filter(
    ([path, init]) => ((init as { method?: string } | undefined)?.method ?? "GET") === method && String(path).endsWith(suffix),
  );

describe("StocktakePage", () => {
  it("lists sessions with their phase and offers to continue the open one", async () => {
    renderPage(staff);
    expect(await screen.findByText("جاري العدّ")).toBeTruthy();
    expect(screen.getByText("معتمد")).toBeTruthy();
    expect(screen.getByRole("button", { name: "متابعة الجلسة المفتوحة" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: /جلسة جرد جديدة/ })).toBeNull();
  });

  it("shows no access and loads nothing without page.stocktake", () => {
    renderPage([]);
    expect(screen.getByText("ليس لديك صلاحية فتح صفحة الجرد.")).toBeTruthy();
    expect(apiMock).not.toHaveBeenCalled();
  });

  it("opens a new session with the chosen scope", async () => {
    const user = userEvent.setup();
    apiMock.mockImplementationOnce(() =>
      Promise.resolve({ items: [header({ id: 2, status: "completed", phase: "completed" })], page: 1, page_size: 20, total: 1 }),
    );
    renderPage(staff);
    await user.click(await screen.findByRole("button", { name: /جلسة جرد جديدة/ }));
    await user.selectOptions(screen.getByRole("combobox"), "products");
    await user.click(screen.getByRole("button", { name: "بدء الجرد" }));
    await waitFor(() => expect(calls("POST", "/stocktake")).toHaveLength(1));
    expect(calls("POST", "/stocktake")[0]![1]).toEqual({ method: "POST", body: { scope: "products", notes: undefined } });
    expect(await screen.findByText("جرد رقم 3")).toBeTruthy();
  });

  it("saves an absolute counted quantity for a product on Enter", async () => {
    const user = userEvent.setup();
    renderPage(staff);
    await user.click(await screen.findByRole("button", { name: "متابعة الجلسة المفتوحة" }));
    const input = await screen.findByLabelText("الكمية المعدودة: شاحن سريع");
    await user.type(input, "4{Enter}");
    await waitFor(() => expect(calls("POST", "/products/count")).toHaveLength(1));
    expect(calls("POST", "/products/count")[0]![1]).toEqual({
      method: "POST",
      body: { product_id: 1, counted_qty: 4 },
    });
  });

  it("does not save a negative or fractional quantity", async () => {
    const user = userEvent.setup();
    renderPage(staff);
    await user.click(await screen.findByRole("button", { name: "متابعة الجلسة المفتوحة" }));
    const input = await screen.findByLabelText("الكمية المعدودة: شاحن سريع");
    await user.type(input, "-3{Enter}");
    await user.clear(input);
    await user.type(input, "2.5{Enter}");
    expect(calls("POST", "/products/count")).toHaveLength(0);
    expect(toastMock).toHaveBeenCalledWith(expect.objectContaining({ kind: "error", title: "كمية غير صحيحة" }));
  });

  it("scans an IMEI and shows the result", async () => {
    const user = userEvent.setup();
    renderPage(staff);
    await user.click(await screen.findByRole("button", { name: "متابعة الجلسة المفتوحة" }));
    await user.click(await screen.findByRole("tab", { name: "الهواتف" }));
    const imei = await screen.findByLabelText(/IMEI/);
    await user.type(imei, "356938035643809{Enter}");
    await waitFor(() => expect(calls("POST", "/phones/scan")).toHaveLength(1));
    expect(calls("POST", "/phones/scan")[0]![1]).toEqual({ method: "POST", body: { imei: "356938035643809" } });
    expect(await screen.findByRole("status")).toBeTruthy();
    expect(within(screen.getByRole("status")).getByText(/تم العدّ/)).toBeTruthy();
  });

  it("finishes counting after a confirmation", async () => {
    const user = userEvent.setup();
    renderPage(staff);
    await user.click(await screen.findByRole("button", { name: "متابعة الجلسة المفتوحة" }));
    await user.click(await screen.findByRole("button", { name: "إنهاء العدّ وبدء المراجعة" }));
    expect(calls("POST", "/close")).toHaveLength(0);
    await user.click(await screen.findByRole("button", { name: "إنهاء العدّ" }));
    await waitFor(() => expect(calls("POST", "/close")).toHaveLength(1));
  });

  it("keeps review and approval away from staff without action.stocktake.approve", async () => {
    detailOverride = { counting_closed_at: "2026-12-02T11:00:00.000Z", phase: "review" };
    const user = userEvent.setup();
    renderPage(staff);
    await user.click(await screen.findByRole("button", { name: "متابعة الجلسة المفتوحة" }));
    expect(await screen.findByText(/بانتظار مراجعة المالك واعتماده/)).toBeTruthy();
    expect(screen.queryByRole("button", { name: "اعتماد الجرد" })).toBeNull();
    expect(calls("GET", "/review")).toHaveLength(0);
  });

  it("approves only the changed-balance items the owner ticked", async () => {
    detailOverride = { counting_closed_at: "2026-12-02T11:00:00.000Z", phase: "review" };
    const user = userEvent.setup();
    renderPage(approver);
    await user.click(await screen.findByRole("button", { name: "متابعة الجلسة المفتوحة" }));
    expect(await screen.findByText("كابل")).toBeTruthy();
    expect(screen.getByText(/3 صنف لم يُعدّ/)).toBeTruthy();
    expect(screen.getByText("352099001761481")).toBeTruthy();

    await user.click(screen.getByRole("button", { name: "اعتماد الجرد" }));
    expect(await screen.findByText(/1 صنف رصيده اتغيّر ولم تحدّده/)).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "رجوع" }));

    await user.click(screen.getByLabelText("تطبيق الفرق رغم تغيّر الرصيد: كابل"));
    await user.click(screen.getByRole("button", { name: "اعتماد الجرد" }));
    await user.click(await screen.findByRole("button", { name: "تأكيد الاعتماد" }));
    await waitFor(() => expect(calls("POST", "/approve")).toHaveLength(1));
    expect(calls("POST", "/approve")[0]![1]).toEqual({
      method: "POST",
      body: { accept_changed_item_ids: [12] },
    });
    expect(toastMock).toHaveBeenCalledWith(expect.objectContaining({ kind: "success", title: "تم اعتماد الجرد" }));
  });

  it("shows no money when the server hides costs", async () => {
    detailOverride = { counting_closed_at: "2026-12-02T11:00:00.000Z", phase: "review" };
    const hidden = {
      ...review,
      products: review.products.map(({ unit_cost: _u, value: _v, ...rest }) => rest),
      phones: { ...review.phones, not_found: review.phones.not_found.map(({ cost_price: _c, ...rest }) => rest) },
      totals: { shortage_units: 3, surplus_units: 0, is_estimate: true },
    };
    apiMock.mockImplementation((path: string, init?: { method?: string }) => {
      const url = String(path);
      if (url.startsWith("/stocktake?")) return Promise.resolve({ items: [header()], page: 1, page_size: 20, total: 1 });
      if (url.endsWith("/review")) return Promise.resolve(hidden);
      if (/^\/stocktake\/\d+$/.test(url) && (init?.method ?? "GET") === "GET")
        return Promise.resolve({ ...header(detailOverride), summary });
      return Promise.reject(new Error(`unmocked ${url}`));
    });
    const user = userEvent.setup();
    renderPage(approver);
    await user.click(await screen.findByRole("button", { name: "متابعة الجلسة المفتوحة" }));
    expect(await screen.findByText("كابل")).toBeTruthy();
    expect(screen.queryByText(/ج\.م/)).toBeNull();
  });
});
