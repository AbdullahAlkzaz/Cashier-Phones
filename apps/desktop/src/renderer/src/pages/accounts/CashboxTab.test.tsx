// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { PermissionsProvider } from "../../lib/usePermissions";
import { CashboxTab, groupAccounts } from "./CashboxTab";
import { BalanceArrow } from "./shared";
import type { Account } from "./shared";

const apiMock = vi.hoisted(() => vi.fn());
const toastMock = vi.hoisted(() => vi.fn());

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

vi.mock("../../components/Toast", () => ({
  useToast: () => ({ toast: toastMock }),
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
const activity = (id: number, accountCode = "shop") => ({
  id,
  at: `2026-11-27 0${id}:00:00`,
  account_code: accountCode,
  account_name: accountCode === "shop" ? "خزنة المحل" : "خزنة الصيانة",
  direction: "in" as const,
  amount: 100 * id,
  kind: "sale",
  description: `حركة ${id}`,
  expense_category: null,
});
const debts = [
  { id: 1, name: "مورد قديم", remaining: 50000, oldest_invoice_date: "2026-01-01" },
  { id: 2, name: "مورد وسط", remaining: 30000, oldest_invoice_date: "2026-02-01" },
  { id: 3, name: "مورد حديث", remaining: 10000, oldest_invoice_date: "2026-03-01" },
  { id: 4, name: "مورد رابع", remaining: 5000, oldest_invoice_date: "2026-04-01" },
];

function mockLoads() {
  apiMock.mockImplementation(async (url: string) => {
    const value = String(url);
    if (value.startsWith("/suppliers/debts")) return debts;
    if (value.startsWith("/accounts/activity")) return { items: [] };
    return emptyLedger;
  });
}

describe("BalanceArrow", () => {
  it("uses up, down and dash with accessible labels; colour is not the only signal", () => {
    const { container: positive } = render(<BalanceArrow value={100} />);
    const up = positive.querySelector("svg")!;
    expect(up.getAttribute("aria-label")).toBe("رصيد موجب");
    expect(up.getAttribute("class")).toContain("text-emerald-700");

    const { container: negative } = render(<BalanceArrow value={-100} />);
    const down = negative.querySelector("svg")!;
    expect(down.getAttribute("aria-label")).toBe("رصيد سالب");
    expect(down.getAttribute("class")).toContain("text-red-600");
    expect(down.querySelector("title")?.textContent).toBe("رصيد سالب — راجع الرصيد الافتتاحي");

    const { container: zero } = render(<BalanceArrow value={0} />);
    const dash = zero.querySelector("svg")!;
    expect(dash.getAttribute("aria-label")).toBe("رصيد صفر");
    expect(dash.getAttribute("class")).toContain("text-slate-400");
    cleanup();
  });
});

describe("CashboxTab", () => {
  beforeEach(() => {
    apiMock.mockReset();
    toastMock.mockReset();
    mockLoads();
  });
  afterEach(cleanup);

  it("groups five cards in order and shows arrows on every card", async () => {
    render(<CashboxTab accounts={accounts} onChanged={vi.fn()} />);

    const cards = await screen.findAllByRole("button", { pressed: false });
    const names = cards.slice(0, 5).map((card) => card.textContent ?? "");
    expect(names[0]).toContain("الخزنة الرئيسية");
    expect(names[1]).toContain("خزنة المحل");
    expect(names[2]).toContain("خزنة الصيانة");
    expect(names[3]).toContain("المحافظ الإلكترونية");
    expect(names[4]).toContain("الخدمات");

    const main = cards[0]!;
    expect(main.className).toContain("sm:row-span-2");
    expect(main.querySelector("span.inline-flex")?.textContent).toMatch(/900\s+ج\.م/);
    expect(main.querySelector('[aria-label="رصيد موجب"]')).toBeTruthy();
    const repair = cards[2]!;
    expect(repair.querySelector("span.inline-flex")?.textContent).toMatch(/-5\s+ج\.م/);
    expect(repair.querySelector('[aria-label="رصيد سالب"]')).toBeTruthy();
    expect(repair.querySelector("title")?.textContent).toBe("رصيد سالب — راجع الرصيد الافتتاحي");
    const wallets = cards[3]!;
    expect(wallets.querySelector("span.inline-flex")?.textContent).toMatch(/350\s+ج\.م/);
    expect(wallets.querySelector('[aria-label="رصيد موجب"]')).toBeTruthy();
    const services = cards[4]!;
    expect(services.querySelector("span.inline-flex")?.textContent).toMatch(/120\s+ج\.م/);
    expect(services.querySelector('[aria-label="رصيد موجب"]')).toBeTruthy();
    expect(groupAccounts(accounts).map((g) => g.key)).toEqual([
      "shop",
      "repair",
      "wallets",
      "services",
      "main",
    ]);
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

    expect(screen.getAllByText(/خزنة المحل|محفظتي/).length).toBeGreaterThan(0);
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

    expect(screen.getAllByText(/خزنة المحل/).length).toBeGreaterThan(0);
    await screen.findByRole("button", { name: "تسوية يدوية" });
    await waitFor(() =>
      expect(
        apiMock.mock.calls.some(([url]) => String(url).startsWith("/accounts/shop/transactions?")),
      ).toBe(true),
    );
  });

  it("shows supplier debts total, top three in order, and the empty states", async () => {
    const user = userEvent.setup();
    const onOpenSuppliers = vi.fn();
    render(
      <CashboxTab
        accounts={accounts}
        onChanged={vi.fn()}
        onOpenSuppliers={onOpenSuppliers}
      />,
    );

    const panel = await screen.findByText("الديون المستحقة");
    const box = panel.closest("div")!.parentElement!;
    expect([...box.querySelectorAll("span.inline-flex")].some((node) => /950\s+ج\.م/.test(node.textContent ?? ""))).toBe(true);
    const names = within(box)
      .getAllByRole("button")
      .map((button) => button.textContent ?? "");
    expect(names.some((name) => name.includes("مورد قديم"))).toBe(true);
    expect(names.some((name) => name.includes("مورد وسط"))).toBe(true);
    expect(names.some((name) => name.includes("مورد حديث"))).toBe(true);
    expect(names.some((name) => name.includes("مورد رابع"))).toBe(false);
    expect(within(box).getByText("أقدم فاتورة غير مدفوعة: 2026-01-01")).toBeTruthy();
    await user.click(within(box).getByRole("button", { name: /كل الموردين/ }));
    expect(onOpenSuppliers).toHaveBeenCalledWith();
    await user.click(within(box).getByRole("button", { name: /مورد وسط/ }));
    expect(onOpenSuppliers).toHaveBeenCalledWith(2);
    expect(screen.getByText("لا توجد مصروفات دورية بعد")).toBeTruthy();
  });

  it("defaults to the all-accounts live feed and filters by clicking a card", async () => {
    apiMock.mockImplementation(async (url: string) => {
      const value = String(url);
      if (value.startsWith("/suppliers/debts")) return debts;
      if (value.startsWith("/accounts/activity")) return { items: [activity(2)] };
      return emptyLedger;
    });
    const user = userEvent.setup();
    render(<CashboxTab accounts={accounts} onChanged={vi.fn()} />);

    await screen.findByText("حركة 2");
    expect(await screen.findByText("مباشر")).toBeTruthy();
    expect(screen.queryByText("الرصيد بعد الحركة")).toBeNull();
    expect(apiMock.mock.calls.some(([url]) => String(url).startsWith("/accounts/activity"))).toBe(true);

    await user.click(await screen.findByRole("button", { name: /خزنة المحل/ }));
    await waitFor(() =>
      expect(
        apiMock.mock.calls.some(([url]) => String(url).startsWith("/accounts/shop/transactions?")),
      ).toBe(true),
    );
    await user.click(await screen.findByRole("button", { name: "كل الحسابات" }));
  });

  it("merges polled rows without duplicates, and stops when hidden, paged or date-filtered", async () => {
    vi.useFakeTimers();
    try {
      apiMock.mockImplementation(async (url: string) => {
        const value = String(url);
        if (value.startsWith("/suppliers/debts")) return debts;
        if (value.startsWith("/accounts/activity")) {
          if (value.includes("after_id=2")) return { items: [activity(3)] };
          return { items: [activity(2)] };
        }
        return emptyLedger;
      });
      render(<CashboxTab accounts={accounts} onChanged={vi.fn()} />);
      await act(async () => {
        await Promise.resolve();
      });
      screen.getByText("حركة 2");

      Object.defineProperty(document, "hidden", { value: true, configurable: true });
      await act(async () => {
        vi.advanceTimersByTime(10_000);
      });
      expect(screen.queryByText("حركة 3")).toBeNull();
      Object.defineProperty(document, "hidden", { value: false, configurable: true });
      await act(async () => {
        vi.advanceTimersByTime(10_000);
      });
      screen.getByText("حركة 3");
      expect(screen.getAllByText("حركة 2")).toHaveLength(1);
      expect(apiMock.mock.calls.some(([url]) => String(url).includes("after_id=2"))).toBe(true);
      cleanup();

      apiMock.mockClear();
      render(<CashboxTab accounts={accounts} onChanged={vi.fn()} />);
      await act(async () => {
        await Promise.resolve();
      });
      fireEvent.click(screen.getByRole("button", { name: /خزنة المحل/ }));
      await act(async () => {
        vi.advanceTimersByTime(30_000);
      });
      expect(apiMock.mock.calls.some(([url]) => String(url).includes("after_id="))).toBe(false);
      cleanup();

      apiMock.mockClear();
      render(<CashboxTab accounts={accounts} onChanged={vi.fn()} />);
      await act(async () => {
        await Promise.resolve();
      });
      fireEvent.change(screen.getByLabelText("من تاريخ"), { target: { value: "2026-11-27" } });
      await act(async () => {
        vi.advanceTimersByTime(30_000);
      });
      expect(apiMock.mock.calls.some(([url]) => String(url).includes("after_id="))).toBe(false);
    } finally {
      vi.useRealTimers();
      Object.defineProperty(document, "hidden", { value: false, configurable: true });
    }
  });

  it("posts a numbered drawer deposit and shows only the receipt to the cashier", async () => {
    apiMock.mockImplementation(async (url: string, options?: { method?: string }) => {
      const value = String(url);
      if (options?.method === "POST") return { number: 7 };
      if (value.startsWith("/suppliers/debts")) return debts;
      if (value.startsWith("/accounts/activity")) return { items: [] };
      return emptyLedger;
    });
    render(<CashboxTab accounts={accounts} onChanged={vi.fn()} />);
    fireEvent.click(screen.getByRole("button", { name: /خزنة المحل/ }));
    fireEvent.click(screen.getByRole("button", { name: "إيداع في الخزنة الرئيسية" }));

    const submit = screen.getByRole("button", { name: "تسجيل الإيداع" });
    fireEvent.click(submit);
    screen.getByText(/مشكلة لازم تتصلح/);
    expect(apiMock.mock.calls.some(([, options]) => options?.method === "POST")).toBe(false);
    expect((submit as HTMLButtonElement).disabled).toBe(false);

    fireEvent.change(screen.getByLabelText("المبلغ المُودَع (ج.م)"), {
      target: { value: "10.00" },
    });
    fireEvent.click(submit);
    await act(async () => {
      await Promise.resolve();
    });
    expect(
      apiMock.mock.calls.find(([, options]) => options?.method === "POST")?.[1]?.body,
    ).toEqual({ from: "shop", amount: 1000, note: undefined });
    expect(toastMock).toHaveBeenCalledWith({
      kind: "success",
      title: "تم الإيداع — إيصال رقم 7",
      message: "",
    });
  });

  it("hides deposit and adjustment actions without permissions", async () => {
    const user = userEvent.setup();
    render(
      <PermissionsProvider permissions={[]} isOwner={false}>
        <CashboxTab accounts={accounts} onChanged={vi.fn()} />
      </PermissionsProvider>,
    );

    await user.click(await screen.findByRole("button", { name: /خزنة المحل/ }));
    expect(screen.queryByRole("button", { name: "إيداع في الخزنة الرئيسية" })).toBeNull();
    expect(screen.queryByRole("button", { name: "تسوية يدوية" })).toBeNull();
  });
});
