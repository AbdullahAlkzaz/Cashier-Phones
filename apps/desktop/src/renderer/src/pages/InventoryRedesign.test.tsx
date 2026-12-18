// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { PermissionsProvider } from "../lib/usePermissions";
import { InventoryPage } from "./InventoryPage";

const apiMock = vi.hoisted(() => vi.fn());
const blobMock = vi.hoisted(() => vi.fn());

vi.mock("../lib/api", () => ({
  api: (...args: unknown[]) => apiMock(...args),
  apiBlob: (...args: unknown[]) => blobMock(...args),
  apiMultipart: (...args: unknown[]) => apiMock(...args),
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

const summary = {
  active_products: 3,
  low_stock_products: 1,
  out_of_stock_products: 1,
  stock_value: 19000,
  phones_total: 3,
  phones_available: 2,
  phones_available_cost: 21000,
  phones_sold_this_month: 1,
  month: "2026-11",
};

const products = [
  {
    id: 1,
    name: "شاحن سليم",
    sku: "CH-1",
    barcode: null,
    type: "accessory",
    category_id: 1,
    category_name: "إكسسوارات",
    cost_price: 10000,
    sale_price: 15000,
    min_qty: 2,
    current_qty: 5,
    stock_status: "in",
    margin_percent: 50,
    is_active: 1,
    thumb_path: null,
  },
  {
    id: 2,
    name: "بطارية رخيصة",
    sku: "BAT-2",
    barcode: null,
    type: "accessory",
    category_id: 1,
    category_name: "إكسسوارات",
    cost_price: 8000,
    sale_price: 6000,
    min_qty: 2,
    current_qty: 1,
    stock_status: "low",
    margin_percent: -25,
    is_active: 1,
    thumb_path: null,
  },
  {
    id: 3,
    name: "كابل نفد",
    sku: "CAB-3",
    barcode: null,
    type: "accessory",
    category_id: null,
    category_name: null,
    cost_price: 5000,
    sale_price: 7000,
    min_qty: 1,
    current_qty: 0,
    stock_status: "out",
    margin_percent: 40,
    is_active: 1,
    thumb_path: null,
  },
];

const phones = [
  {
    id: 9,
    brand: "ايفون",
    model: "15",
    storage: "128GB",
    color: "أسود",
    imei: "490154203237518",
    imei2: "490154203237519",
    serial: "SN-9",
    cost_price: 10000,
    sale_price: 20000,
    min_sale_price: 15000,
    condition: "used",
    condition_notes: "البطارية 80%",
    status: "in_stock",
    image_count: 3,
    supplier_name: "شلبي سليم",
    days_in_stock: 12,
  },
];

function renderPage(permissions: string[], tab: string) {
  localStorage.setItem("inventory.tab", tab);
  return render(
    <PermissionsProvider permissions={permissions} isOwner={false}>
      <InventoryPage />
    </PermissionsProvider>,
  );
}

const full = [
  "page.inventory",
  "tab.inventory.products",
  "tab.inventory.phones",
  "tab.inventory.categories",
  "action.product.manage",
  "view.cost",
];

beforeEach(() => {
  apiMock.mockReset();
  blobMock.mockReset().mockRejectedValue(new Error("no image"));
  apiMock.mockImplementation((path: string) => {
    const url = String(path);
    if (url.startsWith("/products?")) {
      const query = new URL(url, "http://local");
      const stock = query.searchParams.get("stock");
      const active = query.searchParams.get("active");
      let items = products;
      if (stock === "low") items = items.filter((p) => p.stock_status === "low");
      if (stock === "out") items = items.filter((p) => p.stock_status === "out");
      if (active) items = items.filter((p) => String(p.is_active) === active);
      return Promise.resolve({ items, page: 1, page_size: 12, total: items.length });
    }
    if (url === "/inventory/summary") return Promise.resolve(summary);
    if (url === "/categories")
      return Promise.resolve([
        { id: 1, name: "إكسسوارات", is_active: 1, product_count: 2 },
      ]);
    if (url.startsWith("/phones?")) return Promise.resolve({ items: phones, total: 1 });
    if (url.endsWith("/images")) return Promise.resolve([{ id: 1 }, { id: 2 }, { id: 3 }]);
    return Promise.resolve({});
  });
});

afterEach(() => {
  cleanup();
  localStorage.clear();
  vi.restoreAllMocks();
});

describe("إعادة تصميم المخزون", () => {
  it("يعرض شارات الرصيد وينبه على البيع أقل من التكلفة", async () => {
    renderPage(full, "products");
    expect(await screen.findByText("شاحن سليم")).toBeTruthy();

    const good = screen.getByRole("row", { name: /شاحن سليم/ });
    const low = screen.getByRole("row", { name: /بطارية رخيصة/ });
    const out = screen.getByRole("row", { name: /كابل نفد/ });
    expect(within(good).getByText("متاح").className).toContain("emerald");
    expect(within(low).getByText("منخفض").className).toContain("amber");
    expect(within(out).getByText("نفد").className).toContain("red");
    expect(within(low).getByText("سعر البيع أقل من التكلفة")).toBeTruthy();
    expect(within(low).getByText(/-25%/)).toBeTruthy();
    expect(screen.queryByRole("columnheader", { name: "الباركود" })).toBeNull();
  });

  it("يخفي عمودي التكلفة والهامش بلا صلاحية view.cost", async () => {
    renderPage(["page.inventory", "tab.inventory.products", "action.sale.create"], "products");
    expect(await screen.findByText("شاحن سليم")).toBeTruthy();
    expect(screen.queryByRole("columnheader", { name: "التكلفة" })).toBeNull();
    expect(screen.queryByRole("columnheader", { name: /هامش الربح/ })).toBeNull();
    expect(screen.queryByText("سعر البيع أقل من التكلفة")).toBeNull();
    expect(screen.getByRole("columnheader", { name: "سعر البيع" })).toBeTruthy();
  });

  it("يفتح قائمة ⋯ ويطلب تأكيداً قبل التعطيل", async () => {
    const user = userEvent.setup();
    const confirm = vi.spyOn(window, "confirm").mockReturnValue(false);
    renderPage(full, "products");
    expect(await screen.findByText("شاحن سليم")).toBeTruthy();

    await user.click(screen.getByRole("button", { name: "خيارات شاحن سليم" }));
    await user.click(screen.getByRole("menuitem", { name: "تعطيل" }));
    expect(confirm).toHaveBeenCalledWith("هل تريد تعطيل هذا المنتج؟");
  });

  it("يبدأ بفلتر متاح ويفتح Drawer تفاصيل الهاتف عند الضغط على الصف", async () => {
    const user = userEvent.setup();
    renderPage(full, "phones");
    expect(await screen.findByText(/ايفون 15/)).toBeTruthy();

    const availability = screen.getByRole("combobox", { name: "حالة التوفر" }) as HTMLSelectElement;
    expect(availability.value).toBe("in_stock");
    await waitFor(() =>
      expect(
        apiMock.mock.calls.some(([path]) => String(path).includes("status=in_stock")),
      ).toBe(true),
    );
    expect(screen.queryByRole("button", { name: /تفاصيل الهاتف/ })).toBeNull();
    expect(screen.getByText("+2")).toBeTruthy();

    await user.click(screen.getByRole("row", { name: /ايفون 15/ }));
    const dialog = screen.getByRole("dialog", { name: /ايفون 15/ });
    expect(within(dialog).getByText(/490154203237519.*SN-9/)).toBeTruthy();
    expect(within(dialog).getByText("شلبي سليم")).toBeTruthy();
    expect(within(dialog).getByText("12")).toBeTruthy();
  });

  it("التصنيفات لا تعرض عمود متاح للبيع ولا صف هواتف", async () => {
    renderPage(full, "categories");
    expect(await screen.findByText("إكسسوارات")).toBeTruthy();
    expect(screen.queryByRole("columnheader", { name: "متاح للبيع" })).toBeNull();
    expect(
      within(screen.getByRole("table")).queryByRole("row", { name: /هواتف/ }),
    ).toBeNull();
  });

  it("بطاقات الإحصاء قابلة للضغط وتطبق نفس فلتر المخزون مع إظهار المحدد", async () => {
    const user = userEvent.setup();
    renderPage(full, "products");
    expect(await screen.findByText("شاحن سليم")).toBeTruthy();

    const lowCard = screen.getByRole("button", { name: /منخفض المخزون/ });
    const outCard = screen.getByRole("button", { name: /نفد المخزون/ });
    expect(lowCard.getAttribute("aria-pressed")).toBe("false");
    expect(outCard.getAttribute("aria-pressed")).toBe("false");

    await user.click(lowCard);
    expect(lowCard.getAttribute("aria-pressed")).toBe("true");
    expect(screen.getByRole("button", { name: "منخفض" }).getAttribute("aria-pressed")).toBe("true");
    await waitFor(() =>
      expect(
        apiMock.mock.calls.some(([p]) => String(p).includes("/products?") && String(p).includes("stock=low")),
      ).toBe(true),
    );

    await user.click(outCard);
    expect(outCard.getAttribute("aria-pressed")).toBe("true");
    expect(lowCard.getAttribute("aria-pressed")).toBe("false");
    expect(screen.getByRole("button", { name: "نفد" }).getAttribute("aria-pressed")).toBe("true");
  });

  it("تعيد بطاقتي منخفض/نفد للون المحايد عندما تكون القيمة صفر", async () => {
    apiMock.mockImplementation((path: string) => {
      const url = String(path);
      if (url.startsWith("/products?")) {
        return Promise.resolve({ items: products, page: 1, page_size: 12, total: products.length });
      }
      if (url === "/inventory/summary")
        return Promise.resolve({ ...summary, low_stock_products: 0, out_of_stock_products: 0 });
      if (url === "/categories")
        return Promise.resolve([{ id: 1, name: "إكسسوارات", is_active: 1, product_count: 2 }]);
      return Promise.resolve({});
    });
    renderPage(full, "products");
    expect(await screen.findByText("شاحن سليم")).toBeTruthy();

    const lowCard = screen.getByRole("button", { name: /منخفض المخزون/ });
    const outCard = screen.getByRole("button", { name: /نفد المخزون/ });
    expect(lowCard.className).toContain("border-slate-200");
    expect(outCard.className).toContain("border-slate-200");
    expect(lowCard.className).not.toContain("amber");
    expect(outCard.className).not.toMatch(/bg-red-50|border-red-200/);
  });

  it("يختصر الأرقام الكبيرة في كروت الملخص ويُبقي الصغيرة كاملة", async () => {
    apiMock.mockImplementation((path: string) => {
      const url = String(path);
      if (url.startsWith("/products?")) return Promise.resolve({ items: products, page: 1, page_size: 12, total: products.length });
      if (url === "/inventory/summary") return Promise.resolve({
        active_products: 10007,
        low_stock_products: 113,
        out_of_stock_products: 1500000,
        stock_value: 16978117220,
        phones_total: 0, phones_available: 0, phones_available_cost: 0, phones_sold_this_month: 0, month: "2026-12",
      });
      if (url === "/categories") return Promise.resolve([{ id: 1, name: "إكسسوارات", is_active: 1, product_count: 2 }]);
      if (url.startsWith("/phones?")) return Promise.resolve({ items: phones, total: 1 });
      if (url.endsWith("/images")) return Promise.resolve([{ id: 1 }, { id: 2 }, { id: 3 }]);
      return Promise.resolve({});
    });
    renderPage(full, "products");

    const active = await screen.findByText("10,007");
    expect(active).toBeTruthy();
    expect(screen.getByText("113")).toBeTruthy();
    expect(screen.getByText("1.5 مليون")).toBeTruthy();
    // stock value card compacted (Money)
    expect(screen.getByText("169.8 مليون")).toBeTruthy();
    expect(screen.getByTitle("169,781,172.20 ج.م")).toBeTruthy();

    // compact number uses same big-number styling (not small/gray)
    const activeBdi = active.closest("bdi");
    expect(activeBdi).not.toBeNull();
    const valueP = activeBdi!.closest("p");
    expect(valueP?.className).toContain("text-2xl");
    expect(valueP?.className).toContain("font-bold");
    expect(valueP?.className).not.toContain("text-sm");
  });
});
