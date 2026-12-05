// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { PartyPaymentDialog } from "./PartyPaymentDialog";

const apiMock = vi.hoisted(() => vi.fn());
const toastMock = vi.hoisted(() => vi.fn());

vi.mock("../lib/api", () => ({
  api: (...args: unknown[]) => apiMock(...args),
  ApiRequestError: class ApiRequestError extends Error {
    status: number;
    code: string;
    messageAr: string;
    constructor(status: number, code: string, messageAr: string) {
      super(code);
      this.status = status;
      this.code = code;
      this.messageAr = messageAr;
    }
  },
}));
vi.mock("./Toast", () => ({ useToast: () => ({ toast: toastMock }) }));

const methods = [
  {
    code: "shop",
    name: "خزنة المحل",
    type: "cash",
    identifier: null,
    brand: null,
    holder_name: null,
    balance: 100_000,
  },
  {
    code: "wallet1",
    name: "محفظة اختبار",
    type: "wallet",
    identifier: "01000000000",
    brand: null,
    holder_name: null,
    balance: 100_000,
  },
];

function bodyOf(call: unknown[]): Record<string, unknown> {
  const options = call[1] as { body?: Record<string, unknown> } | undefined;
  return options?.body ?? {};
}

describe("PartyPaymentDialog", () => {
  afterEach(() => {
    cleanup();
    apiMock.mockReset();
    toastMock.mockReset();
  });

  it("offers the accounts, refuses a sum that does not match, then sends the split on commit", async () => {
    apiMock.mockImplementation(
      async (url: string, options?: { body?: Record<string, unknown> }) => {
        if (String(url).startsWith("/accounts/payment-methods")) return methods;
        if (String(url) === "/suppliers/5/payments") {
          const body = options?.body ?? {};
          return body.dry_run
            ? {
                dry_run: true,
                allocations: [{ doc_id: 3, invoice_number: 21, amount: 10_000 }],
              }
            : {
                dry_run: false,
                allocations: [{ doc_id: 3, invoice_number: 21, amount: 10_000 }],
                transaction_id: 44,
              };
        }
        return {};
      },
    );

    render(
      <PartyPaymentDialog
        kind="supplier"
        partyId={5}
        partyName="مورد النور"
        remaining={10_000}
        initialAmount={10_000}
        onClose={vi.fn()}
      />,
    );

    await screen.findByText("طريقة الدفع");
    expect(screen.getAllByText(/الرصيد:/).length).toBeGreaterThanOrEqual(1);
    const methodsCall = apiMock.mock.calls.find((call) =>
      String(call[0]).startsWith("/accounts/payment-methods"),
    );
    expect(String(methodsCall?.[0])).toContain("include_main=1");

    // Split across drawer + wallet, then deliberately leave the sum above the amount.
    fireEvent.click(screen.getByRole("button", { name: /دفع بأكثر من وسيلة/ }));
    const selects = screen.getAllByRole("combobox");
    fireEvent.change(selects[1]!, { target: { value: "wallet1" } });
    const parts = screen.getAllByLabelText("المبلغ");
    expect(parts).toHaveLength(2);
    fireEvent.change(parts[0]!, { target: { value: "60" } });
    fireEvent.change(parts[1]!, { target: { value: "50" } });

    fireEvent.click(screen.getByRole("button", { name: "احسب التوزيع" }));
    expect(await screen.findByText(/مجموع الأجزاء/)).toBeTruthy();
    expect(
      apiMock.mock.calls.some((call) => String(call[0]) === "/suppliers/5/payments"),
    ).toBe(false);

    // Fixing the second part clears the error and the preview posts the two splits.
    fireEvent.change(parts[1]!, { target: { value: "40" } });
    fireEvent.click(screen.getByRole("button", { name: "احسب التوزيع" }));
    await screen.findByText("التوزيع المتوقع (الأقدم أولًا):");
    const preview = apiMock.mock.calls.find(
      (call) => String(call[0]) === "/suppliers/5/payments",
    );
    expect(bodyOf(preview!)).toMatchObject({
      amount: 10_000,
      dry_run: true,
      payments: [
        { account: "shop", amount: 6_000 },
        { account: "wallet1", amount: 4_000 },
      ],
    });

    fireEvent.click(screen.getByRole("button", { name: "تأكيد الدفع" }));
    await screen.findByText("تم سداد الدفعة.");
    const commit = apiMock.mock.calls
      .filter((call) => String(call[0]) === "/suppliers/5/payments")
      .at(-1);
    expect(bodyOf(commit!)).toMatchObject({
      amount: 10_000,
      payments: [
        { account: "shop", amount: 6_000 },
        { account: "wallet1", amount: 4_000 },
      ],
    });
    expect(toastMock).toHaveBeenCalledWith({
      kind: "success",
      title: "تم سداد الدفعة",
      message: "",
    });
  }, 20_000);
});
