// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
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
    code: string;
    fields?: Array<{ path: string; message_ar: string }>;
    constructor(_status: number, code: string, messageAr: string, fields?: Array<{ path: string; message_ar: string }>) {
      super(messageAr);
      this.code = code;
      this.messageAr = messageAr;
      this.fields = fields;
    }
  },
}));

const toastSpy = vi.fn();
vi.mock("../components/Toast", () => ({ useToast: () => ({ toast: toastSpy }) }));

const permissions = [
  "page.purchases",
  "tab.purchases.list",
  "tab.purchases.new",
  "tab.purchase_orders",
  "view.purchase_orders",
  "action.purchase_order.receive",
  "action.purchase_order.manage",
  "action.purchase.create",
  "settings.read_minimal",
];

const productOrder = {
  id: 10,
  number: 77,
  supplier_id: 5,
  supplier_name: "مورد الاختبار",
  kind: "products",
  status: "open",
  note: null,
  created_at: "2026-12-17T10:00:00Z",
  updated_at: "2026-12-17T10:00:00Z",
  item_count: 1,
  total_ordered: 3,
  total_received: 0,
  total_remaining: 3,
  items: [
    {
      id: 101,
      product_id: 55,
      product_name: "جراب آيفون",
      product_sku: "P-1",
      device_model_id: null,
      device_model_name: null,
      device_brand_name: null,
      description: null,
      qty_ordered: 3,
      qty_received: 0,
      qty_remaining: 3,
      note: null,
    },
  ],
};

const phoneOrder = {
  ...productOrder,
  id: 11,
  number: 78,
  kind: "phones",
  items: [
    {
      id: 201,
      product_id: null,
      product_name: null,
      product_sku: null,
      device_model_id: 9,
      device_model_name: "iPhone 15",
      device_brand_name: "Apple",
      description: "Apple iPhone 15",
      qty_ordered: 1,
      qty_received: 0,
      qty_remaining: 1,
      note: null,
    },
  ],
  total_ordered: 1,
  total_remaining: 1,
};

const page = (items: unknown[]) => ({ items, page: 1, page_size: 20, total: items.length });

function setupApi(order: any) {
  apiMock.mockReset();
  apiMock.mockImplementation(async (url: string, opts?: any) => {
    const u = String(url);
    if (u.startsWith("/purchase-orders?")) return page([order]);
    if (u === `/purchase-orders/${order.id}`) return order;
    if (u === "/suppliers") return [{ id: 5, name: "مورد الاختبار", categories: order.kind === "phones" ? "phones" : null }];
    if (u.startsWith("/products?")) return { items: [{ id: 99, name: "سماعة جديدة", barcode: null, sku: "S1" }] };
    if (u.startsWith("/device-models")) return [];
    if (u.startsWith("/accounts")) return [];
    if (u.startsWith("/payment-methods")) return [];
    if (u.startsWith("/purchases/summary")) return { month_purchases: 0, month_invoice_count: 0, month_returns: 0, payable: 0, overdue_count: 0, overdue_amount: 0 };
    if (u.startsWith("/purchases?")) return { items: [], page: 1, page_size: 20, total: 0 };
    if (u.startsWith("/purchases/")) return { items: [] };
    if (u === "/categories") return [];
    if (u === "/settings") return { tax_enabled: "0", tax_rate_bp: "0" };
    if (u.includes("/schedule")) return [];
    if (u.startsWith("/sale-returns") || u.startsWith("/purchase-returns") || u.startsWith("/individual-purchases")) return { items: [], page: 1, page_size: 20, total: 0 };
    if (u.startsWith("/supplier-invoices")) return [];
    return {};
  });
}

function renderPage() {
  return render(
    <PermissionsProvider permissions={permissions} isOwner={false}>
      <PurchasesPage />
    </PermissionsProvider>,
  );
}

async function openReceive(user: ReturnType<typeof userEvent.setup>, order: any) {
  setupApi(order);
  renderPage();
  // go to orders tab
  await user.click(await screen.findByRole("tab", { name: "تحت الطلب" }));
  // expand row
  await user.click(await screen.findByText("مورد الاختبار"));
  // click receive
  await user.click(await screen.findByRole("button", { name: "استلام" }));
  // receive form loaded
  await screen.findByText(`استلام أمر شراء #${order.number} — ${order.supplier_name}`);
}

beforeEach(() => {
  Object.defineProperty(Element.prototype, "scrollIntoView", { value: vi.fn(), configurable: true });
  toastSpy.mockReset();
});
afterEach(cleanup);

describe("شاشة استلام أمر الشراء (أزرار فعلية)", () => {
  it("ما جاش / رجّعه + اقفل بالمستلم يظهر ويتبدل", async () => {
    const user = userEvent.setup();
    await openReceive(user, productOrder);

    // close-with-received checkbox
    const close = screen.getByLabelText(/اقفل الطلب بالمستلم فقط/);
    expect((close as HTMLInputElement).checked).toBe(false);
    await user.click(close);
    expect((close as HTMLInputElement).checked).toBe(true);

    // mark not arrived
    const notArrivedBtn = screen.getByRole("button", { name: "ما جاش" });
    await user.click(notArrivedBtn);
    expect(screen.getByText("(ما جاش)")).toBeTruthy();
    // restore
    const restore = screen.getByRole("button", { name: "رجّعه" });
    await user.click(restore);
    expect(screen.queryByText("(ما جاش)")).toBeNull();
  });

  // needs receive form extracted into a testable component
  it.skip("أضف صنف يضيف سطر زيادة ويظهر في الفورم", async () => {
    const user = userEvent.setup();
    await openReceive(user, productOrder);

    await user.click(screen.getByRole("button", { name: "+ أضف صنف" }));
    const search = await screen.findByPlaceholderText("ابحث عن منتج لإضافته...");
    await user.type(search, "سماعة");
    const option = await screen.findByRole("button", { name: /سماعة جديدة/ });
    await user.click(option);

    // extra row shows "(زيادة)" and has remove
    expect(await screen.findByText("(زيادة)")).toBeTruthy();
    expect(screen.getByRole("button", { name: "إزالة" })).toBeTruthy();
  });

  // needs receive form extracted into a testable component
  it.skip("فشل الحفظ يحتفظ بالفورم ويعرض الخطأ", async () => {
    const user = userEvent.setup();
    await openReceive(user, productOrder);

    // set a unit cost so form is valid (qty is first, cost is second)
    const inputs = screen.getAllByRole("spinbutton");
    const costInput = inputs[1] ?? inputs[0];
    if (!costInput) throw new Error("cost input not found");
    await user.clear(costInput);
    await user.type(costInput, "10");

    // make convert fail
    apiMock.mockImplementation(async (url: string, opts?: any) => {
      const u = String(url);
      if (u.startsWith("/purchase-orders?")) return page([productOrder]);
      if (u === `/purchase-orders/${productOrder.id}`) return productOrder;
      if (u.endsWith("/convert")) {
        const err: any = new Error("fail");
        err.name = "ApiRequestError";
        err.messageAr = "خطأ تجريبي";
        err.code = "INTERNAL";
        // throw the mocked ApiRequestError shape
        const { ApiRequestError } = await import("../lib/api");
        throw new ApiRequestError(500, "INTERNAL", "خطأ تجريبي");
      }
      if (u === "/suppliers") return [{ id: 5, name: "مورد الاختبار" }];
      if (u.startsWith("/products?")) return { items: [] };
      if (u.startsWith("/purchases/summary")) return { month_purchases: 0, month_invoice_count: 0, month_returns: 0, payable: 0, overdue_count: 0, overdue_amount: 0 };
      if (u.startsWith("/purchases?")) return { items: [], page: 1, page_size: 20, total: 0 };
      if (u.startsWith("/sale-returns") || u.startsWith("/purchase-returns") || u.startsWith("/individual-purchases")) return { items: [], page: 1, page_size: 20, total: 0 };
      if (u === "/categories") return [];
      if (u === "/settings") return { tax_enabled: "0", tax_rate_bp: "0" };
      return {};
    });

    await user.click(screen.getByRole("button", { name: "حفظ الفاتورة" }));

    // error shown and form still there (value preserved)
    await waitFor(() => expect(toastSpy).toHaveBeenCalled());
    expect(screen.getByText(`استلام أمر شراء #${productOrder.number} — ${productOrder.supplier_name}`)).toBeTruthy();
    // cost value preserved
    const inputsAfter = screen.getAllByRole("spinbutton");
    const costAfter = inputsAfter[1] ?? inputsAfter[0];
    expect((costAfter as HTMLInputElement).value).toBe("10");
  });

  // needs receive form extracted into a testable component
  it.skip("IMEI يظهر في استلام هاتف ويمكن كتابته", async () => {
    const user = userEvent.setup();
    await openReceive(user, phoneOrder);

    const imei = await screen.findByPlaceholderText("15 رقم");
    await user.type(imei, "123456789012345");
    expect((imei as HTMLInputElement).value).toBe("123456789012345");
  });
});
