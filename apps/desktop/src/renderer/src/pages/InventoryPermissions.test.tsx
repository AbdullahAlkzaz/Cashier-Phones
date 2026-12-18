// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { PermissionsProvider } from "../lib/usePermissions";
import { InventoryPage } from "./InventoryPage";

const apiMock = vi.hoisted(() => vi.fn());

vi.mock("../lib/api", () => ({
  api: (...args: unknown[]) => apiMock(...args),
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
  useToast: () => ({ toast: vi.fn() }),
}));

const product = {
  id: 7,
  name: "منتج للبيع",
  sku: null,
  barcode: null,
  type: "accessory",
  category_id: null,
  cost_price: 1000,
  sale_price: 2500,
  min_qty: 1,
  current_qty: 4,
  is_active: 1,
  thumb_path: null,
};
const phone = {
  id: 9,
  brand: "ايفون",
  model: "15",
  storage: "128GB",
  color: "أسود",
  imei: "490154203237518",
  imei2: null,
  serial: null,
  cost_price: 10000,
  sale_price: 20000,
  min_sale_price: 15000,
  condition: "new",
  condition_notes: null,
  status: "in_stock",
};

function renderPage(permissions: string[], isOwner = false, tab = "products") {
  localStorage.setItem("inventory.tab", tab);
  return render(
    <PermissionsProvider permissions={permissions} isOwner={isOwner}>
      <InventoryPage />
    </PermissionsProvider>,
  );
}

const noOwnerPrompt = () => {
  expect(screen.queryByText("كلمة سر المالك")).toBeNull();
  expect(screen.queryByText("تحقق من صلاحية المالك")).toBeNull();
};

describe("InventoryPage permissions", () => {
  beforeEach(() => {
    apiMock.mockReset();
    apiMock.mockImplementation((path: string) => {
      const url = String(path);
      if (url.startsWith("/products?"))
        return Promise.resolve({ items: [product], page: 1, page_size: 12, total: 1 });
      if (url === "/categories") return Promise.resolve([]);
      if (url === "/inventory/summary")
        return Promise.resolve({
          active_products: 1,
          low_stock_products: 0,
          out_of_stock_products: 0,
          stock_value: 10000,
          phones_total: 1,
          phones_available: 1,
          phones_available_cost: 10000,
          phones_sold_this_month: 0,
          month: "2026-11",
        });
      if (url.startsWith("/phones?"))
        return Promise.resolve({ items: [phone], page: 1, page_size: 40, total: 1 });
      if (url.endsWith("/images")) return Promise.resolve([]);
      return Promise.resolve({});
    });
  });

  afterEach(() => {
    cleanup();
    localStorage.clear();
  });

  it("الكاشير يرى المنتجات والهواتف للبيع فقط بلا تعديل أو تكلفة أو نافذة مالك", async () => {
    renderPage(
      [
        "page.inventory",
        "tab.inventory.products",
        "tab.inventory.phones",
        "page.sales",
        "action.sale.create",
      ],
      false,
      "categories",
    );

    expect(screen.getByRole("tab", { name: "المنتجات" })).toBeTruthy();
    expect(screen.getByRole("tab", { name: "الهواتف" })).toBeTruthy();
    expect(screen.queryByRole("tab", { name: "التصنيفات" })).toBeNull();
    expect(screen.queryByRole("tab", { name: "حركات المخزون" })).toBeNull();

    expect(await screen.findByText("منتج للبيع")).toBeTruthy();
    expect(screen.queryByText("التكلفة")).toBeNull();
    expect(screen.queryByRole("button", { name: "تعديل" })).toBeNull();
    expect(screen.queryByRole("button", { name: "إضافة منتج" })).toBeNull();
    noOwnerPrompt();
  });

  it("مستخدم بصلاحية التعديل يرى قائمة التعديل وعمود التكلفة", async () => {
    const user = userEvent.setup();
    renderPage(
      [
        "page.inventory",
        "tab.inventory.products",
        "action.sale.create",
        "action.product.manage",
        "view.cost",
      ],
      false,
    );

    expect(
      await screen.findByRole("button", { name: "إضافة منتج" }),
    ).toBeTruthy();
    expect(screen.getByRole("columnheader", { name: "التكلفة" })).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "خيارات منتج للبيع" }));
    expect(screen.getByRole("menuitem", { name: /تعديل/ })).toBeTruthy();
    noOwnerPrompt();
  });

  it("المالك يرى كل التبويبات وأزرار الإدارة", async () => {
    renderPage([], true);

    expect(screen.getByRole("tab", { name: "المنتجات" })).toBeTruthy();
    expect(screen.getByRole("tab", { name: "الهواتف" })).toBeTruthy();
    expect(screen.getByRole("tab", { name: "التصنيفات" })).toBeTruthy();
    expect(screen.getByRole("tab", { name: "حركات المخزون" })).toBeTruthy();
    expect(
      await screen.findByRole("button", { name: "إضافة منتج" }),
    ).toBeTruthy();
    expect(screen.getByText("التكلفة")).toBeTruthy();
    noOwnerPrompt();
  });

  it("الكاشير يرى سعر بيع الهاتف فقط بلا إضافة أو تعديل سعر", async () => {
    const user = userEvent.setup();
    renderPage(
      [
        "page.inventory",
        "tab.inventory.products",
        "tab.inventory.phones",
        "page.sales",
        "action.sale.create",
      ],
      false,
      "phones",
    );

    expect(await screen.findByText("ايفون 15")).toBeTruthy();
    expect(screen.queryByText("سعر الشراء")).toBeNull();
    expect(screen.queryByText(/الحد الأدنى/)).toBeNull();
    expect(
      screen.queryByRole("button", { name: /إضافة هاتف/ }),
    ).toBeNull();
    await user.click(screen.getByRole("row", { name: /ايفون 15/ }));
    expect(screen.getByRole("dialog", { name: /ايفون 15/ })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "تحديث السعر" })).toBeNull();
    noOwnerPrompt();
  });

  it("مستخدم بصلاحية الهواتف يرى زر الإضافة وسعر الشراء", async () => {
    renderPage(
      [
        "page.inventory",
        "tab.inventory.phones",
        "action.phone.manage",
        "view.cost",
      ],
      false,
      "phones",
    );

    expect(
      await screen.findByRole("button", { name: /إضافة هاتف/ }),
    ).toBeTruthy();
    expect(screen.getByRole("columnheader", { name: "التكلفة" })).toBeTruthy();
    expect(screen.getByText("قيمة الشراء للمتاح")).toBeTruthy();
    noOwnerPrompt();
  });
});
