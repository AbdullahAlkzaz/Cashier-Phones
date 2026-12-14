// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { PermissionsProvider } from "../lib/usePermissions";
import { SalesDashboard } from "./SalesDashboard";

const apiMock = vi.hoisted(() => vi.fn());
vi.mock("../lib/api", () => ({
  api: (...args: unknown[]) => apiMock(...args),
  ApiRequestError: class ApiRequestError extends Error {
    messageAr: string;
    constructor(_s: number, _c: string, messageAr: string) { super(messageAr); this.messageAr = messageAr; }
  },
}));
vi.mock("../components/Toast", () => ({ useToast: () => ({ toast: vi.fn() }) }));

const ownerPermissions = ["page.sales", "tab.sales.list", "tab.sales.new", "tab.sales.returns", "action.sale.return", "action.print.sale", "view.cost"];
const staffPermissions = ["page.sales", "tab.sales.list", "tab.sales.new", "tab.sales.returns", "action.sale.return"];
const summary = { day_sales: 15000, day_count: 2, month_sales: 450000, month_profit: 90000, month_returns: 5000, customer_due: 20000 };
const sale = {
  id: 1, number: 42, invoice_date: "2026-11-29", created_at: "2026-11-29T10:30:00Z",
  sale_kind: "mixed", item_count: 3, customer_name: "أحمد", customer_phone: "01012345678",
  total: 25000, returned_total: 2000, return_status: "partial", payment_methods: "shop:10000,instapay:5000",
  seller_name: "كاشير 1", seller_id: 3, remaining: 9000, payment_status: "partial", profit: 8000, status: "posted",
};
const returnedSale = {
  id: 2, number: 43, invoice_date: "2026-11-29", created_at: "2026-11-29T11:00:00Z",
  sale_kind: "phones", item_count: 1, customer_name: null, customer_phone: null,
  total: 90000, returned_total: 90000, return_status: "full", payment_methods: "",
  seller_name: "كاشير 2", seller_id: 4, remaining: 0, payment_status: "unpaid", profit: 30000, status: "posted",
};
const ret = { id: 1, number: 7, invoice_number: 42, return_date: "2026-11-29", total_refund: 2000, refund_methods: "shop:2000", recorded_by: "كاشير 1", reason: "عيب", customer_name: "أحمد" };
const detail = {
  ...sale,
  subtotal: 26000,
  tax: 0,
  paid: 16000,
  remaining: 9000,
  payment_status: "partial",
  items: [
    { id: 11, phone_id: null, product_name: "شاحن", qty: 2, unit_price: 5000, line_total: 10000, imei: null },
    { id: 12, phone_id: 5, phone_brand: "سامسونج", phone_model: "A54", qty: 1, unit_price: 15000, line_total: 15000, imei: "490154203237518" },
  ],
  payments: [
    { account: "shop", name: "خزنة المحل", type: "cash", amount: 10000 },
    { account: "instapay", name: "إنستاباي", type: "instapay", amount: 6000 },
  ],
  returns: [{ id: 1, number: 7, return_date: "2026-11-29", total_refund: 2000 }],
};
const paidDetail = { ...detail, id: 2, number: 43, paid: 90000, remaining: 0, payment_status: "paid", return_status: "full", returns: [] };
const returnable = { invoice_id: 1, number: 42, items: [{ id: 11, name: "شاحن", qty: 2, returnable_qty: 1, unit_price: 5000, unit_cost: 3000 }] };

function renderPage(isOwner = true) {
  return render(
    <PermissionsProvider permissions={isOwner ? ownerPermissions : staffPermissions} isOwner={isOwner}>
      <SalesDashboard />
    </PermissionsProvider>,
  );
}

beforeEach(() => {
  apiMock.mockReset();
  apiMock.mockImplementation(async (url: string) => {
    const u = String(url);
    if (u.startsWith("/sales/dashboard/summary")) return summary;
    if (u.startsWith("/sales/dashboard/returns")) return { items: [ret], page: 1, page_size: 10, total: 1 };
    if (u.startsWith("/sales/dashboard/sellers")) return [{ id: 3, name: "كاشير 1" }, { id: 4, name: "كاشير 2" }];
    if (u.startsWith("/sales/dashboard/filters")) return {
      payment_methods: [
        { code: "shop", name: "خزنة المحل", type: "cash" },
        { code: "instapay_7", name: "إنستاباي", type: "instapay" },
      ],
      categories: [{ id: 3, name: "إكسسوارات", is_active: 1 }],
    };
    if (u.startsWith("/sales/dashboard")) return { items: [sale, returnedSale], page: 1, page_size: 10, total: 2 };
    if (u === "/sales/1") return detail;
    if (u === "/sales/2") return paidDetail;
    if (u === "/sales/1/returnable") return returnable;
    if (u.startsWith("/search")) {
      const query = new URL(u, "http://local");
      const types = query.searchParams.get("types") || "";
      if (types.includes("phone")) {
        const items = [
          { type: "phone", id: 1, title: "شاحن", route: "inventory", data: { id: 1, brand: "شاحن", model: "", sale_price: 1000, status: "in_stock" } },
          { type: "phone", id: 2, title: "شاحن مباع", route: "inventory", data: { id: 2, brand: "شاحن مباع", model: "", sale_price: 1000, status: "sold" } },
          { type: "phone", id: 3, title: "شاحن تالف", route: "inventory", data: { id: 3, brand: "شاحن تالف", model: "", sale_price: 1000, status: "damaged" } },
        ];
        return { query: "شاحن", normalized: "شاحن", groups: { phone: items }, items, total: items.length };
      }
      const items = [
        { type: "product", id: 1, title: "شاحن", route: "inventory", data: { id: 1, name: "شاحن", current_qty: 5, sale_price: 1000, is_active: 1 } },
      ];
      return { query: "شاحن", normalized: "شاحن", groups: { product: items }, items, total: items.length };
    }
    if (u.startsWith("/products")) return {
      items: [{ id: 1, name: "شاحن", current_qty: 5, sale_price: 1000 }],
      page: 1, page_size: 20, total: 1,
    };
    if (u.startsWith("/customers")) return { items: [], page: 1, page_size: 20, total: 0 };
    return {};
  });
});
afterEach(cleanup);

describe("صفحة فواتير المبيعات الجديدة", () => {
  it("البطاقات والتبويبات والأعمدة والشارات", async () => {
    renderPage();
    expect(await screen.findByText("مبيعات اليوم")).toBeTruthy();
    expect(screen.getByText("مبيعات الشهر")).toBeTruthy();
    expect(screen.getByText("ربح الشهر")).toBeTruthy();
    expect(screen.getByText("مرتجعات الشهر")).toBeTruthy();
    expect(screen.getByText("مستحق على العملاء")).toBeTruthy();
    expect(screen.getByRole("button", { name: "فاتورة بيع جديدة" })).toBeTruthy();
    expect(screen.getByRole("tab", { name: "الفواتير" })).toBeTruthy();
    expect(screen.getByRole("tab", { name: "المرتجعات" })).toBeTruthy();
    const row = (await screen.findByText("#42")).closest("tr");
    expect(row?.textContent).toContain("29 نوفمبر");
    expect(row?.textContent).toContain("أحمد");
    expect(row?.textContent).toContain("مختلط");
    expect(row?.textContent).toContain("3");
    expect(row?.textContent).toContain("نقدي");
    expect(row?.textContent).toContain("إنستاباي");
    expect(row?.textContent).toContain("كاشير 1");
    expect(row?.textContent).toContain("مرتجع جزئي");
    expect(await screen.findByText("مرتجع كلي")).toBeTruthy();
  });

  it("باقي يظهر فقط إذا كان أكبر من صفر، بالبرتقالي", async () => {
    renderPage();
    await screen.findByText("#42");
    const row42 = screen.getByText("#42").closest("tr")!;
    expect(row42.textContent).toContain("باقي 90");
    const due = Array.from(row42.querySelectorAll("span")).find((s) => s.textContent?.startsWith("باقي"));
    expect(due?.className).toContain("text-amber-700");
    const paidRow = screen.getByText("#43").closest("tr");
    expect(paidRow?.textContent).not.toContain("باقي");
  });

  it("فلتر الحالة يرسل payment_status ويعيد الترقيم للصفحة الأولى", async () => {
    renderPage();
    await screen.findByText("#42");
    const statusSelect = screen.getByLabelText("الحالة") as HTMLSelectElement;
    expect(Array.from(statusSelect.options).map((o) => o.textContent)).toEqual(["الكل", "مسدد", "جزئي", "آجل"]);
    fireEvent.change(statusSelect, { target: { value: "partial" } });
    await waitFor(() => expect(apiMock.mock.calls.some(([url]) => String(url).includes("payment_status=partial"))).toBe(true));
    expect(apiMock.mock.calls.some(([url]) => String(url).includes("payment_status=partial") && String(url).includes("page=1"))).toBe(true);
  });

  it("الفلاتر في صف واحد والضغط على الصف يفتح التفاصيل", async () => {
    renderPage();
    await screen.findByText("#42");
    const search = screen.getByPlaceholderText("رقم الفاتورة / اسم أو تليفون العميل / IMEI");
    fireEvent.change(search, { target: { value: "490154203237518" } });
    await waitFor(() => expect(apiMock.mock.calls.some(([url]) => String(url).includes("490154203237518"))).toBe(true));
    fireEvent.click(screen.getByText("#42"));
    expect(await screen.findByRole("dialog", { name: "تفاصيل الفاتورة 42" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: /خيارات الفاتورة 42/ }));
    expect(screen.getByRole("menuitem", { name: /إعادة طباعة الإيصال/ })).toBeTruthy();
    expect(screen.getByRole("menuitem", { name: /^مرتجع$/ })).toBeTruthy();
  });

  it("تبويب المرتجعات بنفس الشكل", async () => {
    renderPage();
    fireEvent.click(screen.getByRole("tab", { name: "المرتجعات" }));
    expect(await screen.findByText("#7")).toBeTruthy();
    expect(screen.getByText("فاتورة #42")).toBeTruthy();
    expect(screen.getByText("عيب")).toBeTruthy();
    expect(screen.getByText("كاشير 1")).toBeTruthy();
  });

  it("غير المالك: لا بطاقات شهر ولا ربح ولا بائع", async () => {
    renderPage(false);
    await screen.findByText("#42");
    expect(screen.getByText("مبيعات اليوم")).toBeTruthy();
    expect(screen.queryByText("مبيعات الشهر")).toBeNull();
    expect(screen.queryByText("ربح الشهر")).toBeNull();
    expect(screen.queryByText("مستحق على العملاء")).toBeNull();
    expect(screen.queryByText("البائع")).toBeNull();
    expect(screen.queryByText("كاشير 1")).toBeNull();
  });

  it("نافذة التفاصيل الموحّدة تعرض البنود والدفعات والمرتجع والربح", async () => {
    renderPage();
    await screen.findByText("#42");
    fireEvent.click(screen.getByText("#42"));
    const dialog = await screen.findByTestId("sale-detail-dialog");
    expect(within(dialog).getByTestId("sale-detail-items").textContent).toContain("شاحن");
    expect(within(dialog).getByTestId("sale-detail-items").textContent).toContain("490154203237518");
    expect(within(dialog).getByTestId("sale-detail-payments").textContent).toContain("إنستاباي");
    expect(within(dialog).getByTestId("sale-detail-returns").textContent).toContain("#7");
    expect(within(dialog).getByTestId("sale-detail-remaining").textContent).toContain("الباقي");
    expect(within(dialog).getByTestId("sale-detail-profit")).toBeTruthy();
    expect(within(dialog).getByTestId("sale-detail-return")).toBeTruthy();
  });

  it("الفاتورة المسدّدة لا تعرض الباقي، والمرتجع الكلي لا يعرض زر المرتجع، والربح مخفي بلا صلاحية", async () => {
    renderPage(false);
    await screen.findByText("#43");
    fireEvent.click(screen.getByText("#43"));
    const dialog = await screen.findByTestId("sale-detail-dialog");
    await waitFor(() => expect(within(dialog).queryByTestId("sale-detail-skeleton")).toBeNull());
    expect(within(dialog).queryByTestId("sale-detail-remaining")).toBeNull();
    expect(within(dialog).queryByTestId("sale-detail-profit")).toBeNull();
    expect(within(dialog).queryByTestId("sale-detail-return")).toBeNull();
  });

  it("المرتجع من لوحة المبيعات يبقى في التبويب والفلاتر بعد الرجوع", async () => {
    renderPage();
    await screen.findByText("#42");
    const search = screen.getByPlaceholderText("رقم الفاتورة / اسم أو تليفون العميل / IMEI");
    fireEvent.change(search, { target: { value: "490154203237518" } });
    await waitFor(() => expect(apiMock.mock.calls.some(([url]) => String(url).includes("490154203237518"))).toBe(true));
    const row = screen.getByText("#42").closest("tr")!;
    fireEvent.click(within(row).getByRole("button", { name: /خيارات الفاتورة 42/ }));
    fireEvent.click(screen.getByTestId("sale-row-return"));
    expect(await screen.findByTestId("sale-return-overlay")).toBeTruthy();
    expect(await screen.findByTestId("return-panel")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "رجوع للوحة المبيعات" }));
    expect(screen.queryByTestId("sale-return-overlay")).toBeNull();
    expect(screen.getByTestId("sales-dashboard")).toBeTruthy();
    expect(screen.getByRole("tab", { name: "الفواتير" })).toBeTruthy();
    expect((screen.getByPlaceholderText("رقم الفاتورة / اسم أو تليفون العميل / IMEI") as HTMLInputElement).value).toBe("490154203237518");
  });

  it("خيارات الفلاتر تأتي من API وتُرسل معاملات الخادم", async () => {
    renderPage();
    await screen.findByText("#42");
    const methodSelect = screen.getByLabelText("طريقة الدفع") as HTMLSelectElement;
    const kindSelect = screen.getByLabelText("النوع") as HTMLSelectElement;
    await waitFor(() => expect(methodSelect.options.length).toBe(3));
    expect(Array.from(methodSelect.options).map((o) => o.textContent)).toEqual(["الكل", "نقدي", "إنستاباي"]);
    expect(Array.from(kindSelect.options).map((o) => o.textContent)).toEqual(["الكل", "هواتف", "إكسسوارات"]);

    fireEvent.change(methodSelect, { target: { value: "instapay_7" } });
    await waitFor(() => expect(apiMock.mock.calls.some(([url]) => String(url).includes("payment_method=instapay_7"))).toBe(true));
    fireEvent.change(kindSelect, { target: { value: "category:3" } });
    await waitFor(() => expect(apiMock.mock.calls.some(([url]) => String(url).includes("category_id=3"))).toBe(true));
    fireEvent.change(kindSelect, { target: { value: "phones" } });
    await waitFor(() => expect(apiMock.mock.calls.some(([url]) => String(url).includes("has_phone=1"))).toBe(true));
  });

  it("الفاتورة ذات الدفع المختلط تُعرض بكل وسيلة دفع", async () => {
    renderPage();
    const row = (await screen.findByText("#42")).closest("tr")!;
    expect(row.textContent).toContain("نقدي 100");
    expect(row.textContent).toContain("إنستاباي 50");
  });

  it("إنشاء فاتورة جديدة يبقى داخل اللوحة والرجوع لا يغيّر التبويب", async () => {
    renderPage();
    fireEvent.click(screen.getByRole("tab", { name: "المرتجعات" }));
    await screen.findByText("#7");
    fireEvent.click(screen.getByRole("button", { name: "فاتورة بيع جديدة" }));
    expect(await screen.findByTestId("sale-create-overlay")).toBeTruthy();
    expect(screen.getByTestId("sale-create-view")).toBeTruthy();
    fireEvent.click(within(screen.getByTestId("sale-create")).getByRole("button", { name: "إغلاق" }));
    expect(screen.queryByTestId("sale-create-overlay")).toBeNull();
    expect(await screen.findByText("#7")).toBeTruthy();
  });

  it("خانة العميل تظهر دائمًا في أعلى الفاتورة والافتراضي عميل نقدي", async () => {
    renderPage();
    fireEvent.click(screen.getByRole("button", { name: "فاتورة بيع جديدة" }));
    expect(await screen.findByTestId("sale-create-overlay")).toBeTruthy();
    expect(screen.getByPlaceholderText("ابحث بالاسم أو التليفون")).toBeTruthy();
    expect(screen.getByText("الافتراضي: عميل نقدي")).toBeTruthy();
    expect((screen.getByLabelText("نوع السداد") as HTMLSelectElement).value).toBe("cash");
    expect(screen.queryByText("بيع المنتجات والهواتف وتسجيل المقبوضات")).toBeNull();
  });

  it("السداد الجزئي والآجل معطلان مع العميل النقدي", async () => {
    renderPage();
    fireEvent.click(screen.getByRole("button", { name: "فاتورة بيع جديدة" }));
    expect(await screen.findByTestId("sale-create-overlay")).toBeTruthy();
    const select = screen.getByLabelText("نوع السداد") as HTMLSelectElement;
    expect(Array.from(select.options).map((o) => o.textContent)).toEqual(["كامل", "جزئي", "آجل"]);
    expect((select.querySelector('option[value="partial"]') as HTMLOptionElement).disabled).toBe(true);
    expect((select.querySelector('option[value="full"]') as HTMLOptionElement).disabled).toBe(true);
    expect(screen.getByText("اختر عميلًا للبيع بالآجل.")).toBeTruthy();
  });

  it("إضافة صنف تغلق نتائج البحث وتعيد التركيز لخانة البحث", async () => {
    renderPage();
    fireEvent.click(screen.getByRole("button", { name: "فاتورة بيع جديدة" }));
    expect(await screen.findByTestId("sale-create-overlay")).toBeTruthy();
    const search = screen.getByPlaceholderText("اسم المنتج أو الكود") as HTMLInputElement;
    fireEvent.change(search, { target: { value: "شاحن" } });
    const result = await screen.findByRole("button", { name: /شاحن/ });
    fireEvent.click(result);
    await waitFor(() => expect(search.value).toBe(""));
    expect(screen.queryByRole("button", { name: /شاحن/ })).toBeNull();
    expect(document.activeElement).toBe(search);
  });

  it("إغلاق فاتورة فيها أصناف غير محفوظة يطلب تأكيدًا", async () => {
    renderPage();
    fireEvent.click(screen.getByRole("button", { name: "فاتورة بيع جديدة" }));
    expect(await screen.findByTestId("sale-create-overlay")).toBeTruthy();
    const search = screen.getByPlaceholderText("اسم المنتج أو الكود") as HTMLInputElement;
    fireEvent.change(search, { target: { value: "شاحن" } });
    fireEvent.click(await screen.findByRole("button", { name: /شاحن/ }));
    await waitFor(() => expect(screen.getByText("شاحن")).toBeTruthy());
    fireEvent.click(within(screen.getByTestId("sale-create")).getByRole("button", { name: "إغلاق" }));
    expect(await screen.findByTestId("modal-unsaved-confirm")).toBeTruthy();
  });
});
