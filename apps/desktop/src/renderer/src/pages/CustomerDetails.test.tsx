// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import {
  customerStatementSchema,
  customerSummarySchema,
} from "@cashier/shared";
import { PermissionsProvider } from "../lib/usePermissions";
import { CustomerDetails } from "./CustomerDetails";

const apiMock = vi.hoisted(() => vi.fn());
const toastMock = vi.hoisted(() => vi.fn());

vi.mock("../lib/api", () => ({
  api: (...args: unknown[]) => apiMock(...args),
  apiParsed: async (
    url: string,
    schema: { parse: (value: unknown) => unknown },
  ) => schema.parse(await apiMock(url)),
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
vi.mock("../components/Toast", () => ({ useToast: () => ({ toast: toastMock }) }));

const customer = {
  id: 1,
  name: "أحمد",
  phone: "01012345678",
  notes: null,
  is_active: 1,
  credit_limit: 100000,
  remaining: 20000,
};

const summary = customerSummarySchema.parse({
  customer: { id: 1, name: customer.name },
  stats: {
    invoice_count: 1,
    opening_count: 0,
    sales_total: 25000,
    openings_total: 0,
    collected: 5000,
    returned: 0,
    remaining: 20000,
    credit_limit: 100000,
  },
});

const statement = customerStatementSchema.parse({
  customer: { id: 1, name: customer.name, phone: customer.phone },
  documents: [
    {
      id: 4,
      doc_type: "sales_invoice",
      number: 12,
      date: "2026-11-18",
      total: 25000,
      paid: 5000,
      returned: 0,
      remaining: 20000,
    },
  ],
  total_remaining: 20000,
  lines: [
    {
      key: "sale-1",
      date: "2026-11-18",
      at: "2026-11-18T13:45:00Z",
      type: "sale",
      number: 12,
      amount: 25000,
      balance_after: 25000,
      method: null,
      method_code: null,
      status: "unpaid",
      recorder: null,
      note: null,
    },
    {
      key: "payment-1",
      date: "2026-11-22",
      at: "2026-11-22T10:00:00Z",
      type: "payment",
      number: null,
      amount: -5000,
      balance_after: 20000,
      method: "خزنة المحل",
      method_code: "shop",
      status: "paid",
      recorder: "أمينة",
      note: "دفعة أولى",
    },
  ],
  cards: {
    sales: 25000,
    openings: 0,
    returns: 0,
    collected: 5000,
    remaining: 20000,
  },
});

function renderDetails() {
  return render(
    <PermissionsProvider permissions={["action.customer.collect"]} isOwner>
      <CustomerDetails
        customer={customer}
        onBack={vi.fn()}
        onEdit={vi.fn()}
      />
    </PermissionsProvider>,
  );
}

describe("كشف حساب العميل وتحصيله", () => {
  const paymentMethods = [
    {
      code: "shop",
      name: "خزنة المحل",
      type: "cash",
      identifier: null,
      brand: null,
      holder_name: null,
    },
  ];

  beforeEach(() => {
    apiMock.mockReset();
    toastMock.mockReset();
    apiMock.mockImplementation(async (url: string) => {
      const path = String(url);
      if (path.includes("/accounts/payment-methods")) return paymentMethods;
      if (path.includes("/summary")) return summary;
      if (path.includes("/statement")) return statement;
      return {};
    });
  });
  afterEach(cleanup);

  it("يعرض الباقي بوضوح وكشفًا بplain Arabic دون مصطلحات محاسبية", async () => {
    renderDetails();
    const remainingLabel = await screen.findByText("باقي عليه");
    const card = remainingLabel.parentElement!.parentElement!;
    expect(card.className).toContain("bg-red-600");
    expect(card.textContent).toContain("200");
    expect(screen.getByRole("button", { name: "استلم دفعة" })).toBeTruthy();

    const saleRow = await screen.findByTestId("customer-statement-sale-1");
    expect(saleRow.textContent).toContain("فاتورة بيع #12");
    expect(saleRow.textContent).toContain("18 نوفمبر");
    expect(saleRow.textContent).toContain("عليه باقي");
    const paymentRow = await screen.findByTestId("customer-statement-payment-1");
    expect(paymentRow.textContent).toContain("دفعة استُلمت");
    expect(paymentRow.textContent).toContain("دفعة أولى");
    expect(paymentRow.textContent).toContain("نقدي");
  });

  it("المعاينة أولًا ثم الاعتماد، بلا تحذير رصيد، مع طباعة الإيصال", async () => {
    type CollectionBody = {
      dry_run?: boolean;
      amount?: number;
      payments?: unknown;
      expected_allocations?: Array<{ doc_id: number; doc_type: string; amount: number }>;
    };
    const calls: Array<{ url: string; body?: CollectionBody }> = [];
    apiMock.mockImplementation(
      async (
        url: string,
        options?: {
          method?: string;
          body?: CollectionBody;
        },
      ) => {
        const path = String(url);
        if (path.includes("/accounts/payment-methods")) return paymentMethods;
        if (path.includes("/summary")) return summary;
        if (path.includes("/statement")) return statement;
        if (path.includes("/collections")) {
          calls.push({ url: path, body: options?.body });
          return {
            dry_run: options?.body?.dry_run === true,
            allocations: [
              {
                doc_id: 4,
                doc_type: "sales_invoice",
                number: 12,
                date: "2026-11-18",
                amount: 10000,
              },
            ],
            transaction_id: options?.body?.dry_run ? undefined : 77,
          };
        }
        return {};
      },
    );

    renderDetails();
    fireEvent.click(await screen.findByRole("button", { name: "استلم دفعة" }));
    fireEvent.change(await screen.findByLabelText("المبلغ (ج.م)"), {
      target: { value: "100" },
    });
    fireEvent.click(screen.getByRole("button", { name: "احسب التوزيع" }));

    await waitFor(() =>
      expect(screen.getByRole("button", { name: "تأكيد الاستلام" })).toBeTruthy(),
    );
    expect(screen.getAllByText(/فاتورة بيع #12/).length).toBeGreaterThan(0);
    expect(toastMock).not.toHaveBeenCalled();
    const dry = calls.find((call) => call.body?.dry_run);
    expect(dry?.body?.amount).toBe(10000);

    fireEvent.click(screen.getByRole("button", { name: "تأكيد الاستلام" }));
    await waitFor(() =>
      expect(toastMock).toHaveBeenCalledWith({
        kind: "success",
        title: "تم استلام الدفعة",
        message: "",
      }),
    );
    expect(
      toastMock.mock.calls.some(
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        (call: any[]) => call[0]?.kind === "warning",
      ),
    ).toBe(false);
    const commit = calls.filter((call) => !call.body?.dry_run).at(-1);
    expect(commit?.body?.amount).toBe(10000);
    expect(commit?.body?.expected_allocations).toEqual([
      { doc_id: 4, doc_type: "sales_invoice", amount: 10000 },
    ]);
    expect(commit?.body?.payments).toEqual([{ account: "shop", amount: 10000 }]);

    fireEvent.click(await screen.findByRole("button", { name: /اطبع إيصال/ }));
    await waitFor(() =>
      expect(apiMock).toHaveBeenCalledWith(
        "/print/customers/1/collections/77",
        { method: "POST" },
      ),
    );
  });
});
