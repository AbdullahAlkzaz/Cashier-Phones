// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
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
    if (u.startsWith("/sales/dashboard")) return { items: [sale, returnedSale], page: 1, page_size: 10, total: 2 };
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
});
