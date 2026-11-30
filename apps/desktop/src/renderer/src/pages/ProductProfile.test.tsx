// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { PermissionsProvider } from "../lib/usePermissions";
import { ProductProfile } from "./ProductProfile";

const apiMock = vi.hoisted(() => vi.fn());

vi.mock("../lib/api", () => ({
  api: (...args: unknown[]) => apiMock(...args),
  ApiRequestError: class ApiRequestError extends Error {
    messageAr: string;
    constructor(status: number, code: string, messageAr: string) {
      super(code);
      this.messageAr = messageAr;
    }
  },
}));

const fullProfile = {
  product: {
    id: 7,
    name: "شاحن سريع",
    type: "accessory",
    category_name: "إكسسوارات",
    cost_price: 8000,
    sale_price: 12000,
    min_qty: 0,
    is_active: 1,
  },
  balance: 5,
  movements: [
    {
      id: 1,
      qty_change: 2,
      reason: "purchase",
      unit_cost: 8000,
      at: "2024-01-01",
      invoice_number: 1,
      original_invoice_number: null as number | null,
      balance_after: 5,
    },
  ],
  movements_total: 1,
  movements_page: 1,
  movements_page_size: 20,
  purchases: [
    {
      id: 1,
      number: 1,
      invoice_date: "2024-01-01",
      status: "paid",
      qty: 2,
      unit_cost: 8000,
      supplier_name: "مورد الشاحن",
    },
  ],
  sales: [
    {
      id: 1,
      number: 1,
      invoice_date: "2024-01-05",
      status: "paid",
      qty: 1,
      unit_price: 12000,
      unit_cost: 8000,
    },
  ],
  price_changes: [
    {
      id: 1,
      at: "2024-01-02",
      action: "product.price_set",
      before: null,
      after: { sale_price: 12000, cost_price: 8000 },
    },
  ],
};

const emptyProfile = {
  ...fullProfile,
  balance: 0,
  movements: [],
  purchases: [],
  sales: [],
  price_changes: [],
};

let profileForTest: typeof fullProfile;

function renderPage(permissions: string[]) {
  return render(
    <PermissionsProvider permissions={permissions} isOwner={false}>
      <ProductProfile id={7} onBack={vi.fn()} />
    </PermissionsProvider>,
  );
}

beforeEach(() => {
  apiMock.mockReset();
  apiMock.mockImplementation(async (url: string) => {
    if (url.startsWith("/products/7/profile")) return profileForTest;
    if (url === "/categories") return [];
    return {};
  });
  profileForTest = fullProfile;
});

afterEach(cleanup);

describe("product profile charts", () => {
  it("يستخدم رسم الأسعار الثلاثة مع الملخص والفترة من بيانات المنتج الحالية", async () => {
    renderPage(["view.cost"]);
    expect(await screen.findByText("رحلة الأسعار")).toBeTruthy();

    expect(screen.getByText("الرصيد الحالي")).toBeTruthy();
    expect(screen.getByText("التكلفة الحالية")).toBeTruthy();
    expect(screen.getByText("سعر البيع الحالي")).toBeTruthy();
    expect(screen.getByText("إجمالي المباع")).toBeTruthy();
    expect(screen.getByText("أعلى سعر")).toBeTruthy();
    expect(screen.getByText("أقل سعر")).toBeTruthy();
    expect(screen.getByText("آخر سعر")).toBeTruthy();
    expect(screen.getByText("سعر الشراء في كل فاتورة")).toBeTruthy();
    expect(screen.getByText("سعر البيع المعروض")).toBeTruthy();
    expect(screen.getByText("سعر البيع الفعلي")).toBeTruthy();
    expect(screen.getByRole("img", { name: "رسم خطي لـ 3 سلاسل" })).toBeTruthy();

    const week = screen.getByRole("button", { name: "أسبوع" });
    fireEvent.click(week);
    expect(week.getAttribute("aria-pressed")).toBe("true");
    expect(screen.getByText("رحلة الأسعار")).toBeTruthy();
  });

  it("يكتب عمود الفاتورة نوع كل حركة ويظهر فاتورة المرتجع الأصلية", async () => {
    profileForTest = {
      ...fullProfile,
      movements: [
        { id: 1, qty_change: 2, reason: "purchase", unit_cost: 8000, at: "2024-01-01", invoice_number: 11, original_invoice_number: null, balance_after: 2 },
        { id: 2, qty_change: -1, reason: "sale", unit_cost: 8000, at: "2024-01-02", invoice_number: 12, original_invoice_number: null, balance_after: 1 },
        { id: 3, qty_change: 1, reason: "sale_return", unit_cost: 8000, at: "2024-01-03", invoice_number: 3, original_invoice_number: 12, balance_after: 2 },
        { id: 4, qty_change: -1, reason: "purchase_return", unit_cost: 8000, at: "2024-01-04", invoice_number: 4, original_invoice_number: 11, balance_after: 1 },
      ],
    };
    renderPage(["view.cost"]);
    expect(await screen.findByText("شراء #11")).toBeTruthy();
    expect(screen.getByText("بيع #12")).toBeTruthy();
    expect(screen.getByText("مرتجع بيع #3")).toBeTruthy();
    expect(screen.getByText("مرتجع شراء #4")).toBeTruthy();
    expect(screen.getAllByText("من فاتورة")).toHaveLength(2);
  });

  it("يخفي التكلفة وكل ما يخص الشراء بلا صلاحية view.cost", async () => {
    renderPage(["page.inventory"]);
    expect(await screen.findByText("رحلة الأسعار")).toBeTruthy();

    expect(screen.queryByText("التكلفة الحالية")).toBeNull();
    expect(screen.queryByText("سعر الشراء في كل فاتورة")).toBeNull();
    expect(screen.queryByRole("tab", { name: "المشتريات" })).toBeNull();
    expect(screen.queryByText("تكلفة الوحدة")).toBeNull();
    expect(screen.queryByText("التكلفة")).toBeNull();
    expect(screen.queryByText("هامش الربح")).toBeNull();
    expect(screen.queryByTestId("negative-margin")).toBeNull();
    expect(screen.getByRole("img", { name: "رسم خطي لـ 2 سلاسل" })).toBeTruthy();

    fireEvent.click(screen.getByRole("tab", { name: "المبيعات" }));
    expect(screen.queryByText("التكلفة وقتها")).toBeNull();
    expect(screen.queryByText("ربح الوحدة")).toBeNull();
  });

  it("يعرض حالة فارغة مفهومة عند غياب نقاط الأسعار", async () => {
    profileForTest = emptyProfile;
    renderPage(["view.cost"]);
    expect(
      await screen.findByText("لا توجد نقاط كافية لرحلة الأسعار في هذه الفترة بعد"),
    ).toBeTruthy();
    expect(screen.getByText("لا توجد تغييرات كافية للرسم")).toBeTruthy();
  });

  it("يُظهر الهامش بالأحمر عند بيع المنتج بأقل من التكلفة", async () => {
    profileForTest = {
      ...fullProfile,
      product: { ...fullProfile.product, cost_price: 13000, sale_price: 12000 },
    };
    renderPage(["view.cost"]);
    expect(await screen.findByTestId("negative-margin")).toBeTruthy();
    expect(screen.getByTestId("negative-margin").className).toContain("text-red-600");
  });

  it("يعرض شارة المخزون حسب الرصيد والحد الأدنى", async () => {
    profileForTest = {
      ...fullProfile,
      balance: 0,
      product: { ...fullProfile.product, min_qty: 2 },
    };
    renderPage(["view.cost"]);
    const badge = await screen.findByTestId("stock-badge");
    expect(badge.textContent).toBe("نفد");
    expect(badge.className).toContain("bg-red-50");
  });

  it("يخفي التكلفة والهامش بلا صلاحية view.cost حتى مع هامش سالب", async () => {
    profileForTest = {
      ...fullProfile,
      product: { ...fullProfile.product, cost_price: 13000, sale_price: 12000 },
    };
    renderPage(["page.inventory"]);
    expect(await screen.findByText("رحلة الأسعار")).toBeTruthy();
    expect(screen.queryByText("التكلفة الحالية")).toBeNull();
    expect(screen.queryByText("هامش الربح")).toBeNull();
    expect(screen.queryByTestId("negative-margin")).toBeNull();
  });

  it("يعرض قائمة ⋯ ويطلب تأكيدًا قبل تعطيل المنتج", async () => {
    renderPage(["action.product.manage"]);
    expect(await screen.findByText("شاحن سريع")).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "خيارات شاحن سريع" }));
    fireEvent.click(screen.getByRole("menuitem", { name: "تعطيل" }));
    expect(screen.getByText("تعطيل المنتج: شاحن سريع")).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "تأكيد التعطيل" }));
    await vi.waitFor(() => {
      expect(apiMock).toHaveBeenCalledWith("/products/7/deactivate", { method: "POST" });
    });
  });
});
