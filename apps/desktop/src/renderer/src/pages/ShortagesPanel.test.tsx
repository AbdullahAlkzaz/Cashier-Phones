// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { PermissionsProvider } from "../lib/usePermissions";
import { InventoryPage } from "./InventoryPage";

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

  it("asks before export to mark ordered, then upserts+patches all review items and exports on confirm", async () => {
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
      if (path === "/inventory/shortages/items/77" && options?.method === "PATCH") {
        return Promise.resolve({ id: 77, status: "ordered" });
      }
      return Promise.resolve({ items: [], page: 1, page_size: 20, total: 0, out_count: 0, low_count: 0 });
    });
    apiBlobPostMock.mockResolvedValue(new Blob(["x"]));

    renderPage(["page.inventory", "view.shortages", "action.shortages.export", "action.shortages.manage", "view.cost"], false);
    expect(await screen.findByText("كابل USB")).toBeTruthy();

    await user.click(screen.getByLabelText("تحديد كابل USB"));
    await user.click(screen.getByRole("button", { name: "مراجعة وتصدير" }));
    expect(await screen.findByText("مراجعة قبل التصدير")).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "تصدير إلى Excel" }));

    expect(await screen.findByText("سجّل الأصناف تحت الطلب؟")).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "نعم، سجّل وصدّر" }));

    await waitFor(() => {
      expect(apiMock).toHaveBeenCalledWith(
        "/inventory/shortages/items",
        expect.objectContaining({
          method: "POST",
          body: expect.objectContaining({ product_id: 1, qty_needed: 4, supplier_id: 10 }),
        }),
      );
    });
    await waitFor(() => {
      expect(apiMock).toHaveBeenCalledWith(
        "/inventory/shortages/items/77",
        expect.objectContaining({ method: "PATCH", body: { status: "ordered" } }),
      );
    });
    await waitFor(() => {
      expect(apiBlobPostMock).toHaveBeenCalledWith(
        "/inventory/shortages/export",
        expect.objectContaining({ items: [expect.objectContaining({ product_id: 1, qty_requested: 4, supplier_id: 10 })] }),
      );
    });

    const postIndex = calls.findIndex((c) => c.path === "/inventory/shortages/items" && c.options?.method === "POST");
    const patchIndex = calls.findIndex((c) => c.path === "/inventory/shortages/items/77" && c.options?.method === "PATCH");
    const exportIndex = calls.findIndex((c) => c.path === "/inventory/shortages/export");
    expect(postIndex).toBeGreaterThan(-1);
    expect(patchIndex).toBeGreaterThan(postIndex);
  });
});