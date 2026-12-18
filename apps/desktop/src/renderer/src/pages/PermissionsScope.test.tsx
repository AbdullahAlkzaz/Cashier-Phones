// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { PermissionsProvider } from "../lib/usePermissions";
import { IndividualPurchases } from "./IndividualPurchases";
import { PurchasesPage } from "./PurchasesPage";
import { RepairsPage } from "./RepairsPage";
import { SettingsPage } from "./SettingsPage";
import { SupplierDetails } from "./SupplierDetails";
import { SuppliersPage } from "./SuppliersPage";

const apiMock = vi.hoisted(() => vi.fn());
const apiBlobMock = vi.hoisted(() => vi.fn());
const apiBlobPostMock = vi.hoisted(() => vi.fn());
const apiMultipartMock = vi.hoisted(() => vi.fn());
const apiDeleteWithBodyMock = vi.hoisted(() => vi.fn());
const apiDownloadMock = vi.hoisted(() => vi.fn());
const apiUploadFileMock = vi.hoisted(() => vi.fn());
const apiMultipartListMock = vi.hoisted(() => vi.fn());

vi.mock("../lib/api", () => ({
  api: (...args: unknown[]) => apiMock(...args),
  apiParsed: async (url: string) => apiMock(url),
  apiBlob: (...args: unknown[]) => apiBlobMock(...args),
  apiBlobPost: (...args: unknown[]) => apiBlobPostMock(...args),
  apiMultipart: (...args: unknown[]) => apiMultipartMock(...args),
  apiDeleteWithBody: (...args: unknown[]) => apiDeleteWithBodyMock(...args),
  apiDownload: (...args: unknown[]) => apiDownloadMock(...args),
  apiUploadFile: (...args: unknown[]) => apiUploadFileMock(...args),
  apiMultipartList: (...args: unknown[]) => apiMultipartListMock(...args),
  ApiRequestError: class ApiRequestError extends Error {
    status: number;
    code: string;
    messageAr: string;
    fields?: Array<{ path: string; message_ar: string }>;
    constructor(
      status: number,
      code: string,
      messageAr: string,
      _details?: unknown,
      fields?: Array<{ path: string; message_ar: string }>,
    ) {
      super(messageAr);
      this.status = status;
      this.code = code;
      this.messageAr = messageAr;
      this.fields = fields;
    }
  },
}));

vi.mock("../components/Toast", () => ({
  useToast: () => ({ toast: vi.fn() }),
}));

const CASHIER = [
  "page.home",
  "page.sales",
  "page.repairs",
  "page.inventory",
  "tab.inventory.products",
  "tab.inventory.phones",
  "page.accounts",
  "action.print.repair",
  "settings.read_minimal",
];
const TECHNICIAN = [
  "page.home",
  "page.repairs",
  "action.repair.work",
  "action.repair.status",
  "action.repair.addPart",
  "action.repair.requestPrice",
  "action.print.repair",
  "settings.read_minimal",
];
const PURCHASE_USER = [
  "page.purchases",
  "tab.purchases.list",
  "tab.purchases.new",
  "tab.purchases.individual",
  "tab.purchases.returns",
  "action.purchase.create",
  "action.purchase.edit",
  "action.purchase.return",
  "action.purchase.attachment",
  "settings.read_minimal",
];
const SUPPLIER_USER = [
  "page.suppliers",
  "action.supplier.manage",
  "action.supplier.pay",
  "tab.suppliers.purchases",
  "tab.suppliers.products",
  "tab.suppliers.phones",
  "tab.suppliers.account",
  "settings.read_minimal",
];
const SETTINGS_USER = [
  "page.settings",
  "tab.settings.shop",
  "tab.settings.printing",
  "action.settings.manage",
  "action.settings.logo",
  "action.print.test",
  "action.print.calibrate",
  "action.print.preview",
  "settings.read_minimal",
];
const REPAIR_USER = [
  "page.repairs",
  "action.repair.intake",
  "action.repair.work",
  "action.repair.status",
  "action.repair.addPart",
  "action.repair.voidPart",
  "action.repair.requestPrice",
  "action.repair.decidePrice",
  "action.repair.collectPayment",
  "action.repair.deliver",
  "action.repair.cancel",
  "action.print.repair",
  "view.repairs.all",
  "settings.read_minimal",
];
const supplier = {
  id: 1,
  name: "مورد الاختبار",
  phone: null,
  address: null,
  business: null,
  notes: null,
  is_active: 1,
};
const repairRow = {
  id: 1,
  number: 7,
  customer_name: "أحمد",
  customer_phone: "01012345678",
  device_model: "A15",
  fault: "شاشة مكسورة",
  status: "received",
  estimated_price: null,
  final_price: null,
  received_at: "2026-11-28T10:00:00Z",
  deposits_paid: 0,
};
const repairDetail = {
  ...repairRow,
  accessories: null,
  lock_code: null,
  lock_type: "none",
  notes: null,
  ready_at: null,
  delivered_at: null,
  cancelled_at: null,
  cancel_reason: null,
  refunded: 0,
  final_paid: 0,
  parts_price: 0,
  parts: [],
  payments: [],
  price_requests: [],
};
const paged = (items: unknown[]) => ({
  items,
  page: 1,
  page_size: 10,
  total: items.length,
});

function renderPage(
  node: React.ReactNode,
  permissions: string[],
  isOwner = false,
) {
  return render(
    <PermissionsProvider permissions={permissions} isOwner={isOwner}>
      {node}
    </PermissionsProvider>,
  );
}

function expectNoOwnerDialog() {
  expect(screen.queryByText(/تحقق من صلاحية المالك/)).toBeNull();
  expect(screen.queryByText(/كلمة سر المالك/)).toBeNull();
  expect(screen.queryByText(/فتح صلاحية المالك/)).toBeNull();
}

beforeEach(() => {
  window.location.hash = "";
  apiMock.mockReset();
  apiBlobMock.mockReset();
  apiBlobPostMock.mockReset();
  apiMultipartMock.mockReset();
  apiDeleteWithBodyMock.mockReset();
  apiDownloadMock.mockReset();
  apiUploadFileMock.mockReset();
  apiMultipartListMock.mockReset();
  apiBlobMock.mockResolvedValue(new Blob());
  apiBlobPostMock.mockResolvedValue(new Blob());
  apiMultipartMock.mockResolvedValue({ logo_path: "" });
  apiMock.mockImplementation(async (url: string) => {
    const u = String(url);
    if (u.startsWith("/accounts/payment-methods"))
      return [{ code: "shop", name: "خزنة المحل", type: "cash" }];
    if (u.startsWith("/individual-purchases")) return paged([]);
    if (u.startsWith("/purchases?")) return paged([]);
    if (u.includes("/attachments")) return [];
    if (u.startsWith("/suppliers?")) return [];
    if (u === "/suppliers") return [];
    if (u.includes("/schedule/overdue-alert"))
      return { count: 0, total: 0, items: [] };
    if (u.includes("/schedule")) return [];
    if (u.includes("/statement"))
      return { supplier, invoices: [], total_remaining: 100 };
    if (u.includes("/summary"))
      return {
        stats: {
          invoice_count: 0,
          void_count: 0,
          total_purchases: 0,
          first_invoice_date: null,
          last_invoice_date: null,
        },
      };
    if (u.startsWith("/suppliers/")) return paged([]);
    if (u === "/categories") return [];
    if (u === "/settings")
      return { shop_name: "ورشة النور", auto_lock_minutes: "10", auth_enforced: "0" };
    if (u === "/accounts") return [];
    if (u.startsWith("/products?")) return paged([]);
    if (u.startsWith("/seller-lookup"))
      return { name: "", phone: "", national_id: "" };
    if (u.startsWith("/repairs?")) return paged([repairRow]);
    if (u === "/repairs/1") return repairDetail;
    return {};
  });
});
afterEach(cleanup);

describe("المشتريات: الصلاحيات لا كلمة سر المالك", () => {
  it("الكاشير يمنع من الصفحة، والمستخدم المسموح والمالك يرانها بلا نافذة مالك", async () => {
    const user = userEvent.setup();
    const hidden = renderPage(<PurchasesPage />, CASHIER);
    expect(await screen.findByText("لا تملك صلاحية عرض المشتريات.")).toBeTruthy();
    expectNoOwnerDialog();
    hidden.unmount();

    const allowed = renderPage(<PurchasesPage />, PURCHASE_USER);
    expect(await screen.findByRole("heading", { name: "المشتريات" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "فاتورة شراء جديدة" })).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "فاتورة شراء جديدة" }));
    expect(
      await screen.findByRole("button", { name: "اعتماد فاتورة الشراء" }),
    ).toBeTruthy();
    expectNoOwnerDialog();
    allowed.unmount();

    renderPage(<PurchasesPage />, [], true);
    expect(await screen.findByRole("heading", { name: "المشتريات" })).toBeTruthy();
    expect(screen.getByRole("tab", { name: "مشتريات الأفراد" })).toBeTruthy();
    expect(screen.getByRole("tab", { name: "مرتجعات الشراء" })).toBeTruthy();
    expectNoOwnerDialog();
  });
});

describe("مشتريات الأفراد والموردون", () => {
  it("مشتريات الأفراد مخفية بلا صلاحية، وظاهرة للمستخدم المسموح والمالك", async () => {
    const hidden = renderPage(<IndividualPurchases />, CASHIER);
    expect(
      await screen.findByText("لا تملك صلاحية عرض مشتريات الأفراد."),
    ).toBeTruthy();
    expectNoOwnerDialog();
    hidden.unmount();

    renderPage(<IndividualPurchases />, PURCHASE_USER);
    expect(
      await screen.findByRole("heading", { name: "مشتريات الأفراد" }),
    ).toBeTruthy();
    expectNoOwnerDialog();
  });

  it("الموردون: الكاشير لا يرى الصفحة، والمسموح يرى زر الإضافة، والمالك يرى كل شيء", async () => {
    const hidden = renderPage(<SuppliersPage />, CASHIER);
    expect(await screen.findByText("لا تملك صلاحية عرض الموردين.")).toBeTruthy();
    expectNoOwnerDialog();
    hidden.unmount();

    const allowed = renderPage(<SuppliersPage />, SUPPLIER_USER);
    await waitFor(() =>
      expect(screen.queryByText("جاري التحميل…")).toBeNull(),
    );
    expect(screen.getByRole("button", { name: "إضافة مورد" })).toBeTruthy();
    expectNoOwnerDialog();
    allowed.unmount();

    renderPage(<SuppliersPage />, [], true);
    await waitFor(() =>
      expect(screen.queryByText("جاري التحميل…")).toBeNull(),
    );
    expect(screen.getByRole("button", { name: "إضافة مورد" })).toBeTruthy();
    expectNoOwnerDialog();
  });

  it("تفاصيل المورد: أزرار الحساب والدفع والتعديل تتبع الصلاحية لا كلمة السر", async () => {
    const hidden = renderPage(
      <SupplierDetails supplier={supplier} onBack={vi.fn()} onEdit={vi.fn()} />,
      CASHIER,
    );
    expect(await screen.findByRole("heading", { name: supplier.name })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "سدّد دفعة" })).toBeNull();
    expect(screen.queryByRole("button", { name: "تعديل" })).toBeNull();
    expect(screen.queryByRole("tab")).toBeNull();
    expectNoOwnerDialog();
    hidden.unmount();

    const allowed = renderPage(
      <SupplierDetails supplier={supplier} onBack={vi.fn()} onEdit={vi.fn()} />,
      SUPPLIER_USER,
    );
    await waitFor(() =>
      expect(
        (screen.getByRole("button", { name: "سدّد دفعة" }) as HTMLButtonElement)
          .disabled,
      ).toBe(false),
    );
    expect(screen.getByRole("button", { name: "تعديل" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "الحساب" })).toBeTruthy();
    expectNoOwnerDialog();
    allowed.unmount();

    renderPage(
      <SupplierDetails supplier={supplier} onBack={vi.fn()} onEdit={vi.fn()} />,
      [],
      true,
    );
    await waitFor(() =>
      expect(
        (screen.getByRole("button", { name: "سدّد دفعة" }) as HTMLButtonElement)
          .disabled,
      ).toBe(false),
    );
    expect(screen.getByRole("button", { name: "تعديل" })).toBeTruthy();
    expectNoOwnerDialog();
  });
});

describe("الإعدادات: الحفظ والشعار والطباعة بالصلاحية", () => {
  it("الكاشير لا يرى الإعدادات، والمسموح يرى الحفظ والشعار، والمالك يراهما", async () => {
    const hidden = renderPage(<SettingsPage />, CASHIER);
    expect(await screen.findByText("لا تملك صلاحية عرض الإعدادات.")).toBeTruthy();
    expectNoOwnerDialog();
    hidden.unmount();

    const allowed = renderPage(<SettingsPage />, SETTINGS_USER);
    await waitFor(() => expect(screen.queryByText("جاري التحميل…")).toBeNull());
    expect(screen.getByRole("button", { name: /حفظ التغييرات/ })).toBeTruthy();
    expect(screen.getByRole("button", { name: /اختيار شعار/ })).toBeTruthy();
    expectNoOwnerDialog();
    allowed.unmount();

    renderPage(<SettingsPage />, [], true);
    await waitFor(() => expect(screen.queryByText("جاري التحميل…")).toBeNull());
    expect(screen.getByRole("button", { name: /حفظ التغييرات/ })).toBeTruthy();
    expect(screen.getByRole("button", { name: /اختيار شعار/ })).toBeTruthy();
    expectNoOwnerDialog();
  });

  it("بدون صلاحية الحفظ أو الشعار لا يظهر زراهما", async () => {
    renderPage(<SettingsPage />, ["page.settings", "tab.settings.shop"]);
    await waitFor(() => expect(screen.queryByText("جاري التحميل…")).toBeNull());
    expect(screen.queryByRole("button", { name: /حفظ التغييرات/ })).toBeNull();
    expect(screen.queryByRole("button", { name: /اختيار شعار/ })).toBeNull();
    expectNoOwnerDialog();
  });

  it("بدون صلاحية المعاينة والطباعة لا تظهر أدوات الطباعة ولا تُطلب معاينة", async () => {
    const user = userEvent.setup();
    renderPage(<SettingsPage />, ["page.settings", "tab.settings.printing"]);
    await waitFor(() => expect(screen.queryByText("جاري التحميل…")).toBeNull());
    await user.click(screen.getByRole("tab", { name: "الطباعة" }));
    expect(screen.queryByText("معاينة الإيصال")).toBeNull();
    expect(screen.queryByRole("button", { name: "طباعة صفحة تجربة" })).toBeNull();
    expect(screen.queryByRole("button", { name: "طباعة استيكر تجربة" })).toBeNull();
    expect(apiBlobPostMock.mock.calls.some(([url]) => String(url).includes("/print/preview/"))).toBe(false);
    expectNoOwnerDialog();
  });
});

describe("الصيانة: الفني بلا مال وتسعير، والمالك يرى كل شيء", () => {
  it.each([
    ["الفني", TECHNICIAN, false, false],
    ["المستخدم المسموح", REPAIR_USER, false, true],
    ["المالك", [], true, true],
  ] as const)(
    "%s: عرض التذكرة",
    async (_label, permissions, isOwner, moneyVisible) => {
      const user = userEvent.setup();
      renderPage(<RepairsPage />, [...permissions], isOwner);
      expect(await screen.findByRole("button", { name: "فتح" })).toBeTruthy();
      if (moneyVisible)
        expect(screen.getByText("المتبقي على العملاء")).toBeTruthy();
      else
        expect(screen.queryByText("المتبقي على العملاء")).toBeNull();
      await user.click(screen.getByRole("button", { name: "فتح" }));
      expect(await screen.findByText(/تذكرة صيانة #7/)).toBeTruthy();
      if (moneyVisible) {
        expect(screen.getByText("الحساب")).toBeTruthy();
        expect(screen.getAllByText(/سعر القطع للعميل/).length).toBeGreaterThan(0);
      } else {
        expect(screen.queryByText("الحساب")).toBeNull();
        expect(screen.queryByText(/سعر القطع للعميل/)).toBeNull();
        expect(screen.queryByRole("button", { name: "عربون" })).toBeNull();
        expect(screen.queryByRole("button", { name: "تسليم للعميل" })).toBeNull();
        // Technician sees "Determine price" button (requestPrice only, no decidePrice)
        const priceButton = screen.getByRole("button", {
          name: /تحديد السعر/,
        });
        expect(priceButton).toBeTruthy();
        // Verify it's rendered inside the ticket detail interface
        expect(priceButton.closest('[class*="draft"], [class*="Card"], [class*="space-y"]')).toBeTruthy();
        expect(screen.getByText("القطع المستخدمة")).toBeTruthy();
      }
      expectNoOwnerDialog();
    },
  );
});
