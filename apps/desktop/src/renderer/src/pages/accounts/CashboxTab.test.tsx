// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { CashboxTab } from "./CashboxTab";
import type { Account } from "./shared";

const apiMock = vi.hoisted(() => vi.fn());

vi.mock("../../lib/api", () => ({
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

vi.mock("../../lib/useOwner", () => ({
  useOwner: () => ({
    active: true,
    run: async <T,>(action: () => Promise<T>) => action(),
    request: async () => true,
    close: vi.fn(),
  }),
}));

vi.mock("../../components/Toast", () => ({
  useToast: () => ({ toast: vi.fn() }),
}));

const accounts: Account[] = [
  { code: "shop", name: "خزنة المحل", type: "cash", balance: 10000 },
  { code: "repair", name: "خزنة الصيانة", type: "cash", balance: -500 },
  { code: "main", name: "الخزنة الرئيسية", type: "cash", balance: 90000 },
  {
    code: "services",
    name: "خزنة الخدمات",
    type: "cash",
    is_service: true,
    balance: 5000,
  },
  {
    code: "w1",
    name: "محفظتي",
    type: "wallet",
    brand: "vodafone",
    identifier: "01000000001",
    holder_name: "أحمد",
    is_active: true,
    is_service: false,
    balance: 10000,
  },
  {
    code: "w2",
    name: "محفظتي",
    type: "instapay",
    brand: "instapay",
    identifier: "shop@bank",
    holder_name: "أحمد",
    is_active: true,
    is_service: false,
    balance: 25000,
  },
  {
    code: "sw",
    name: "محفظة الخدمات",
    type: "wallet",
    identifier: "01000000009",
    holder_name: "منى",
    is_active: true,
    is_service: true,
    balance: 7000,
  },
  {
    code: "inactive",
    name: "محفظة قديمة",
    type: "wallet",
    identifier: "01000000008",
    is_active: false,
    balance: 99999,
  },
];

const emptyLedger = { items: [], total: 0, page: 1, pageSize: 25, balance: 0 };

describe("CashboxTab", () => {
  beforeEach(() => {
    apiMock.mockReset();
    apiMock.mockImplementation(async () => emptyLedger);
  });
  afterEach(cleanup);

  it("groups five cards and sums payment and service wallets separately", async () => {
    render(<CashboxTab accounts={accounts} onChanged={vi.fn()} />);

    const wallets = await screen.findByRole("button", {
      name: /المحافظ الإلكترونية/,
    });
    const services = screen.getByRole("button", { name: /الخدمات/ });
    expect(within(wallets).getByText("350.00 ج.م")).toBeTruthy();
    expect(within(wallets).getByText("2")).toBeTruthy();
    expect(within(services).getByText("120.00 ج.م")).toBeTruthy();
    expect(within(services).getByText("2")).toBeTruthy();
    const repair = screen.getByRole("button", { name: /خزنة الصيانة/ });
    expect(within(repair).getByText(/-5.00 ج.م/).className).toContain("text-red-600");
  });

  it("lists account details, excludes inactive and service wallets from payment wallets", async () => {
    const user = userEvent.setup();
    render(<CashboxTab accounts={accounts} onChanged={vi.fn()} />);

    await user.click(await screen.findByRole("button", { name: /المحافظ الإلكترونية/ }));
    expect(screen.getAllByText("محفظتي")).toHaveLength(2);
    await screen.findByText("01000000001");
    await screen.findByText("shop@bank");
    expect(screen.queryByText("01000000009")).toBeNull();
    expect(screen.queryByText("01000000008")).toBeNull();
    expect(screen.getAllByText("أحمد")).toHaveLength(2);
    expect(screen.getAllByText("للدفع")).toHaveLength(2);

    await user.click(screen.getByRole("button", { name: "رجوع" }));
    await user.click(screen.getByRole("button", { name: /الخدمات/ }));
    await screen.findByText("01000000009");
    expect(screen.getAllByText("خدمات")).toHaveLength(2);
    expect(screen.queryByText("01000000001")).toBeNull();
  });

  it("opens the ledger for a chosen wallet account", async () => {
    const user = userEvent.setup();
    render(<CashboxTab accounts={accounts} onChanged={vi.fn()} />);

    await user.click(await screen.findByRole("button", { name: /المحافظ الإلكترونية/ }));
    await user.click(await screen.findByRole("button", { name: /01000000001/ }));

    await screen.findByText(/حركات الخزنة/);
    await screen.findByRole("button", { name: "تسوية يدوية" });
    await waitFor(() =>
      expect(
        apiMock.mock.calls.some(([url]) => String(url).startsWith("/accounts/w1/transactions?")),
      ).toBe(true),
    );
  });

  it("opens the ledger directly for a single-account group", async () => {
    const user = userEvent.setup();
    render(<CashboxTab accounts={accounts} onChanged={vi.fn()} />);

    await user.click(await screen.findByRole("button", { name: /خزنة المحل/ }));

    await screen.findByText(/خزنة المحل/);
    await screen.findByRole("button", { name: "تسوية يدوية" });
    await waitFor(() =>
      expect(
        apiMock.mock.calls.some(([url]) => String(url).startsWith("/accounts/shop/transactions?")),
      ).toBe(true),
    );
  });
});
