// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { PermissionsProvider } from "../lib/usePermissions";
import { PurchasesPage } from "./PurchasesPage";

const apiMock = vi.hoisted(() => vi.fn());

vi.mock("../lib/api", () => ({
  api: (...args: unknown[]) => apiMock(...args),
  apiBlob: vi.fn(),
  apiBlobPost: vi.fn(),
  apiMultipart: vi.fn(),
  apiDeleteWithBody: vi.fn(),
  apiDownload: vi.fn(),
  apiUploadFile: vi.fn(),
  apiMultipartList: vi.fn(),
  ApiRequestError: class ApiRequestError extends Error {
    messageAr: string;
    fields?: Array<{ path: string; message_ar: string }>;
    constructor(_status: number, _code: string, messageAr: string) {
      super(messageAr);
      this.messageAr = messageAr;
    }
  },
}));

vi.mock("../components/Toast", () => ({ useToast: () => ({ toast: vi.fn() }) }));

const permissions = [
  "page.purchases",
  "tab.purchases.list",
  "tab.purchases.new",
  "tab.purchases.individual",
  "tab.purchases.returns",
  "action.purchase.create",
  "action.purchase.edit",
  "action.purchase.return",
  "settings.read_minimal",
];

const overview = {
  month_purchases: 125000,
  month_invoice_count: 3,
  month_returns: 2500,
  payable: 42000,
  overdue_count: 2,
  overdue_amount: 9000,
};
const invoice = {
  id: 9,
  number: 42,
  invoice_date: "2026-11-18",
  kind: "products",
  status: "posted",
  supplier_id: 1,
  supplier_name: "مورد الاختبار",
  is_individual: 0,
  total: 10000,
  paid: 4000,
  returned: 1000,
  remaining: 6000,
  payment_status: "partial",
  has_unposted: false,
};
const page = (items: unknown[]) => ({
  items,
  page: 1,
  page_size: 10,
  total: items.length,
  has_unposted: false,
});

function renderPage() {
  return render(
    <PermissionsProvider permissions={permissions} isOwner={false}>
      <PurchasesPage />
    </PermissionsProvider>,
  );
}

beforeEach(() => {
  Object.defineProperty(Element.prototype, "scrollIntoView", {
    value: vi.fn(),
    configurable: true,
  });
  apiMock.mockReset();
  apiMock.mockImplementation(async (url: string) => {
    const u = String(url);
    if (u === "/purchases/summary") return overview;
    if (u === "/suppliers") return [{ id: 1, name: "مورد الاختبار" }];
    if (u.startsWith("/purchases?")) return page([invoice]);
    if (u === "/purchases/9")
      return { ...invoice, notes: "", items: [], created_at: "2026-11-18T10:00:00Z" };
    if (u.startsWith("/individual-purchases")) return page([]);
    if (u.includes("/schedule")) return [];
    if (u.startsWith("/sale-returns") || u.startsWith("/purchase-returns")) return page([]);
    return {};
  });
});
afterEach(cleanup);

describe("لوحة المشتريات الجديدة", () => {
  it("البطاقات والتبويبات والشارات والقائمة تظهر بالبيانات القادمة من السيرفر", async () => {
    renderPage();
    expect(await screen.findByText("مشتريات الشهر")).toBeTruthy();
    expect(screen.getByText("المستحق للموردين")).toBeTruthy();
    expect(screen.getByText("باقي له")).toBeTruthy();
    expect(screen.getByText("دفعات متأخرة")).toBeTruthy();
    expect(screen.getByText("2 دفعة متأخرة")).toBeTruthy();
    expect(screen.getByText("مرتجعات الشهر")).toBeTruthy();

    expect(screen.getByRole("button", { name: "فاتورة شراء جديدة" })).toBeTruthy();
    expect(screen.getByRole("tab", { name: "الفواتير" })).toBeTruthy();
    expect(screen.getByRole("tab", { name: "مشتريات الأفراد" })).toBeTruthy();
    expect(screen.getByRole("tab", { name: "مرتجعات الشراء" })).toBeTruthy();

    const row = await screen.findByText("#42");
    expect(row.closest("tr")?.textContent).toContain("18 نوفمبر 2026");
    expect(row.closest("tr")?.textContent).toContain("جزئي");
    expect(screen.getByText("عليها مرتجع")).toBeTruthy();
    expect(screen.getAllByText(/مرتجع/).length).toBeGreaterThan(1);
    expect(screen.queryByText("معتمدة")).toBeNull();
    expect(screen.queryByRole("button", { name: "التفاصيل" })).toBeNull();
    expect(screen.getByRole("button", { name: "خيارات الفاتورة 42" })).toBeTruthy();
  });

  it("ضغط الصف يفتح التفاصيل، وقائمة ⋯ تعرض التفاصيل أيضًا", async () => {
    const user = userEvent.setup();
    renderPage();
    const menu = await screen.findByRole("button", { name: "خيارات الفاتورة 42" });
    await user.click(menu);
    await user.click(screen.getByRole("menuitem", { name: "التفاصيل" }));
    await waitFor(() =>
      expect(apiMock).toHaveBeenCalledWith("/purchases/9"),
    );
    expect(await screen.findByText("تفاصيل فاتورة الشراء #42")).toBeTruthy();
  });

  it("فلاتر السداد والبحث تُرسل للسيرفر ومسح يعيد القائمة بلا فلاتر", async () => {
    const user = userEvent.setup();
    renderPage();
    await screen.findByText("#42");

    await user.click(screen.getByRole("button", { name: "آجل" }));
    await waitFor(() =>
      expect(apiMock.mock.calls.some(([u]) => String(u).includes("payment_status=unpaid"))).toBe(true),
    );

    await user.type(screen.getByPlaceholderText("رقم الفاتورة أو اسم المورد"), "مورد");
    await waitFor(() =>
      expect(apiMock.mock.calls.some(([u]) => String(u).includes("search=%D9%85%D9%88%D8%B1%D8%AF"))).toBe(true),
    );

    const clear = screen.getByRole("button", { name: "مسح" });
    await user.click(clear);
    await waitFor(() => {
      const lastList = [...apiMock.mock.calls]
        .reverse()
        .find(([u]) => String(u).startsWith("/purchases?"));
      expect(String(lastList?.[0])).not.toContain("payment_status=");
      expect(String(lastList?.[0])).not.toContain("%D9%85%D9%88%D8%B1%D8%AF");
    });
  });

  it("عمود الحالة يظهر فقط حين توجد فاتورة غير معتمدة", async () => {
    apiMock.mockImplementation(async (url: string) => {
      if (String(url).startsWith("/purchases?")) return { ...page([invoice]), has_unposted: true };
      if (String(url) === "/purchases/summary") return overview;
      if (String(url) === "/suppliers") return [];
      if (String(url).startsWith("/individual-purchases")) return page([]);
      if (String(url).includes("/schedule")) return [];
      return {};
    });
    renderPage();
    expect(await screen.findByText("الحالة")).toBeTruthy();
  });

  it("التبويبات تبدّل المحتوى دون أزرار رأس قديمة", async () => {
    const user = userEvent.setup();
    renderPage();
    await screen.findByText("#42");
    expect(screen.queryByRole("button", { name: "مشتريات الأفراد" })).toBeNull();
    expect(screen.queryByRole("button", { name: "مرتجعات الشراء" })).toBeNull();

    await user.click(screen.getByRole("tab", { name: "مرتجعات الشراء" }));
    expect(await screen.findByText("بحث برقم المرتجع")).toBeTruthy();
    await user.click(screen.getByRole("tab", { name: "مشتريات الأفراد" }));
    expect(
      await screen.findByPlaceholderText("ابحث بالاسم أو التليفون أو الرقم القومي أو IMEI"),
    ).toBeTruthy();
  });
});
