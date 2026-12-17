// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { PermissionsProvider } from "../lib/usePermissions";
import { InventoryPage } from "./InventoryPage";
import { ApiRequestError } from "../lib/api";

const apiMock = vi.hoisted(() => vi.fn());
const apiBlobPostMock = vi.hoisted(() => vi.fn());
const toastMock = vi.hoisted(() => vi.fn());

vi.mock("../lib/api", () => ({
  api: (...args: unknown[]) => apiMock(...args),
  apiBlobPost: (...args: unknown[]) => apiBlobPostMock(...args),
  apiBlob: () => Promise.reject(new Error("no image")),
  apiMultipart: (...args: unknown[]) => apiMock(...args),
  apiMultipartList: (...args: unknown[]) => apiMock(...args),
  ApiRequestError: class ApiRequestError extends Error {
    status: number;
    code: string;
    messageAr: string;
    details?: unknown;
    constructor(status: number, code: string, messageAr: string, details?: unknown) {
      super(messageAr);
      this.status = status;
      this.code = code;
      this.messageAr = messageAr;
      this.details = details;
    }
  },
}));

vi.mock("../components/Toast", () => ({
  useToast: () => ({ toast: toastMock }),
}));

function renderPage(permissions: string[], isOwner = false) {
  localStorage.setItem("inventory.tab", "shortages");
  return render(
    <PermissionsProvider permissions={permissions} isOwner={isOwner}>
      <InventoryPage />
    </PermissionsProvider>,
  );
}

const page1 = {
  items: [
    {
      product_id: 1,
      name: "كابل USB",
      sku: "S1",
      barcode: "111",
      category_name: "إكسسوارات",
      current_qty: 1,
      min_qty: 5,
      status: "low",
      suggested_qty: 4,
      last_supplier_id: 10,
      last_supplier_name: "مورد أ",
      last_unit_cost: 1500,
    },
  ],
  page: 1,
  page_size: 1,
  total: 2,
  out_count: 1,
  low_count: 1,
};
const page2 = {
  items: [
    {
      product_id: 2,
      name: "شاحن",
      sku: "S2",
      barcode: "222",
      category_name: "إكسسوارات",
      current_qty: 0,
      min_qty: 3,
      status: "out",
      suggested_qty: 3,
      last_supplier_id: null,
      last_supplier_name: null,
      last_unit_cost: null,
    },
  ],
  page: 2,
  page_size: 1,
  total: 2,
  out_count: 1,
  low_count: 1,
};

describe("ShortagesPanel", () => {
  beforeEach(() => {
    apiMock.mockReset();
    apiBlobPostMock.mockReset();
    toastMock.mockReset();
    apiMock.mockImplementation((path: string) => {
      if (path.startsWith("/inventory/shortages?")) {
        const url = new URL(`http://x${path}`);
        const page = url.searchParams.get("page");
        return Promise.resolve(page === "2" ? page2 : page1);
      }
      if (path === "/inventory/shortages/suppliers") return Promise.resolve([{ id: 10, name: "مورد أ" }]);
      if (path === "/inventory/shortages/suppliers") return Promise.resolve([{ id: 10, name: "مورد أ" }]);
      if (path.startsWith("/suppliers")) return Promise.resolve({ items: [{ id: 10, name: "مورد أ" }], page: 1, page_size: 100, total: 1 });
      if (path.startsWith("/categories")) return Promise.resolve([{ id: 1, name: "إكسسوارات" }]);
      if (path.startsWith("/inventory/summary")) return Promise.resolve({ products: 0, phones: 0, low_stock: 0 });
      return Promise.resolve({ items: [], page: 1, page_size: 20, total: 0, out_count: 0, low_count: 0 });
    });
  });
  afterEach(() => cleanup());

  it("keeps selection across filters and shows cost checkbox only with view.cost", async () => {
    const user = userEvent.setup();
    renderPage(["page.inventory", "view.shortages", "action.shortages.export", "view.cost"], false);

    expect(await screen.findByText("كابل USB")).toBeTruthy();
    await user.click(screen.getByLabelText("تحديد كابل USB"));
    expect(screen.getByText("تم تحديد 1 صنف")).toBeTruthy();

    // selection persists across filter changes
    await user.click(screen.getByRole("button", { name: /منخفض/ }));
    await waitFor(() => {
      expect(apiMock.mock.calls.some((c) => String(c[0]).includes("status=low"))).toBe(true);
    });
    expect(screen.getByText("تم تحديد 1 صنف")).toBeTruthy();

    // cost checkbox visible (in sticky bar because selection exists)
    expect(screen.getByText("إظهار آخر سعر شراء")).toBeTruthy();
  });

  it("hides tab without view.shortages and is read-only without export permission", async () => {
    // no view.shortages => tab hidden
    localStorage.setItem("inventory.tab", "shortages");
    const { rerender } = render(
      <PermissionsProvider permissions={["page.inventory"]} isOwner={false}>
        <InventoryPage />
      </PermissionsProvider>,
    );
    expect(screen.queryByRole("tab", { name: "النواقص" })).toBeNull();
    expect(screen.queryByText("كابل USB")).toBeNull();

    cleanup();

    // view only => read-only (no checkboxes, no qty input, no export bar)
    renderPage(["page.inventory", "view.shortages"], false);
    expect(await screen.findByText("كابل USB")).toBeTruthy();
    expect(screen.getByRole("tab", { name: "النواقص" })).toBeTruthy();
    expect(screen.queryByLabelText("تحديد كابل USB")).toBeNull();
    expect(screen.queryByLabelText("الكمية المطلوبة لـ كابل USB")).toBeNull();
    expect(screen.queryByText("تصدير إلى Excel")).toBeNull();
    expect(screen.queryByText("إظهار آخر سعر شراء")).toBeNull();
  });

  it("saves manual shortage from the actual save button with correct body", async () => {
    const user = userEvent.setup();
    apiMock.mockImplementation((path: string, options?: { method?: string; body?: unknown }) => {
      if (path.startsWith("/inventory/shortages?")) {
        const url = new URL(`http://x${path}`);
        const page = url.searchParams.get("page");
        return Promise.resolve(page === "2" ? page2 : page1);
      }
      if (path === "/inventory/shortages/suppliers") return Promise.resolve([{ id: 10, name: "مورد أ" }]);
      if (path.startsWith("/suppliers")) return Promise.resolve({ items: [{ id: 10, name: "مورد أ" }], page: 1, page_size: 100, total: 1 });
      if (path.startsWith("/categories")) return Promise.resolve([{ id: 1, name: "إكسسوارات" }]);
      if (path.startsWith("/inventory/summary")) return Promise.resolve({ products: 0, phones: 0, low_stock: 0 });
      if (path.startsWith("/products?")) return Promise.resolve({ items: [{ id: 1, name: "كابل USB", barcode: "111", sku: "S1" }] });
      if (path === "/inventory/shortages/items" && options?.method === "POST") {
        return Promise.resolve({ id: 99, product_id: 1, qty_needed: 7, supplier_id: 10, note: "عاجل", status: "open" });
      }
      return Promise.resolve({ items: [], page: 1, page_size: 20, total: 0, out_count: 0, low_count: 0 });
    });

    renderPage(["page.inventory", "view.shortages", "action.shortages.manage"], false);
    expect(await screen.findByText("كابل USB")).toBeTruthy();

    await user.click(screen.getByRole("button", { name: "أضف للنواقص" }));
    await user.type(screen.getByPlaceholderText("ابحث باسم المنتج أو الباركود"), "كابل");
    expect(await screen.findByRole("button", { name: /كابل USB/ })).toBeTruthy();
    await user.click(screen.getByRole("button", { name: /كابل USB/ }));

    const qtyInput = screen.getByLabelText("الكمية المطلوبة");
    fireEvent.change(qtyInput, { target: { value: "7" } });
    await user.selectOptions(screen.getByLabelText("المورد (اختياري)"), "10");
    await user.type(screen.getByLabelText("ملاحظة"), "عاجل");

    await user.click(screen.getByRole("button", { name: "حفظ في النواقص" }));

    await waitFor(() => {
      expect(apiMock).toHaveBeenCalledWith(
        "/inventory/shortages/items",
        expect.objectContaining({
          method: "POST",
          body: { product_id: 1, qty_needed: 7, supplier_id: 10, note: "عاجل" },
        }),
      );
    });
  });

  it("opens review and exports with review supplier choice (actual export button)", async () => {
    const user = userEvent.setup();
    apiMock.mockImplementation((path: string) => {
      if (path.startsWith("/inventory/shortages?")) {
        const url = new URL(`http://x${path}`);
        const page = url.searchParams.get("page");
        return Promise.resolve(page === "2" ? page2 : page1);
      }
      if (path === "/inventory/shortages/suppliers") return Promise.resolve([{ id: 10, name: "مورد أ" }]);
      if (path.startsWith("/suppliers")) return Promise.resolve({ items: [{ id: 10, name: "مورد أ" }], page: 1, page_size: 100, total: 1 });
      if (path.startsWith("/categories")) return Promise.resolve([{ id: 1, name: "إكسسوارات" }]);
      if (path.startsWith("/inventory/summary")) return Promise.resolve({ products: 0, phones: 0, low_stock: 0 });
      return Promise.resolve({ items: [], page: 1, page_size: 20, total: 0, out_count: 0, low_count: 0 });
    });
    apiBlobPostMock.mockResolvedValue(new Blob(["x"]));

    renderPage(["page.inventory", "view.shortages", "action.shortages.export", "view.cost"], false);
    expect(await screen.findByText("كابل USB")).toBeTruthy();

    await user.click(screen.getByLabelText("تحديد كابل USB"));
    await user.click(screen.getByRole("button", { name: "مراجعة وتصدير" }));
    expect(await screen.findByText("مراجعة قبل التصدير")).toBeTruthy();

    // default review supplier comes from saved/last supplier (10)
    await user.click(screen.getByRole("button", { name: "تصدير إلى Excel" }));

    await waitFor(() => {
      expect(apiBlobPostMock).toHaveBeenCalledWith(
        "/inventory/shortages/export",
        expect.objectContaining({
          include_last_cost: false,
          items: [expect.objectContaining({ product_id: 1, qty_requested: 4, supplier_id: 10 })],
        }),
      );
    });
  });

  it("asks before export to save as purchase order, then creates PO and exports on confirm", async () => {
    const user = userEvent.setup();
    const calls: Array<{ path: string; options?: any }> = [];
    apiMock.mockImplementation((path: string, options?: any) => {
      calls.push({ path, options });
      if (path.startsWith("/inventory/shortages?")) {
        const url = new URL(`http://x${path}`);
        const page = url.searchParams.get("page");
        return Promise.resolve(page === "2" ? page2 : page1);
      }
      if (path === "/inventory/shortages/suppliers") return Promise.resolve([{ id: 10, name: "مورد أ" }]);
      if (path.startsWith("/suppliers")) return Promise.resolve({ items: [{ id: 10, name: "مورد أ" }], page: 1, page_size: 100, total: 1 });
      if (path.startsWith("/categories")) return Promise.resolve([{ id: 1, name: "إكسسوارات" }]);
      if (path.startsWith("/inventory/summary")) return Promise.resolve({ products: 0, phones: 0, low_stock: 0 });
      if (path === "/inventory/shortages/items" && !options?.method) {
        return Promise.resolve([]);
      }
      if (path === "/inventory/shortages/items" && options?.method === "POST") {
        return Promise.resolve({ id: 77, product_id: 1, qty_needed: 4, supplier_id: 10, status: "open" });
      }
      if (path === "/purchase-orders" && options?.method === "POST") {
        return Promise.resolve({ id: 501, number: 9, status: "open", supplier_id: 10, kind: "products", items: [{ id: 1, product_id: 1, qty_ordered: 4, qty_received: 0 }] });
      }
      return Promise.resolve({ items: [], page: 1, page_size: 20, total: 0, out_count: 0, low_count: 0 });
    });
    apiBlobPostMock.mockResolvedValue(new Blob(["x"]));

    renderPage(["page.inventory", "view.shortages", "action.shortages.export", "action.shortages.manage", "action.purchase_order.manage", "view.cost"], false);
    expect(await screen.findByText("كابل USB")).toBeTruthy();

    await user.click(screen.getByLabelText("تحديد كابل USB"));
    await user.click(screen.getByRole("button", { name: "مراجعة وتصدير" }));
    expect(await screen.findByText("مراجعة قبل التصدير")).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "تصدير إلى Excel" }));

    expect(await screen.findByText("احفظ كأمر شراء؟")).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "احفظ كأمر شراء وصدّر" }));

    await waitFor(() => {
      expect(apiMock).toHaveBeenCalledWith(
        "/purchase-orders",
        expect.objectContaining({
          method: "POST",
          body: expect.objectContaining({
            supplier_id: 10,
            kind: "products",
            request_id: expect.any(String),
            items: [expect.objectContaining({ product_id: 1, qty_ordered: 4 })],
          }),
        }),
      );
    });
    await waitFor(() => {
      expect(apiBlobPostMock).toHaveBeenCalledWith(
        "/inventory/shortages/export",
        expect.objectContaining({ items: [expect.objectContaining({ product_id: 1, qty_requested: 4, supplier_id: 10 })] }),
      );
    });

    const poIndex = calls.findIndex((c) => c.path === "/purchase-orders" && c.options?.method === "POST");
    expect(poIndex).toBeGreaterThan(-1);
    // export is asserted via apiBlobPostMock above
  });

  it("OPEN_ORDER_EXISTS: append path sends append_to_order_id and same request_id", async () => {
    const user = userEvent.setup();
    const calls: Array<{ path: string; options?: any }> = [];
    let poCall = 0;
    apiMock.mockImplementation((path: string, options?: any) => {
      calls.push({ path, options });
      if (path.startsWith("/inventory/shortages?")) return Promise.resolve(page1);
      if (path === "/inventory/shortages/suppliers") return Promise.resolve([{ id: 10, name: "مورد أ" }]);
      if (path.startsWith("/suppliers")) return Promise.resolve({ items: [{ id: 10, name: "مورد أ" }], page: 1, page_size: 100, total: 1 });
      if (path.startsWith("/categories")) return Promise.resolve([{ id: 1, name: "إكسسوارات" }]);
      if (path.startsWith("/inventory/summary")) return Promise.resolve({ products: 0, phones: 0, low_stock: 0 });
      if (path === "/inventory/shortages/items" && !options?.method) return Promise.resolve([]);
      if (path === "/purchase-orders" && options?.method === "POST") {
        poCall += 1;
        if (poCall === 1) return Promise.reject(new ApiRequestError(409, "OPEN_ORDER_EXISTS", "يوجد أمر شراء مفتوح لهذا المورد", { open_order: { id: 88, number: 3 } }));
        return Promise.resolve({ id: 88, number: 3, status: "open" });
      }
      return Promise.resolve({ items: [], page: 1, page_size: 20, total: 0, out_count: 0, low_count: 0 });
    });
    apiBlobPostMock.mockResolvedValue(new Blob(["x"]));

    renderPage(["page.inventory", "view.shortages", "action.shortages.export", "action.shortages.manage", "action.purchase_order.manage", "view.cost"], false);
    expect(await screen.findByText("كابل USB")).toBeTruthy();
    await user.click(screen.getByLabelText("تحديد كابل USB"));
    await user.click(screen.getByRole("button", { name: "مراجعة وتصدير" }));
    await user.click(screen.getByRole("button", { name: "تصدير إلى Excel" }));
    expect(await screen.findByText("احفظ كأمر شراء؟")).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "احفظ كأمر شراء وصدّر" }));

    expect(await screen.findByText("يوجد أمر شراء مفتوح لهذا المورد")).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "أضيف على المفتوح" }));

    await waitFor(() => {
      const poCalls = calls.filter((c) => c.path === "/purchase-orders" && c.options?.method === "POST");
      expect(poCalls.length).toBe(2);
      expect(poCalls[0]!.options.body.request_id).toBe(poCalls[1]!.options.body.request_id);
      expect(poCalls[1]!.options.body.append_to_order_id).toBe(88);
      expect(poCalls[1]!.options.body.create_new).toBeUndefined();
    });
  });

  it("OPEN_ORDER_EXISTS: create_new path sends create_new and same request_id", async () => {
    const user = userEvent.setup();
    const calls: Array<{ path: string; options?: any }> = [];
    let poCall = 0;
    apiMock.mockImplementation((path: string, options?: any) => {
      calls.push({ path, options });
      if (path.startsWith("/inventory/shortages?")) return Promise.resolve(page1);
      if (path === "/inventory/shortages/suppliers") return Promise.resolve([{ id: 10, name: "مورد أ" }]);
      if (path.startsWith("/suppliers")) return Promise.resolve({ items: [{ id: 10, name: "مورد أ" }], page: 1, page_size: 100, total: 1 });
      if (path.startsWith("/categories")) return Promise.resolve([{ id: 1, name: "إكسسوارات" }]);
      if (path.startsWith("/inventory/summary")) return Promise.resolve({ products: 0, phones: 0, low_stock: 0 });
      if (path === "/inventory/shortages/items" && !options?.method) return Promise.resolve([]);
      if (path === "/purchase-orders" && options?.method === "POST") {
        poCall += 1;
        if (poCall === 1) return Promise.reject(new ApiRequestError(409, "OPEN_ORDER_EXISTS", "يوجد أمر شراء مفتوح لهذا المورد", { open_order: { id: 88, number: 3 } }));
        return Promise.resolve({ id: 99, number: 4, status: "open" });
      }
      return Promise.resolve({ items: [], page: 1, page_size: 20, total: 0, out_count: 0, low_count: 0 });
    });
    apiBlobPostMock.mockResolvedValue(new Blob(["x"]));

    renderPage(["page.inventory", "view.shortages", "action.shortages.export", "action.shortages.manage", "action.purchase_order.manage", "view.cost"], false);
    expect(await screen.findByText("كابل USB")).toBeTruthy();
    await user.click(screen.getByLabelText("تحديد كابل USB"));
    await user.click(screen.getByRole("button", { name: "مراجعة وتصدير" }));
    await user.click(screen.getByRole("button", { name: "تصدير إلى Excel" }));
    await user.click(await screen.findByRole("button", { name: "احفظ كأمر شراء وصدّر" }));

    expect(await screen.findByText("يوجد أمر شراء مفتوح لهذا المورد")).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "أعمل أمر جديد" }));

    await waitFor(() => {
      const poCalls = calls.filter((c) => c.path === "/purchase-orders" && c.options?.method === "POST");
      expect(poCalls.length).toBe(2);
      expect(poCalls[0]!.options.body.request_id).toBe(poCalls[1]!.options.body.request_id);
      expect(poCalls[1]!.options.body.create_new).toBe(true);
      expect(poCalls[1]!.options.body.append_to_order_id).toBeUndefined();
    });
  });

  it("partial failure keeps remaining supplier and retries with same request_id; items without supplier are not saved", async () => {
    const user = userEvent.setup();
    const calls: Array<{ path: string; options?: any }> = [];
    const twoSuppliers = {
      items: [
        { product_id: 1, name: "كابل USB", sku: "S1", barcode: "111", category_name: "إكسسوارات", current_qty: 1, min_qty: 5, status: "low", suggested_qty: 4, last_supplier_id: 10, last_supplier_name: "مورد أ", last_unit_cost: 1500 },
        { product_id: 2, name: "سماعة", sku: "S2", barcode: "222", category_name: "إكسسوارات", current_qty: 0, min_qty: 2, status: "out", suggested_qty: 2, last_supplier_id: 20, last_supplier_name: "مورد ب", last_unit_cost: 2000 },
        { product_id: 3, name: "غطاء", sku: "S3", barcode: "333", category_name: "إكسسوارات", current_qty: 0, min_qty: 1, status: "out", suggested_qty: 1, last_supplier_id: null, last_supplier_name: null, last_unit_cost: 500 },
      ],
      page: 1, page_size: 20, total: 3, out_count: 2, low_count: 1,
    };
    const supplier10ReqIds: string[] = [];
    apiMock.mockImplementation((path: string, options?: any) => {
      calls.push({ path, options });
      if (path.startsWith("/inventory/shortages?")) return Promise.resolve(twoSuppliers);
      if (path === "/inventory/shortages/suppliers") return Promise.resolve([{ id: 10, name: "مورد أ" }, { id: 20, name: "مورد ب" }]);
      if (path.startsWith("/suppliers")) return Promise.resolve({ items: [{ id: 10, name: "مورد أ" }, { id: 20, name: "مورد ب" }], page: 1, page_size: 100, total: 2 });
      if (path.startsWith("/categories")) return Promise.resolve([]);
      if (path.startsWith("/inventory/summary")) return Promise.resolve({ products: 0, phones: 0, low_stock: 0 });
      if (path === "/inventory/shortages/items" && !options?.method) return Promise.resolve([]);
      if (path === "/purchase-orders" && options?.method === "POST") {
        const body = options.body;
        if (body.supplier_id === 10) {
          supplier10ReqIds.push(body.request_id);
          return Promise.reject(new ApiRequestError(500, "INTERNAL", "فشل مؤقت"));
        }
        if (body.supplier_id === 20) return Promise.resolve({ id: 501, number: 1, status: "open" });
        return Promise.resolve({ id: 502, number: 2, status: "open" });
      }
      return Promise.resolve({});
    });
    apiBlobPostMock.mockResolvedValue(new Blob(["x"]));

    renderPage(["page.inventory", "view.shortages", "action.shortages.export", "action.shortages.manage", "action.purchase_order.manage", "view.cost"], false);
    expect(await screen.findByText("كابل USB")).toBeTruthy();
    await user.click(screen.getByLabelText("تحديد كابل USB"));
    await user.click(screen.getByLabelText("تحديد سماعة"));
    await user.click(screen.getByLabelText("تحديد غطاء"));
    await user.click(screen.getByRole("button", { name: "مراجعة وتصدير" }));
    await user.click(screen.getByRole("button", { name: "تصدير إلى Excel" }));
    await user.click(await screen.findByRole("button", { name: "احفظ كأمر شراء وصدّر" }));

    // supplier 20 succeeded, supplier 10 failed, item without supplier not saved
    await waitFor(() => {
      const poCalls = calls.filter((c) => c.path === "/purchase-orders" && c.options?.method === "POST");
      expect(poCalls.some((c) => c.options.body.supplier_id === 20)).toBe(true);
      expect(poCalls.some((c) => c.options.body.supplier_id === 10)).toBe(true);
      expect(poCalls.some((c) => c.options.body.supplier_id == null)).toBe(false);
      // no product without supplier was sent
      const allItems = poCalls.flatMap((c) => c.options.body.items);
      expect(allItems.some((it: any) => it.product_id === 3)).toBe(false);
    });
    // notice shown and no export yet (partial failure blocks export)
    expect(await screen.findByText(/لم يتم حفظ أمره/)).toBeTruthy();

    // retry: click save as PO again -> same request_id for supplier 10
    // The decision modal is closed after first attempt; reopen via export again
    await user.click(screen.getByRole("button", { name: "تصدير إلى Excel" }));
    await user.click(await screen.findByRole("button", { name: "احفظ كأمر شراء وصدّر" }));

    await waitFor(() => {
      expect(supplier10ReqIds.length).toBeGreaterThanOrEqual(2);
      expect(supplier10ReqIds[0]).toBe(supplier10ReqIds[1]);
    });
  });

});
