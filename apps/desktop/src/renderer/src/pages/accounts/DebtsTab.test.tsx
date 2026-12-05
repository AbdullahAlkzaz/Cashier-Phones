// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { PermissionsProvider } from "../../lib/usePermissions";
import { DebtsTab } from "./DebtsTab";

const apiMock = vi.hoisted(() => vi.fn());
const toastMock = vi.hoisted(() => vi.fn());

vi.mock("../../lib/api", () => ({
  api: (...args: unknown[]) => apiMock(...args),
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
vi.mock("../../components/Toast", () => ({ useToast: () => ({ toast: toastMock }) }));

const day = (offset: number) =>
  new Date(Date.now() - offset * 86_400_000).toISOString().slice(0, 10);

function debts(overrides: Record<string, unknown> = {}) {
  return {
    customers: {
      items: [
        {
          id: 1,
          name: "أحمد علي",
          phone: "01012345678",
          remaining: 150_000,
          credit_limit: null,
          oldest_doc_date: day(40),
        },
      ],
      page: 1,
      page_size: 10,
      total: 1,
    },
    suppliers: [
      {
        id: 5,
        name: "مورد النور",
        phone: "0223456789",
        remaining: 80_000,
        oldest_invoice_date: day(35),
        next_due_date: day(-2),
      },
    ],
    suppliers_visible: true,
    repairs: [
      {
        id: 9,
        number: 12,
        customer_name: "سيد",
        customer_phone: "01100000000",
        final_price: 50_000,
        paid: 20_000,
        remaining: 30_000,
        status: "ready",
        price_basis: "estimate",
      },
    ],
    totals: { receivables: 180_000, payables: 80_000 },
    ...overrides,
  };
}

const methods = [
  {
    code: "shop",
    name: "خزنة المحل",
    type: "cash",
    identifier: null,
    brand: null,
    holder_name: null,
    balance: 500_000,
  },
  {
    code: "wallet1",
    name: "محفظة",
    type: "wallet",
    identifier: "01000000000",
    brand: null,
    holder_name: null,
    balance: 100_000,
  },
];

function renderTab(permissions: string[], isOwner = false): ReturnType<typeof render> {
  const node: ReactNode = <DebtsTab />;
  return render(
    <PermissionsProvider permissions={permissions} isOwner={isOwner}>
      {node}
    </PermissionsProvider>,
  );
}

function bodyOf(call: unknown[]): Record<string, unknown> {
  const options = call[1] as { body?: Record<string, unknown> } | undefined;
  return options?.body ?? {};
}

describe("DebtsTab", () => {
  beforeEach(() => {
    apiMock.mockReset();
    toastMock.mockReset();
    apiMock.mockImplementation(async (url: string) => {
      if (url.startsWith("/accounts/debts")) return debts();
      if (url.startsWith("/accounts/payment-methods")) return methods;
      return {};
    });
  });
  afterEach(cleanup);

  it("shows the two cards, every row with its amount and age badge, and hides a single-page pager", async () => {
    renderTab([], true);
    await screen.findByText("أحمد علي");

    expect(screen.getByText("لينا عند الناس")).toBeTruthy();
    expect(screen.getByText("علينا للموردين")).toBeTruthy();
    expect(screen.getByText("01012345678")).toBeTruthy();
    expect(screen.getByText("مورد النور")).toBeTruthy();
    expect(screen.getByText("0223456789")).toBeTruthy();
    expect(screen.getByText(/مستحق يوم/)).toBeTruthy();
    expect(screen.getAllByText("متأخر")).toHaveLength(2);
    expect(screen.getAllByText(/أقدم دين من \d+ يوم/).length).toBeGreaterThanOrEqual(2);
    expect(screen.getByText("1,500")).toBeTruthy();
    expect(screen.getAllByText("800").length).toBeGreaterThanOrEqual(1);
    expect(screen.getAllByText("300").length).toBeGreaterThanOrEqual(1);
    expect(screen.getByText("جاهزة للتسليم · على التقدير")).toBeTruthy();
    // One page of customers, repairs and suppliers: no pager at all.
    expect(screen.queryByText(/صفحة 1 من/)).toBeNull();
  });

  it("shows one short line per empty column", async () => {
    apiMock.mockImplementation(async (url: string) => {
      if (url.startsWith("/accounts/debts"))
        return debts({
          customers: { items: [], page: 1, page_size: 10, total: 0 },
          suppliers: [],
          repairs: [],
          totals: { receivables: 0, payables: 0 },
        });
      return [];
    });
    renderTab([], true);
    await waitFor(() => expect(screen.getAllByText("لا يوجد")).toHaveLength(3));
  });

  it("hides supplier balances from a session without tab.suppliers.account", async () => {
    apiMock.mockImplementation(async (url: string) => {
      if (url.startsWith("/accounts/debts"))
        return debts({ suppliers: [], suppliers_visible: false, totals: { receivables: 180_000, payables: 0 } });
      return [];
    });
    renderTab(["tab.accounts.debts", "action.customer.collect"]);
    await screen.findByText("أحمد علي");
    expect(screen.queryByText("علينا للموردين")).toBeNull();
    expect(screen.queryByText("ديون الموردين")).toBeNull();
    expect(screen.getByText("لينا عند الناس")).toBeTruthy();
  });

  it("previews and commits a customer collection from the payment panel, then prints the receipt", async () => {
    apiMock.mockImplementation(async (url: string, options?: { body?: Record<string, unknown> }) => {
      if (url.startsWith("/accounts/debts")) return debts();
      if (url.startsWith("/accounts/payment-methods")) return methods;
      if (url === "/customers/1/collections") {
        const body = options?.body ?? {};
        if (body.dry_run)
          return {
            dry_run: true,
            allocations: [
              { doc_id: 7, doc_type: "sales_invoice", number: 7, date: day(40), amount: 150_000 },
            ],
          };
        return {
          dry_run: false,
          allocations: [
            { doc_id: 7, doc_type: "sales_invoice", number: 7, date: day(40), amount: 150_000 },
          ],
          transaction_id: 99,
        };
      }
      return {};
    });
    renderTab([], true);
    await screen.findByText("أحمد علي");

    fireEvent.click(screen.getAllByRole("button", { name: "استلم دفعة" })[0]!);
    await screen.findByText("طريقة الدفع");
    expect(screen.getByText(/الرصيد:/)).toBeTruthy();
    expect(screen.getByDisplayValue("1500")).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "احسب التوزيع" }));
    await screen.findByText("فاتورة بيع #7");

    const preview = apiMock.mock.calls.find((call) => call[0] === "/customers/1/collections");
    expect(bodyOf(preview!)).toMatchObject({
      amount: 150_000,
      dry_run: true,
      payments: [{ account: "shop", amount: 150_000 }],
    });

    fireEvent.click(screen.getByRole("button", { name: "تأكيد الاستلام" }));
    await screen.findByText("تم استلام الدفعة.");

    const commit = apiMock.mock.calls.filter((call) => call[0] === "/customers/1/collections").at(-1);
    expect(bodyOf(commit!)).toMatchObject({
      amount: 150_000,
      payments: [{ account: "shop", amount: 150_000 }],
      expected_allocations: [{ doc_type: "sales_invoice", doc_id: 7, amount: 150_000 }],
    });

    fireEvent.click(screen.getByRole("button", { name: /اطبع إيصال/ }));
    await waitFor(() =>
      expect(apiMock.mock.calls.some((call) => call[0] === "/print/customers/1/collections/99")).toBe(true),
    );
  });

  it("asks for the main safe only in the supplier dialog and sends the split on commit", async () => {
    apiMock.mockImplementation(async (url: string, options?: { body?: Record<string, unknown> }) => {
      if (url.startsWith("/accounts/debts")) return debts();
      if (url.startsWith("/accounts/payment-methods")) return methods;
      if (url === "/suppliers/5/payments") {
        const body = options?.body ?? {};
        return body.dry_run
          ? { dry_run: true, allocations: [{ doc_id: 3, invoice_number: 21, amount: 80_000 }] }
          : {
              dry_run: false,
              allocations: [{ doc_id: 3, invoice_number: 21, amount: 80_000 }],
              transaction_id: 44,
            };
      }
      return {};
    });
    renderTab([], true);
    await screen.findByText("مورد النور");

    fireEvent.click(screen.getByRole("button", { name: "سدّد دفعة" }));
    await screen.findByText("طريقة الدفع");
    const methodsCall = apiMock.mock.calls.find((call) =>
      String(call[0]).startsWith("/accounts/payment-methods"),
    );
    expect(String(methodsCall?.[0])).toContain("include_main=1");

    // Split the payment: drawer 500 + wallet 300 (of 800).
    fireEvent.click(screen.getByRole("button", { name: /دفع بأكثر من وسيلة/ }));
    const selects = screen.getAllByRole("combobox");
    fireEvent.change(selects[1]!, { target: { value: "wallet1" } });
    const amountInputs = screen.getAllByLabelText("المبلغ");
    expect(amountInputs).toHaveLength(2);
    fireEvent.change(amountInputs[0]!, { target: { value: "500" } });
    fireEvent.change(amountInputs[1]!, { target: { value: "300" } });

    fireEvent.click(screen.getByRole("button", { name: "احسب التوزيع" }));
    await screen.findByText("فاتورة شراء #21");
    const preview = apiMock.mock.calls.find((call) => call[0] === "/suppliers/5/payments");
    expect(bodyOf(preview!)).toMatchObject({
      amount: 80_000,
      dry_run: true,
      payments: [
        { account: "shop", amount: 50_000 },
        { account: "wallet1", amount: 30_000 },
      ],
    });

    fireEvent.click(screen.getByRole("button", { name: "تأكيد الدفع" }));
    await screen.findByText("تم سداد الدفعة.");
  });
});
