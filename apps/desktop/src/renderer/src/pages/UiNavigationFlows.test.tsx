// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { SuppliersPage } from "./SuppliersPage";
import { PurchasesPage } from "./PurchasesPage";
import { InventoryPage } from "./InventoryPage";

const apiMock = vi.hoisted(() => vi.fn());
vi.mock("../lib/api", () => ({
  api: (...args: unknown[]) => apiMock(...args),
  apiParsed: (...args: unknown[]) => apiMock(...args),
  apiBlob: vi.fn(),
  apiMultipart: vi.fn(),
  apiMultipartList: vi.fn(),
  apiUploadFile: vi.fn(),
  ApiRequestError: class ApiRequestError extends Error {
    messageAr: string;
    constructor(_s: number, _c: string, messageAr: string) { super(messageAr); this.messageAr = messageAr; }
  },
}));
vi.mock("../components/Toast", () => ({ useToast: () => ({ toast: vi.fn() }) }));

const supplier = {
  id: 5,
  name: "مورد التجربة",
  phone: "01000000000",
  address: "القاهرة",
  business: "جوالات",
  categories: "phones",
  balance: 1000,
  is_active: 1,
  created_at: "2026-11-01T10:00:00Z",
};
const product = {
  id: 3,
  name: "شاحن تجريبي",
  sku: "CH-1",
  barcode: null,
  type: "accessory",
  category_id: null,
  category_name: null,
  cost_price: 1000,
  sale_price: 2000,
  min_qty: 2,
  current_qty: 5,
  stock_status: "in",
  margin_percent: 50,
  is_active: 1,
  image_path: null,
  thumb_path: null,
};
const profile = {
  product,
  balance: 5,
  movements: [],
  purchases: [],
  sales: [],
  price_changes: [],
};
const purchase = {
  id: 9,
  number: 55,
  kind: "products",
  invoice_date: "2026-11-29",
  subtotal: 5000,
  tax: 0,
  total: 5000,
  status: "posted",
  supplier_name: "مورد التجربة",
  supplier_id: 5,
  paid: 5000,
  remaining: 0,
  payment_status: "paid",
  items: [],
};

beforeEach(() => {
  Element.prototype.scrollIntoView = vi.fn();
  localStorage.clear();
  apiMock.mockReset();
  apiMock.mockImplementation(async (path: string) => {
    const u = String(path);
    if (u.startsWith("/suppliers?")) return [supplier];
    if (u === "/suppliers") return [supplier];
    if (u.startsWith("/suppliers/5/statement")) return {
      supplier: { id: 5, name: supplier.name },
      invoices: [],
      total_remaining: 0,
      lines: [],
      cards: { purchases: 0, returns: 0, paid: 0, remaining: 0 },
    };
    if (u.startsWith("/suppliers/5/summary")) return {
      supplier: { id: 5, name: supplier.name },
      stats: { invoice_count: 0, void_count: 0, total_purchases: 0, first_invoice_date: null, last_invoice_date: null },
    };
    if (u.startsWith("/suppliers/5/purchases")) return { items: [], page: 1, page_size: 10, total: 0 };
    if (u.startsWith("/suppliers/5/top-products")) return [];
    if (u.startsWith("/suppliers/5/phones")) return { items: [], page: 1, page_size: 10, total: 0 };
    if (u === "/suppliers/5/schedule") return [];
    if (u.startsWith("/suppliers/schedule/overdue-alert")) return null;
    if (u === "/purchases/summary") return { month_purchases: 0, month_invoice_count: 0, month_returns: 0, payable: 0, overdue_count: 0, overdue_amount: 0 };
    if (u.startsWith("/purchases?")) return { items: [purchase], page: 1, page_size: 10, total: 1 };
    if (u === "/purchases/9") return purchase;
    if (u === "/purchases/9/attachments") return [];
    if (u.startsWith("/purchase-returns?")) return { items: [], page: 1, page_size: 10, total: 0 };
    if (u === "/categories") return [];
    if (u === "/inventory/summary") return { products: 1, phones: 0, low_stock: 0 };
    if (u.startsWith("/products?")) return { items: [product], page: 1, page_size: 12, total: 1 };
    if (u.startsWith("/products/3/profile")) return profile;
    if (u.startsWith("/phones?")) return { items: [], page: 1, page_size: 12, total: 0 };
    if (u.startsWith("/inventory/ledger")) return { items: [] };
    return {};
  });
});
afterEach(cleanup);

describe("رحلات التنقّل بين الواجهة الجديدة فقط", () => {
  it("الموردون: قائمة → تفاصيل → رجوع دون واجهة قديمة", async () => {
    render(<SuppliersPage />);
    expect(await screen.findByTestId("suppliers-list")).toBeTruthy();
    fireEvent.click(await screen.findByRole("button", { name: "مورد التجربة" }));
    expect(await screen.findByTestId("supplier-details")).toBeTruthy();
    fireEvent.click(within(screen.getByTestId("supplier-details")).getByRole("button", { name: "رجوع للموردين" }));
    expect(await screen.findByTestId("suppliers-list")).toBeTruthy();
    expect(screen.queryByTestId("supplier-details")).toBeNull();
  });

  it("المشتريات: قائمة → تفاصيل → إغلاق، وتبويب المرتجعات يعرض القائمة الجديدة", async () => {
    render(<PurchasesPage />);
    expect(await screen.findByTestId("purchases-view")).toBeTruthy();
    fireEvent.click(await screen.findByText("#55"));
    const details = await screen.findByTestId("purchase-details");
    fireEvent.click(within(details).getByRole("button", { name: "إغلاق" }));
    expect(screen.queryByTestId("purchase-details")).toBeNull();
    fireEvent.click(screen.getByRole("tab", { name: "مرتجعات الشراء" }));
    expect(await screen.findByTestId("returns-list")).toBeTruthy();
    fireEvent.click(screen.getByRole("tab", { name: "الفواتير" }));
    expect(await screen.findByTestId("purchases-view")).toBeTruthy();
  });

  it("المخزون: قائمة → ملف المنتج → رجوع، ثم الهواتف → محرر → إلغاء", async () => {
    render(<InventoryPage />);
    expect(await screen.findByTestId("inventory-view")).toBeTruthy();
    const row = (await screen.findByText("شاحن تجريبي")).closest("tr")!;
    fireEvent.click(within(row).getByText("شاحن تجريبي"));
    expect(await screen.findByTestId("product-profile")).toBeTruthy();
    fireEvent.click(within(screen.getByTestId("product-profile")).getByRole("button", { name: "رجوع" }));
    await waitFor(() => expect(screen.queryByTestId("product-profile")).toBeNull());
    expect(screen.getByTestId("inventory-view")).toBeTruthy();

    fireEvent.click(screen.getByRole("tab", { name: "الهواتف" }));
    const phones = await screen.findByTestId("phones-panel");
    fireEvent.click(screen.getByRole("button", { name: /إضافة هاتف/ }));
    const editor = await screen.findByTestId("phones-editor");
    fireEvent.click(within(editor).getByRole("button", { name: "إلغاء" }));
    expect(screen.queryByTestId("phones-editor")).toBeNull();
    expect(await screen.findByTestId("phones-panel")).toBeTruthy();
  });

  it("المخزون: تبويب الحركات يبقى داخل الواجهة الجديدة", async () => {
    render(<InventoryPage />);
    fireEvent.click(await screen.findByRole("tab", { name: "حركات المخزون" }));
    expect(await screen.findByTestId("movements-panel")).toBeTruthy();
    expect(screen.getByTestId("inventory-view")).toBeTruthy();
  });
});
