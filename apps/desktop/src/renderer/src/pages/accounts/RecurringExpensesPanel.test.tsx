// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { PermissionsProvider } from "../../lib/usePermissions";
import { RecurringExpensesPanel, type RecurringItem } from "./RecurringExpensesPanel";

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

const accounts = [
  { code: "shop", name: "خزنة المحل", balance: 0 },
  { code: "main", name: "الخزنة الرئيسية", balance: 0 },
];

const item: RecurringItem = {
  id: 1,
  name: "إيجار المحل",
  category_id: 1,
  category_name: "إيجار",
  amount: 100000,
  is_variable: true,
  period: "monthly",
  due_day: 28,
  due_month: null,
  default_account: "main",
  business_unit: "shop",
  remind_days_before: 3,
  start_date: "2026-12-01",
  is_active: true,
  handled_periods: [],
  periods: [
    {
      period_key: "2026-12",
      due_date: "2026-12-28",
      status: "overdue",
      days_until_due: -2,
    },
  ],
};

describe("RecurringExpensesPanel", () => {
  beforeEach(() => {
    apiMock.mockReset();
    toastMock.mockReset();
    apiMock.mockImplementation(async () => ({ items: [item] }));
  });
  afterEach(cleanup);

  it("shows field errors without a silent disabled button, then pays with a warning toast", async () => {
    render(<RecurringExpensesPanel accounts={accounts} onChanged={vi.fn()} />);
    await waitFor(() => expect(screen.getByText("إيجار المحل")).toBeTruthy());
    expect(screen.getByText("تقريبي")).toBeTruthy();
    expect(screen.getByText("متأخر")).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "ادفع" }));
    const submit = screen.getByRole("button", { name: "تأكيد الدفع" }) as HTMLButtonElement;
    expect(submit.disabled).toBe(false);
    fireEvent.click(submit);
    expect(screen.getByText(/مشكلة لازم تتصلح/)).toBeTruthy();
    expect(screen.getByText("المبلغ غير صحيح")).toBeTruthy();
    expect(apiMock.mock.calls.some(([, options]) => options?.method === "POST")).toBe(false);

    apiMock.mockImplementation(async () => ({
      warning: { code: "SAFE_LOW", message_ar: "رصيد الخزنة الرئيسية أقل من المبلغ" },
    }));
    fireEvent.change(screen.getByLabelText("المبلغ (ج.م)"), { target: { value: "1.00" } });
    fireEvent.click(submit);
    await waitFor(() =>
      expect(toastMock).toHaveBeenCalledWith({
        kind: "warning",
        title: "رصيد الخزنة الرئيسية أقل من المبلغ",
        message: "رصيد الخزنة الرئيسية أقل من المبلغ",
      }),
    );
    const post = apiMock.mock.calls.find(([, options]) => options?.method === "POST");
    expect(post?.[1]).toMatchObject({
      body: { period_key: "2026-12", amount: 100, account: "main" },
    });
  });

  it("a ref guard prevents two payments while the first request is pending", async () => {
    let release: (value: unknown) => void = () => {};
    apiMock.mockImplementation(async (url: string, options?: { method?: string }) => {
      if (options?.method === "POST")
        return new Promise((resolve) => {
          release = resolve;
        });
      return { items: [item] };
    });
    render(<RecurringExpensesPanel accounts={accounts} onChanged={vi.fn()} />);
    await waitFor(() => expect(screen.getByText("إيجار المحل")).toBeTruthy());
    fireEvent.click(screen.getByRole("button", { name: "ادفع" }));
    fireEvent.change(screen.getByLabelText("المبلغ (ج.م)"), { target: { value: "1.00" } });
    const pay = screen.getByRole("button", { name: "تأكيد الدفع" });
    fireEvent.click(pay);
    fireEvent.click(pay);
    expect(
      apiMock.mock.calls.filter(([, options]) => options?.method === "POST"),
    ).toHaveLength(1);
    release({});
    await waitFor(() => expect(screen.queryByRole("button", { name: "تأكيد الدفع" })).toBeNull());
  });

  it("skips a period with an Arabic reason error and no disabled confirm button", async () => {
    render(<RecurringExpensesPanel accounts={accounts} onChanged={vi.fn()} />);
    await waitFor(() => expect(screen.getByText("إيجار المحل")).toBeTruthy());
    fireEvent.click(screen.getByRole("button", { name: "تخطي" }));
    const submit = screen.getByRole("button", { name: "تأكيد التخطي" }) as HTMLButtonElement;
    expect(submit.disabled).toBe(false);
    fireEvent.click(submit);
    expect(screen.getByText("اكتب سبب التخطي")).toBeTruthy();
    expect(apiMock.mock.calls.some(([, options]) => options?.method === "POST")).toBe(false);
  });

  it("hides pay and skip actions without permissions", async () => {
    render(
      <PermissionsProvider permissions={[]} isOwner={false}>
        <RecurringExpensesPanel accounts={accounts} onChanged={vi.fn()} />
      </PermissionsProvider>,
    );

    await waitFor(() => expect(screen.getByText("إيجار المحل")).toBeTruthy());
    expect(screen.queryByRole("button", { name: "ادفع" })).toBeNull();
    expect(screen.queryByRole("button", { name: "تخطي" })).toBeNull();
  });
});
