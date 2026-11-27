// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { RecurringExpensesManager } from "./RecurringExpensesManager";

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

describe("RecurringExpensesManager", () => {
  beforeEach(() => {
    apiMock.mockReset();
    toastMock.mockReset();
    apiMock.mockImplementation(async (url: string) =>
      String(url) === "/accounts/expense-categories"
        ? [{ id: 1, name: "إيجار", is_recurring: 1, affects_profit: 1 }]
        : { items: [] },
    );
  });
  afterEach(cleanup);

  it("shows errors on fields instead of disabling the save button", async () => {
    render(<RecurringExpensesManager accounts={accounts} onChanged={vi.fn()} />);
    await waitFor(() =>
      expect((screen.getByLabelText("تصنيف البند") as HTMLSelectElement).options.length).toBe(1),
    );
    const save = screen.getByRole("button", { name: "إضافة بند دوري" }) as HTMLButtonElement;
    expect(save.disabled).toBe(false);
    fireEvent.click(save);
    expect(screen.getByText(/مشكلة لازم تتصلح/)).toBeTruthy();
    expect(screen.getByText("اكتب اسم البند")).toBeTruthy();
    expect(screen.getByText("تاريخ غير صحيح")).toBeTruthy();
    expect(apiMock.mock.calls.some(([, options]) => options?.method === "POST")).toBe(false);
  });

  it("uses the main safe first in the default-account list", async () => {
    render(<RecurringExpensesManager accounts={accounts} onChanged={vi.fn()} />);
    await waitFor(() =>
      expect((screen.getByLabelText("الخزنة الافتراضية") as HTMLSelectElement).options.length).toBe(3),
    );
    const options = Array.from(
      (screen.getByLabelText("الخزنة الافتراضية") as HTMLSelectElement).options,
    ).map((option) => option.value);
    expect(options).toEqual(["", "main", "shop"]);
  });
});
