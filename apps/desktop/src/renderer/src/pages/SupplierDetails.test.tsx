// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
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
