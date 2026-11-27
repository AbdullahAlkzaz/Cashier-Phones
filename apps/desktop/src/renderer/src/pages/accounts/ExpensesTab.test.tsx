// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { ExpensesTab } from "./ExpensesTab";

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

vi.mock("../../lib/useOwner", () => ({
  useOwner: () => ({
    active: true,
    run: async <T,>(action: () => Promise<T>) => action(),
    request: async () => true,
    close: vi.fn(),
  }),
}));

vi.mock("../../components/Toast", () => ({
  useToast: () => ({ toast: toastMock }),
}));

const accounts = [
  { code: "shop", name: "خزنة المحل", balance: 0 },
  { code: "main", name: "الخزنة الرئيسية", balance: 0 },
];

function mockApi(postResult: unknown) {
  apiMock.mockImplementation(async (url: string, options?: { method?: string }) => {
    if (options?.method === "POST") return postResult;
    if (String(url).startsWith("/accounts/expense-categories"))
      return [
        { id: 1, name: "كهرباء", is_recurring: 1, affects_profit: 1 },
        { id: 2, name: "مسحوبات المالك", is_recurring: 0, affects_profit: 0 },
      ];
    return { items: [], page: 1, page_size: 10, total: 0 };
  });
}

describe("ExpensesTab", () => {
  beforeEach(() => {
    apiMock.mockReset();
    toastMock.mockReset();
    mockApi({ id: 1, balance: 0 });
  });
  afterEach(cleanup);

  it("never disables submit for missing data and shows field errors instead", async () => {
    render(<ExpensesTab accounts={accounts} onChanged={vi.fn()} />);
    await waitFor(() =>
      expect((screen.getByLabelText("التصنيف") as HTMLSelectElement).options.length).toBe(2),
    );
    const submit = screen.getByRole("button", { name: "حفظ المصروف" }) as HTMLButtonElement;
    expect(submit.disabled).toBe(false);
    fireEvent.click(submit);
    expect(screen.getByText(/مشكلة لازم تتصلح/)).toBeTruthy();
    expect(screen.getByText("المبلغ غير صحيح")).toBeTruthy();
    expect(apiMock.mock.calls.some(([, options]) => options?.method === "POST")).toBe(false);
  });

  it("shows a low-balance toast for the main safe and still saves", async () => {
    mockApi({
      id: 1,
      balance: -100,
      warning: { code: "SAFE_LOW", message_ar: "رصيد الخزنة الرئيسية أقل من المبلغ" },
    });
    render(<ExpensesTab accounts={accounts} onChanged={vi.fn()} />);
    await waitFor(() =>
      expect((screen.getByLabelText("التصنيف") as HTMLSelectElement).options.length).toBe(2),
    );
    fireEvent.change(screen.getByLabelText("الخزنة"), { target: { value: "main" } });
    fireEvent.change(screen.getByLabelText("المبلغ (ج.م)"), { target: { value: "1.00" } });
    fireEvent.click(screen.getByRole("button", { name: "حفظ المصروف" }));
    await waitFor(() =>
      expect(toastMock).toHaveBeenCalledWith({
        kind: "warning",
        title: "رصيد الخزنة الرئيسية أقل من المبلغ",
        message: "رصيد الخزنة الرئيسية أقل من المبلغ",
      }),
    );
    expect(apiMock.mock.calls.some(([, options]) => options?.method === "POST")).toBe(true);
  });
});
