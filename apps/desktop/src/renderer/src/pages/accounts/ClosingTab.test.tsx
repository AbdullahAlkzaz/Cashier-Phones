// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { PermissionsProvider } from "../../lib/usePermissions";
import { ClosingTab } from "./ClosingTab";

const apiMock = vi.hoisted(() => vi.fn());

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

vi.mock("../../components/Toast", () => ({
  useToast: () => ({ toast: vi.fn() }),
}));

const account = (over: Record<string, unknown> = {}) => ({
  code: "shop",
  name: "درج المحل",
  type: "cash",
  closed: false,
  closing: null,
  ...over,
});
type ServiceStatus = { accounts: unknown[]; closed: boolean };
const status = (accounts: unknown[], service: ServiceStatus = { accounts: [], closed: true }) => ({
  date: "2026-11-27",
  accounts,
  service,
});

function mockStatus(value: unknown) {
  apiMock.mockImplementation(async (url: string, options?: { method?: string }) => {
    if (options?.method === "POST") return { result: "balanced", difference: 0 };
    return value;
  });
}
function postBody(urlPart: string) {
  return apiMock.mock.calls.find(
    ([url, options]) => String(url).includes(urlPart) && options?.method === "POST",
  )?.[1]?.body as Record<string, unknown> | undefined;
}

describe("ClosingTab", () => {
  beforeEach(() => {
    apiMock.mockReset();
  });
  afterEach(cleanup);

  it("missing amount shows field + summary errors, sends nothing, and leaves the button enabled", async () => {
    mockStatus(status([account()]));
    const onChanged = vi.fn();
    const user = userEvent.setup();
    render(<ClosingTab onChanged={onChanged} />);
    const submit = await screen.findByRole("button", { name: "تقفيل الخزنة" });
    await waitFor(() => expect(apiMock).toHaveBeenCalledTimes(1));

    await user.click(submit);

    await screen.findByText(/مشكلة لازم تتصلح/);
    expect((await screen.findAllByText(/اكتب المبلغ بالأرقام/)).length).toBeGreaterThan(0);
    expect(apiMock).toHaveBeenCalledTimes(1);
    expect(onChanged).not.toHaveBeenCalled();
    expect((submit as HTMLButtonElement).disabled).toBe(false);
  });

  it("shows the counter for cash and not for wallets, with wallet wording", async () => {
    mockStatus(
      status([
        account(),
        account({
          code: "wallet1",
          name: "محفظتي",
          type: "wallet",
          identifier: "01009993570",
        }),
      ]),
    );
    render(<ClosingTab onChanged={vi.fn()} />);

    expect((await screen.findAllByText("عدّ الفلوس")).length).toBe(1);
    await screen.findByText("الرصيد الظاهر في تطبيق المحفظة (ج.م)");
    await screen.findByText("افتح تطبيق المحفظة واكتب الرصيد كما يظهر");
    await screen.findByRole("button", { name: "تقفيل الحساب" });
    const walletCard = screen.getByText("محفظتي").closest("div.bg-white");
    expect(walletCard).toBeTruthy();
    expect(within(walletCard as HTMLElement).queryByText(/الدرج/)).toBeNull();
  });

  it("sends the counter total with denominations", async () => {
    mockStatus(status([account()]));
    const user = userEvent.setup();
    render(<ClosingTab onChanged={vi.fn()} />);

    await user.type(await screen.findByLabelText("200 ج.م"), "2");
    await user.click(screen.getByRole("button", { name: "تقفيل الخزنة" }));
    await user.click(await screen.findByRole("button", { name: "تأكيد التقفيل" }));

    await waitFor(() => expect(postBody("/accounts/closings")).toBeDefined());
    expect(postBody("/accounts/closings")).toMatchObject({
      account: "shop",
      actual_cash: 40000,
      denominations: { "200": 2, loose: 0 },
    });
  });

  it("direct entry works and sends no denominations", async () => {
    mockStatus(status([account()]));
    const user = userEvent.setup();
    render(<ClosingTab onChanged={vi.fn()} />);

    await user.click(await screen.findByRole("button", { name: "إدخال المبلغ مباشرة" }));
    expect(screen.queryByText("عدّ الفلوس")).toBeNull();
    await user.type(screen.getByLabelText("المبلغ الموجود فعلياً في الدرج (ج.م)"), "12.50");
    await user.click(screen.getByRole("button", { name: "تقفيل الخزنة" }));
    await user.click(await screen.findByRole("button", { name: "تأكيد التقفيل" }));

    await waitFor(() => expect(postBody("/accounts/closings")).toBeDefined());
    expect(postBody("/accounts/closings")).toMatchObject({ actual_cash: 1250 });
    expect(postBody("/accounts/closings")?.denominations).toBeNull();
  });

  it("service closing counts cash by denominations and wallets by balance", async () => {
    mockStatus(
      status([], {
        closed: false,
        accounts: [
          {
            code: "services",
            name: "خزنة الخدمات",
            type: "cash",
            closed: false,
          },
          {
            code: "service-wallet",
            name: "محفظة الخدمات",
            type: "wallet",
            closed: false,
          },
        ],
      }),
    );
    const user = userEvent.setup();
    render(<ClosingTab onChanged={vi.fn()} />);

    await user.type(await screen.findByLabelText("200 ج.م"), "1");
    await user.type(
      screen.getByLabelText("محفظة الخدمات — الرصيد الظاهر في تطبيق المحفظة (ج.م)"),
      "3.50",
    );
    await user.click(screen.getByRole("button", { name: "تقفيل الخدمات" }));
    await user.click(await screen.findByRole("button", { name: "تأكيد التقفيل" }));

    await waitFor(() => expect(postBody("/accounts/service-closings")).toBeDefined());
    expect(postBody("/accounts/service-closings")).toMatchObject({
      entries: [
        { account: "services", actual: 20000 },
        { account: "service-wallet", actual: 350 },
      ],
    });
  });

  it("owner sees the optional main-safe card and numbered receipts; staff see neither without permission", async () => {
    const mainStatus = {
      ...status([], { accounts: [], closed: true }),
      main: {
        code: "main",
        name: "الخزنة الرئيسية",
        balance: 900_000,
        is_first: false,
        last_counted_at: "2026-11-26 18:00:00",
        deposits_since_count: { count: 2, total: 150_000 },
      },
      deposits: [
        { number: 1, from: "shop", amount: 100_000, note: null, created_at: "2026-11-27 10:00:00" },
      ],
    };
    mockStatus(mainStatus);
    const user = userEvent.setup();
    render(
      <PermissionsProvider permissions={[]} isOwner={true}>
        <ClosingTab onChanged={vi.fn()} />
      </PermissionsProvider>,
    );

    expect((await screen.findAllByText("الخزنة الرئيسية")).length).toBeGreaterThan(0);
    expect(screen.getByText(/إيداعات منذ آخر جرد/)).toBeTruthy();
    expect(screen.getByText("إيصالات الإيداع")).toBeTruthy();
    expect(screen.getByText("إيصال رقم")).toBeTruthy();

    await user.type(screen.getByLabelText("200 ج.م"), "1");
    await user.type(screen.getByLabelText("سبب العجز / ملاحظات (مطلوب لو في عجز)"), "فرق عد");
    await user.click(screen.getByRole("button", { name: "تسجيل الجرد" }));
    await user.click(await screen.findByRole("button", { name: "تأكيد الجرد" }));
    await waitFor(() => expect(postBody("/accounts/main/count")).toBeDefined());
    expect(postBody("/accounts/main/count")).toMatchObject({
      actual_cash: 20_000,
      denominations: { "200": 1, loose: 0 },
    });

    cleanup();
    apiMock.mockReset();
    mockStatus(mainStatus);
    render(
      <PermissionsProvider permissions={[]} isOwner={false}>
        <ClosingTab onChanged={vi.fn()} />
      </PermissionsProvider>,
    );
    await screen.findByText(/تاريخ اليوم/);
    expect(screen.queryAllByText("الخزنة الرئيسية")).toHaveLength(0);
    expect(screen.queryByText("إيصالات الإيداع")).toBeNull();
    expect(screen.queryByText(/إيداعات منذ آخر جرد/)).toBeNull();
  });

  it("shows closing and deposit receipts to a cashier with permissions, but never the main safe", async () => {
    mockStatus({
      ...status([account()]),
      main: {
        code: "main",
        name: "الخزنة الرئيسية",
        balance: 50_000,
        is_first: true,
        last_counted_at: null,
        deposits_since_count: { count: 0, total: 0 },
      },
      deposits: [
        { number: 7, from: "shop", amount: 12_000, note: null, created_at: "2026-11-27 10:00:00" },
      ],
    });
    render(
      <PermissionsProvider
        permissions={["action.closing.count", "action.deposit.view"]}
        isOwner={false}
      >
        <ClosingTab onChanged={vi.fn()} />
      </PermissionsProvider>,
    );

    expect(await screen.findByRole("button", { name: "تقفيل الخزنة" })).toBeTruthy();
    expect(screen.getByText("إيصالات الإيداع")).toBeTruthy();
    expect(screen.getByText("إيصال رقم")).toBeTruthy();
    expect(screen.queryAllByText("الخزنة الرئيسية")).toHaveLength(0);
  });

  it("hides closing, reopen, service and safe-count actions without permissions", async () => {
    const closed = account({
      code: "repair",
      name: "خزنة الصيانة",
      closed: true,
      closing: {
        id: 9,
        account: "repair",
        account_name: "خزنة الصيانة",
        closing_date: "2026-11-27",
        expected_cash: 1_000,
        actual_cash: 1_000,
        difference: 0,
        result: "balanced",
        notes: null,
        closed_at: "2026-11-27 10:00:00",
        closed_by_owner: false,
        reviewed_at: null,
      },
    });
    mockStatus({
      ...status([account(), closed], {
        closed: false,
        accounts: [{ code: "services", name: "خزنة الخدمات", type: "cash", closed: false }],
      }),
      main: {
        code: "main",
        name: "الخزنة الرئيسية",
        balance: 50_000,
        is_first: true,
        last_counted_at: null,
        deposits_since_count: { count: 0, total: 0 },
      },
      deposits: [],
    });

    render(
      <PermissionsProvider permissions={[]} isOwner={false}>
        <ClosingTab onChanged={vi.fn()} />
      </PermissionsProvider>,
    );

    await screen.findByText(/تاريخ اليوم/);
    expect(screen.queryByRole("button", { name: "تقفيل الخزنة" })).toBeNull();
    expect(screen.queryByRole("button", { name: "إعادة فتح التقفيل" })).toBeNull();
    expect(screen.queryByRole("button", { name: "تقفيل الخدمات" })).toBeNull();
    expect(screen.queryByRole("button", { name: "تسجيل الجرد" })).toBeNull();
  });

  it("main-safe count with no amount shows field and summary errors and sends nothing", async () => {
    mockStatus({
      ...status([], { accounts: [], closed: true }),
      main: {
        code: "main",
        name: "الخزنة الرئيسية",
        balance: 50_000,
        is_first: true,
        last_counted_at: null,
        deposits_since_count: { count: 0, total: 0 },
      },
      deposits: [],
    });
    const user = userEvent.setup();
    render(
      <PermissionsProvider permissions={[]} isOwner={true}>
        <ClosingTab onChanged={vi.fn()} />
      </PermissionsProvider>,
    );
    const submit = await screen.findByRole("button", { name: "تسجيل الجرد" });
    await user.click(submit);

    await screen.findByText(/مشكلة لازم تتصلح/);
    expect((await screen.findAllByText(/اكتب المبلغ بالأرقام/)).length).toBeGreaterThan(0);
    expect(apiMock).toHaveBeenCalledTimes(1);
    expect((submit as HTMLButtonElement).disabled).toBe(false);
  });
});
