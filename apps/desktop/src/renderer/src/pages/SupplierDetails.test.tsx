// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { SupplierDetails } from "./SupplierDetails";

const apiMock = vi.hoisted(() => vi.fn());
const toastMock = vi.hoisted(() => vi.fn());

vi.mock("../lib/api", () => ({
  api: (...args: unknown[]) => apiMock(...args),
  apiParsed: async (url: string) => apiMock(url),
  ApiRequestError: class ApiRequestError extends Error {
    status: number;
    code: string;
    messageAr: string;
    fields?: Array<{ path: string; message_ar: string }>;
    constructor(status: number, code: string, messageAr: string) {
      super(code);
      this.status = status;
      this.code = code;
      this.messageAr = messageAr;
    }
  },
}));

vi.mock("../components/Toast", () => ({
  useToast: () => ({ toast: toastMock }),
}));

/** Items returned by GET /purchases/:id for the invoice-items tests. */
let purchaseItemsForTest: unknown[] = [];

const supplier = {
  id: 1,
  name: "مورد الاختبار",
  phone: null,
  address: null,
  business: null,
  notes: null,
  is_active: 1,
};

describe("SupplierDetails payment warning", () => {
  beforeEach(() => {
    apiMock.mockReset();
    toastMock.mockReset();
    purchaseItemsForTest = [];
    apiMock.mockImplementation(
      async (url: string, options?: { method?: string; body?: { dry_run?: boolean } }) => {
      const value = String(url);
      if (value.includes("/accounts/payment-methods"))
        return [
          {
            code: "shop",
            name: "خزنة المحل",
            type: "cash",
            identifier: null,
            brand: null,
            holder_name: null,
          },
        ];
      if (options?.method === "POST") {
        if (value.endsWith("/payments") && options.body?.dry_run)
          return { allocations: [{ doc_id: 1, invoice_number: 1, amount: 100 }] };
        return {
          allocations: [{ doc_id: 1, invoice_number: 1, amount: 100 }],
          warning: { code: "SAFE_LOW", message_ar: "رصيد الخزنة الرئيسية أقل من المبلغ" },
        };
      }
      if (value.includes("/schedule/overdue-alert"))
        return { count: 0, total: 0, items: [] };
      if (value.includes("/schedule")) return [];
      if (value.includes("/statement"))
        return {
          supplier: { id: 1, name: supplier.name },
          invoices: [],
          total_remaining: 100,
        };
      if (value.includes("/summary"))
        return {
          stats: {
            invoice_count: 1,
            void_count: 0,
            total_purchases: 10000,
            first_invoice_date: null,
            last_invoice_date: null,
          },
        };
      if (value.includes("/suppliers/1/purchases"))
        return {
          items: [
            {
              id: 11, number: 42, kind: "mixed",
              invoice_date: "2026-11-29", total: 24000, status: "posted",
            },
          ],
          page: 1, page_size: 20, total: 1,
        };
      if (value === "/purchases/11") return { items: purchaseItemsForTest };
      return { items: [], page: 1, page_size: 20, total: 0 };
      },
    );
  });
  afterEach(cleanup);

  it("shows the low-balance toast only after confirming the payment", async () => {
    render(
      <SupplierDetails supplier={supplier} onBack={vi.fn()} onEdit={vi.fn()} />,
    );
    await waitFor(() =>
      expect((screen.getByRole("button", { name: "سدّد دفعة" }) as HTMLButtonElement).disabled).toBe(false),
    );
    fireEvent.click(screen.getByRole("button", { name: "سدّد دفعة" }));
    await screen.findByText("طريقة الدفع");
    fireEvent.change(screen.getByLabelText("المبلغ (ج.م)"), { target: { value: "1.00" } });
    fireEvent.click(screen.getByRole("button", { name: "احسب التوزيع" }));
    await waitFor(() => expect(screen.getByRole("button", { name: "تأكيد الدفع" })).toBeTruthy());
    expect(toastMock).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "تأكيد الدفع" }));
    await waitFor(() =>
      expect(toastMock).toHaveBeenCalledWith({
        kind: "warning",
        title: "الرصيد منخفض",
        message: "رصيد الخزنة الرئيسية أقل من المبلغ",
      }),
    );
  });
});

describe("SupplierDetails: قاعدة عمود IMEI في بنود الفاتورة", () => {
  afterEach(cleanup);

  const IMEI = "490154203237518";
  const product = {
    id: 11, phone_id: null, product_name: "شاحن",
    phone_brand: null, phone_model: null, imei: null,
    qty: 2, unit_cost: 5000, line_total: 10000,
  };
  const phone = {
    id: 12, phone_id: 5, product_name: null,
    phone_brand: "سامسونج", phone_model: "A54", imei: IMEI,
    qty: 1, unit_cost: 14000, line_total: 14000,
  };
  const phoneWithoutImei = { ...phone, imei: null };

  async function renderAndOpenInvoice(items: unknown[]) {
    purchaseItemsForTest = items;
    render(
      <SupplierDetails supplier={supplier} onBack={vi.fn()} onEdit={vi.fn()} />,
    );
    fireEvent.click(await screen.findByRole("button", { name: "عرض" }));
    await screen.findByText("الصنف");
  }

  /** Data rows of the expanded invoice table, via its IMEI header cell. */
  function detailRows() {
    const header = screen.getByRole("columnheader", { name: "IMEI" });
    const table = header.closest("table")!;
    return within(table).getAllByRole("row").slice(1);
  }

  function imeiCell(row: HTMLElement) {
    const tr = row as HTMLTableRowElement;
    const headers = Array.from(tr.closest("table")!.querySelectorAll("th")).map(
      (th) => th.textContent?.trim(),
    );
    return tr.cells[headers.indexOf("IMEI")];
  }

  function categoryCell(row: HTMLElement) {
    const tr = row as HTMLTableRowElement;
    const headers = Array.from(tr.closest("table")!.querySelectorAll("th")).map(
      (th) => th.textContent?.trim(),
    );
    return tr.cells[headers.indexOf("التصنيف")];
  }

  it("فاتورة بلا هواتف: بدون عمود IMEI", async () => {
    await renderAndOpenInvoice([product]);
    expect(screen.queryByRole("columnheader", { name: "IMEI" })).toBeNull();
  });

  it("هواتف فقط: العمود ظاهر ويعرض الرقم", async () => {
    await renderAndOpenInvoice([phone]);
    expect(screen.getByRole("columnheader", { name: "IMEI" })).toBeTruthy();
    expect(imeiCell(detailRows()[0]!)?.textContent?.replace(/,/g, "")).toContain(IMEI);
  });

  it("مختلطة: العمود ظاهر وشرطة لغير الهواتف", async () => {
    await renderAndOpenInvoice([product, phone]);
    expect(screen.getByRole("columnheader", { name: "IMEI" })).toBeTruthy();
    const rows = detailRows();
    expect(imeiCell(rows[0]!)?.textContent).toContain("—");
    expect(imeiCell(rows[1]!)?.textContent?.replace(/,/g, "")).toContain(IMEI);
  });

  it("هاتف بدون IMEI: العمود ظاهر وشرطة في الخلية", async () => {
    await renderAndOpenInvoice([phoneWithoutImei]);
    expect(screen.getByRole("columnheader", { name: "IMEI" })).toBeTruthy();
    expect(imeiCell(detailRows()[0]!)?.textContent).toContain("—");
  });

  it("عمود التصنيف: اسم تصنيف المنتج، وهواتف للهاتف، وشرطة بلا تصنيف", async () => {
    await renderAndOpenInvoice([
      { ...product, category_name: "شواحن" },
      { ...product, id: 13, product_name: "غطاء", category_name: null },
      phone,
    ]);
    expect(screen.getByRole("columnheader", { name: "التصنيف" })).toBeTruthy();
    const rows = detailRows();
    expect(categoryCell(rows[0]!)?.textContent).toBe("شواحن");
    expect(categoryCell(rows[1]!)?.textContent).toBe("—");
    expect(categoryCell(rows[2]!)?.textContent).toBe("هواتف");
  });
});
