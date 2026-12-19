// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { PermissionsProvider } from "../lib/usePermissions";
import { PurchasesPage } from "./PurchasesPage";
import { PurchaseOrderReceiveForm } from "./PurchaseOrderReceiveForm";
import { purchaseOrderConvertSchema } from "@cashier/shared";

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
  kind: "products" as const,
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
  kind: "phones" as const,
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

function renderReceiveForm(order: any, onSaved = vi.fn()) {
  return { onSaved, ...render(
    <PermissionsProvider permissions={permissions} isOwner={false}>
      <PurchaseOrderReceiveForm order={order} onSaved={onSaved} />
    </PermissionsProvider>,
  ) };
}

async function openReceive(user: ReturnType<typeof userEvent.setup>, order: any) {
  setupApi(order);
  renderPage();
  await user.click(await screen.findByRole("tab", { name: "تحت الطلب" }));
  await user.click(await screen.findByText("مورد الاختبار"));
  await user.click(await screen.findByRole("button", { name: "استلام" }));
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

    const close = screen.getByLabelText(/اقفل الطلب بالمستلم فقط/);
    expect((close as HTMLInputElement).checked).toBe(false);
    await user.click(close);
    expect((close as HTMLInputElement).checked).toBe(true);

    const notArrivedBtn = screen.getByRole("button", { name: "ما جاش" });
    await user.click(notArrivedBtn);
    expect(screen.getByText("(ما جاش)")).toBeTruthy();
    const restore = screen.getByRole("button", { name: "رجّعه" });
    await user.click(restore);
    expect(screen.queryByText("(ما جاش)")).toBeNull();
  });

  it("أضف صنف يضيف سطر زيادة ويظهر في الفورم", async () => {
    const user = userEvent.setup();
    setupApi(productOrder);
    renderReceiveForm(productOrder);

    await screen.findByText(`استلام أمر شراء #${productOrder.number} — ${productOrder.supplier_name}`);
    await user.click(screen.getByRole("button", { name: "+ أضف صنف" }));
    const search = await screen.findByPlaceholderText("اكتب اسم المنتج أو الباركود");
    await user.type(search, "سماعة");
    const option = await screen.findByRole("button", { name: /سماعة جديدة/ });
    await user.click(option);

    expect(await screen.findByText("زيادة")).toBeTruthy();
    expect(screen.getByRole("button", { name: "حذف" })).toBeTruthy();
  });

  it("فشل الحفظ يحتفظ بالفورم ويعرض الخطأ", async () => {
    const user = userEvent.setup();
    setupApi(productOrder);
    renderReceiveForm(productOrder);
    await screen.findByText(`استلام أمر شراء #${productOrder.number} — ${productOrder.supplier_name}`);

    const inputs = screen.getAllByRole("spinbutton");
    const costInput = inputs[1] ?? inputs[0];
    if (!costInput) throw new Error("cost input not found");
    await user.clear(costInput);
    await user.type(costInput, "10");

    apiMock.mockImplementation(async (url: string) => {
      const u = String(url);
      if (u.endsWith("/convert")) {
        const { ApiRequestError } = await import("../lib/api");
        throw new ApiRequestError(500, "INTERNAL", "خطأ تجريبي");
      }
      if (u.startsWith("/products?")) return { items: [] };
      if (u === "/settings") return { tax_enabled: "0", tax_rate_bp: "0" };
      if (u.startsWith("/accounts")) return [];
      if (u.startsWith("/payment-methods")) return [];
      return {};
    });

    await user.click(screen.getByRole("button", { name: "حفظ الاستلام" }));

    await waitFor(() => expect(toastSpy).toHaveBeenCalled());
    expect(screen.getByText(`استلام أمر شراء #${productOrder.number} — ${productOrder.supplier_name}`)).toBeTruthy();
    const inputsAfter = screen.getAllByRole("spinbutton");
    const costAfter = inputsAfter[1] ?? inputsAfter[0];
    expect((costAfter as HTMLInputElement).value).toBe("10");
  });

  it("IMEI يظهر في استلام هاتف ويمكن كتابته", async () => {
    const user = userEvent.setup();
    setupApi(phoneOrder);
    renderReceiveForm(phoneOrder);
    await screen.findByText(`استلام أمر شراء #${phoneOrder.number} — ${phoneOrder.supplier_name}`);

    const imei = screen.getByRole("textbox", { name: "IMEI" });
    await user.type(imei, "490154203237518");
    expect((imei as HTMLInputElement).value).toBe("490154203237518");
  });

  it("ضغطتين حفظ متتاليتين = POST واحد بنفس request_id", async () => {
    const user = userEvent.setup();
    setupApi(productOrder);
    const onSaved = vi.fn();
    let resolveConvert!: (v: any) => void;
    const convertPromise = new Promise<any>((res) => { resolveConvert = res; });

    renderReceiveForm(productOrder, onSaved);
    await screen.findByText(`استلام أمر شراء #${productOrder.number} — ${productOrder.supplier_name}`);

    const inputs = screen.getAllByRole("spinbutton");
    const costInput = inputs[1] ?? inputs[0];
    if (!costInput) throw new Error("cost input not found");
    await user.clear(costInput);
    await user.type(costInput, "10");

    apiMock.mockImplementation(async (url: string, opts?: any) => {
      const u = String(url);
      if (u.endsWith("/convert")) return await convertPromise;
      if (u.startsWith("/products?")) return { items: [] };
      if (u === "/settings") return { tax_enabled: "0", tax_rate_bp: "0" };
      if (u.startsWith("/accounts")) return [];
      if (u.startsWith("/payment-methods")) return [];
      return {};
    });

    const saveBtn = screen.getByRole("button", { name: "حفظ الاستلام" });
    await user.click(saveBtn);
    // second click while first is in-flight
    await user.click(saveBtn);

    const convertCalls = apiMock.mock.calls.filter((c: any[]) => String(c[0]).endsWith("/convert"));
    expect(convertCalls).toHaveLength(1);
    const body = (convertCalls[0]![1] as any).body;
    expect(typeof body.request_id).toBe("string");
    expect(body.request_id.length).toBeGreaterThan(0);

    // resolve to clean up
    resolveConvert({ order: productOrder, invoice: { id: 999, number: 1, kind: "products", invoice_date: "2026-12-17", subtotal: 0, tax: 0, total: 0, status: "posted", discount: 0, tax_rate_bp: 0, items: [] } });
    await waitFor(() => expect(onSaved).toHaveBeenCalledTimes(1));
  });

  it("استلام جزئي: الصنف اللي ما جاش يرسل qty_received=0 بدون unit_cost والـ body يطابق schema", async () => {
    const user = userEvent.setup();
    const twoItemOrder = {
      ...productOrder,
      id: 20,
      number: 88,
      items: [
        { id: 101, product_id: 55, product_name: "جراب آيفون", description: null, device_brand_name: null, device_model_name: null, device_model_id: null, qty_ordered: 3, qty_received: 0, qty_remaining: 3 },
        { id: 102, product_id: 56, product_name: "سماعة سلك", description: null, device_brand_name: null, device_model_name: null, device_model_id: null, qty_ordered: 2, qty_received: 0, qty_remaining: 2 },
      ],
    };
    setupApi(twoItemOrder);
    renderReceiveForm(twoItemOrder);
    await screen.findByText(`استلام أمر شراء #${twoItemOrder.number} — ${twoItemOrder.supplier_name}`);

    // row 1: qty prefilled (3), set cost
    const spin = screen.getAllByRole("spinbutton");
    // order: [qty1, cost1, qty2, cost2, paidNow]
    await user.clear(spin[1]!);
    await user.type(spin[1]!, "10");

    // row 2: mark not arrived
    const notArrivedBtns = screen.getAllByRole("button", { name: "ما جاش" });
    await user.click(notArrivedBtns[1]!);

    apiMock.mockImplementation(async (url: string) => {
      const u = String(url);
      if (u.endsWith("/convert")) return { order: twoItemOrder, invoice: { id: 999, number: 1, kind: "products", invoice_date: "2026-12-17", subtotal: 3000, tax: 0, total: 3000, status: "posted", discount: 0, tax_rate_bp: 0, items: [] } };
      if (u.startsWith("/products?")) return { items: [] };
      if (u === "/settings") return { tax_enabled: "0", tax_rate_bp: "0" };
      if (u.startsWith("/accounts")) return [];
      if (u.startsWith("/payment-methods")) return [];
      return {};
    });

    await user.click(screen.getByRole("button", { name: "حفظ الاستلام" }));

    await waitFor(() => {
      const convertCalls = apiMock.mock.calls.filter((c: any[]) => String(c[0]).endsWith("/convert"));
      expect(convertCalls).toHaveLength(1);
    });
    const convertCalls = apiMock.mock.calls.filter((c: any[]) => String(c[0]).endsWith("/convert"));
    const body = (convertCalls[0]![1] as any).body;

    const item1 = body.items.find((it: any) => it.order_item_id === 101);
    const item2 = body.items.find((it: any) => it.order_item_id === 102);
    expect(item1).toMatchObject({ order_item_id: 101, qty_received: 3, unit_cost: 1000 });
    expect(item2).toEqual({ order_item_id: 102, qty_received: 0 });
    expect(Object.prototype.hasOwnProperty.call(item2, "unit_cost")).toBe(false);

    const parsed = purchaseOrderConvertSchema.safeParse(body);
    expect(parsed.success).toBe(true);
  });

  it("أضف صنف (زيادة): extras.product_items يرسل qty_received وليس qty والـ body يطابق schema", async () => {
    const user = userEvent.setup();
    setupApi(productOrder);
    renderReceiveForm(productOrder);
    await screen.findByText(`استلام أمر شراء #${productOrder.number} — ${productOrder.supplier_name}`);

    // set cost for original line
    const inputs = screen.getAllByRole("spinbutton");
    await user.clear(inputs[1]!);
    await user.type(inputs[1]!, "10");

    // add extra product
    await user.click(screen.getByRole("button", { name: "+ أضف صنف" }));
    const search = await screen.findByPlaceholderText("اكتب اسم المنتج أو الباركود");
    await user.type(search, "سماعة");
    const option = await screen.findByRole("button", { name: /سماعة جديدة/ });
    await user.click(option);

    // set extra qty/cost (extra row appended; last two spinbuttons before paidNow are extra qty/cost)
    const spinAfter = screen.getAllByRole("spinbutton");
    // [qty1,cost1, qtyExtra,costExtra, paidNow]
    const extraQty = spinAfter[2]!;
    const extraCost = spinAfter[3]!;
    await user.clear(extraQty);
    await user.type(extraQty, "2");
    await user.clear(extraCost);
    await user.type(extraCost, "5");

    apiMock.mockImplementation(async (url: string) => {
      const u = String(url);
      if (u.endsWith("/convert")) return { order: productOrder, invoice: { id: 999, number: 1, kind: "products", invoice_date: "2026-12-17", subtotal: 0, tax: 0, total: 0, status: "posted", discount: 0, tax_rate_bp: 0, items: [] } };
      if (u.startsWith("/products?")) return { items: [{ id: 99, name: "سماعة جديدة", barcode: null, sku: "S1" }] };
      if (u === "/settings") return { tax_enabled: "0", tax_rate_bp: "0" };
      if (u.startsWith("/accounts")) return [];
      if (u.startsWith("/payment-methods")) return [];
      return {};
    });

    await user.click(screen.getByRole("button", { name: "حفظ الاستلام" }));

    await waitFor(() => {
      const convertCalls = apiMock.mock.calls.filter((c: any[]) => String(c[0]).endsWith("/convert"));
      expect(convertCalls).toHaveLength(1);
    });
    const body = (apiMock.mock.calls.filter((c: any[]) => String(c[0]).endsWith("/convert"))[0]![1] as any).body;
    expect(body.extras).toBeTruthy();
    expect(body.extras.product_items).toHaveLength(1);
    const extra = body.extras.product_items[0];
    expect(extra).toEqual({ product_id: 99, qty_received: 2, unit_cost: 500 });
    expect(Object.prototype.hasOwnProperty.call(extra, "qty")).toBe(false);

    const parsed = purchaseOrderConvertSchema.safeParse(body);
    expect(parsed.success).toBe(true);
  });

  it("فشل الحفظ ثم إعادة المحاولة: نفس request_id", async () => {
    const user = userEvent.setup();
    setupApi(productOrder);
    renderReceiveForm(productOrder);
    await screen.findByText(`استلام أمر شراء #${productOrder.number} — ${productOrder.supplier_name}`);

    const inputs = screen.getAllByRole("spinbutton");
    await user.clear(inputs[1]!);
    await user.type(inputs[1]!, "10");

    let callCount = 0;
    apiMock.mockImplementation(async (url: string) => {
      const u = String(url);
      if (u.endsWith("/convert")) {
        callCount += 1;
        if (callCount === 1) {
          const { ApiRequestError } = await import("../lib/api");
          throw new ApiRequestError(500, "INTERNAL", "خطأ تجريبي");
        }
        return { order: productOrder, invoice: { id: 999, number: 1, kind: "products", invoice_date: "2026-12-17", subtotal: 0, tax: 0, total: 0, status: "posted", discount: 0, tax_rate_bp: 0, items: [] } };
      }
      if (u.startsWith("/products?")) return { items: [] };
      if (u === "/settings") return { tax_enabled: "0", tax_rate_bp: "0" };
      if (u.startsWith("/accounts")) return [];
      if (u.startsWith("/payment-methods")) return [];
      return {};
    });

    await user.click(screen.getByRole("button", { name: "حفظ الاستلام" }));
    await waitFor(() => expect(toastSpy).toHaveBeenCalled());

    await user.click(screen.getByRole("button", { name: "حفظ الاستلام" }));
    await waitFor(() => {
      const convertCalls = apiMock.mock.calls.filter((c: any[]) => String(c[0]).endsWith("/convert"));
      expect(convertCalls.length).toBe(2);
    });

    const convertCalls = apiMock.mock.calls.filter((c: any[]) => String(c[0]).endsWith("/convert"));
    const body1 = (convertCalls[0]![1] as any).body;
    const body2 = (convertCalls[1]![1] as any).body;
    expect(body1.request_id).toBe(body2.request_id);
    expect(typeof body1.request_id).toBe("string");

    const parsed1 = purchaseOrderConvertSchema.safeParse(body1);
    const parsed2 = purchaseOrderConvertSchema.safeParse(body2);
    expect(parsed1.success).toBe(true);
    expect(parsed2.success).toBe(true);
  });

  it("هاتف: body يحتوي phones بالـ IMEI والتكاليف وsafeParse ناجح", async () => {
    const user = userEvent.setup();
    setupApi(phoneOrder);
    renderReceiveForm(phoneOrder);
    await screen.findByText(`استلام أمر شراء #${phoneOrder.number} — ${phoneOrder.supplier_name}`);

    const imei = screen.getByRole("textbox", { name: "IMEI" });
    await user.type(imei, "490154203237518");

    // cost field is labeled "سعر الشراء (ج.م)" (a spinbutton)
    const cost = screen.getByRole("spinbutton", { name: "سعر الشراء (ج.م)" });
    await user.clear(cost);
    await user.type(cost, "5000");

    apiMock.mockImplementation(async (url: string) => {
      const u = String(url);
      if (u.endsWith("/convert")) return { order: phoneOrder, invoice: { id: 999, number: 1, kind: "phones", invoice_date: "2026-12-17", subtotal: 0, tax: 0, total: 0, status: "posted", discount: 0, tax_rate_bp: 0, items: [] } };
      if (u === "/settings") return { tax_enabled: "0", tax_rate_bp: "0" };
      if (u.startsWith("/accounts")) return [];
      if (u.startsWith("/payment-methods")) return [];
      return {};
    });

    await user.click(screen.getByRole("button", { name: "حفظ الاستلام" }));

    await waitFor(() => {
      const convertCalls = apiMock.mock.calls.filter((c: any[]) => String(c[0]).endsWith("/convert"));
      expect(convertCalls).toHaveLength(1);
    });
    const body = (apiMock.mock.calls.filter((c: any[]) => String(c[0]).endsWith("/convert"))[0]![1] as any).body;

    expect(body.items).toHaveLength(1);
    expect(body.items[0].order_item_id).toBe(201);
    expect(body.items[0].qty_received).toBe(1);
    expect(body.items[0].phones).toHaveLength(1);
    expect(body.items[0].phones[0].phone.imei).toBe("490154203237518");
    expect(body.items[0].phones[0].unit_cost).toBe(500000);

    const parsed = purchaseOrderConvertSchema.safeParse(body);
    expect(parsed.success).toBe(true);
  });

  it("IMEI غير صالح: يظهر خطأ ولا يرسل POST إلى /convert", async () => {
    const user = userEvent.setup();
    setupApi(phoneOrder);
    renderReceiveForm(phoneOrder);
    await screen.findByText(`استلام أمر شراء #${phoneOrder.number} — ${phoneOrder.supplier_name}`);

    const imei = screen.getByRole("textbox", { name: "IMEI" });
    await user.type(imei, "123456789012345"); // invalid Luhn

    const cost = screen.getByRole("spinbutton", { name: "سعر الشراء (ج.م)" });
    await user.clear(cost);
    await user.type(cost, "5000");

    apiMock.mockImplementation(async (url: string) => {
      const u = String(url);
      if (u.endsWith("/convert")) return { order: phoneOrder, invoice: { id: 999, number: 1, kind: "phones", invoice_date: "2026-12-17", subtotal: 0, tax: 0, total: 0, status: "posted", discount: 0, tax_rate_bp: 0, items: [] } };
      if (u === "/settings") return { tax_enabled: "0", tax_rate_bp: "0" };
      if (u.startsWith("/accounts")) return [];
      if (u.startsWith("/payment-methods")) return [];
      return {};
    });

    await user.click(screen.getByRole("button", { name: "حفظ الاستلام" }));

    expect(await screen.findByText(/هاتف رقم 1: رقم IMEI غير صحيح/)).toBeTruthy();
    const convertCalls = apiMock.mock.calls.filter((c: any[]) => String(c[0]).endsWith("/convert"));
    expect(convertCalls).toHaveLength(0);
  });

  it("IMEI صالح: يرسل POST إلى /convert والـ body يطابق schema", async () => {
    const user = userEvent.setup();
    setupApi(phoneOrder);
    renderReceiveForm(phoneOrder);
    await screen.findByText(`استلام أمر شراء #${phoneOrder.number} — ${phoneOrder.supplier_name}`);

    const imei = screen.getByRole("textbox", { name: "IMEI" });
    await user.type(imei, "350000000000006"); // valid Luhn

    const cost = screen.getByRole("spinbutton", { name: "سعر الشراء (ج.م)" });
    await user.clear(cost);
    await user.type(cost, "5000");

    apiMock.mockImplementation(async (url: string) => {
      const u = String(url);
      if (u.endsWith("/convert")) return { order: phoneOrder, invoice: { id: 999, number: 1, kind: "phones", invoice_date: "2026-12-17", subtotal: 0, tax: 0, total: 0, status: "posted", discount: 0, tax_rate_bp: 0, items: [] } };
      if (u === "/settings") return { tax_enabled: "0", tax_rate_bp: "0" };
      if (u.startsWith("/accounts")) return [];
      if (u.startsWith("/payment-methods")) return [];
      return {};
    });

    await user.click(screen.getByRole("button", { name: "حفظ الاستلام" }));

    await waitFor(() => {
      const convertCalls = apiMock.mock.calls.filter((c: any[]) => String(c[0]).endsWith("/convert"));
      expect(convertCalls).toHaveLength(1);
    });
    const body = (apiMock.mock.calls.filter((c: any[]) => String(c[0]).endsWith("/convert"))[0]![1] as any).body;
    expect(body.items[0].phones[0].phone.imei).toBe("350000000000006");
    const parsed = purchaseOrderConvertSchema.safeParse(body);
    expect(parsed.success).toBe(true);
  });
});
