// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { PermissionsProvider } from "../../lib/usePermissions";
import { RecurringExpensesManager } from "./RecurringExpensesManager";
import type { RecurringItem } from "./RecurringExpensesPanel";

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

  // The add/edit form lives in a dialog now: open it from the page button first.
  const openAddDialog = async () => {
    await waitFor(() =>
      expect(screen.getAllByRole("button", { name: "إضافة بند دوري" }).length).toBeGreaterThan(0),
    );
    fireEvent.click(screen.getAllByRole("button", { name: "إضافة بند دوري" })[0] as HTMLElement);
    await waitFor(() =>
      expect((screen.getByLabelText("تصنيف البند") as HTMLSelectElement).options.length).toBe(1),
    );
  };
  // The page has two "إضافة بند دوري" buttons of type=button; the dialog's one is the submit.
  const submitButton = () =>
    screen
      .getAllByRole("button", { name: "إضافة بند دوري" })
      .find((button) => button.getAttribute("type") === "submit") as HTMLButtonElement;

  it("shows errors on fields instead of disabling the save button", async () => {
    render(<RecurringExpensesManager accounts={accounts} onChanged={vi.fn()} />);
    await openAddDialog();
    const save = submitButton();
    expect(save.disabled).toBe(false);
    fireEvent.click(save);
    expect(screen.getByText(/مشكلة لازم تتصلح/)).toBeTruthy();
    expect(screen.getByText("اكتب اسم البند")).toBeTruthy();
    // The start date starts as today, so an empty form no longer reports it as invalid.
    expect(screen.queryByText("تاريخ غير صحيح")).toBeNull();
    expect((screen.getByLabelText("تاريخ البداية") as HTMLInputElement).value).toMatch(
      /^\d{4}-\d{2}-\d{2}$/,
    );
    expect(apiMock.mock.calls.some(([, options]) => options?.method === "POST")).toBe(false);
  });

  it("uses the main safe first in the default-account list", async () => {
    render(<RecurringExpensesManager accounts={accounts} onChanged={vi.fn()} />);
    await openAddDialog();
    const select = screen.getByLabelText("الخزنة الافتراضية للدفع") as HTMLSelectElement;
    expect(select.options.length).toBe(3);
    expect(Array.from(select.options).map((option) => option.value)).toEqual(["", "main", "shop"]);
  });

  it("lets the due-day control follow the period", async () => {
    render(<RecurringExpensesManager accounts={accounts} onChanged={vi.fn()} />);
    await openAddDialog();
    const dueDay = () => screen.getByLabelText("يوم الاستحقاق") as HTMLInputElement | HTMLSelectElement;
    expect(dueDay().tagName).toBe("INPUT");
    expect(dueDay().value).toBe("28");
    fireEvent.change(screen.getByLabelText("الدورة"), { target: { value: "weekly" } });
    expect(dueDay().tagName).toBe("SELECT");
    expect(dueDay().value).toBe("6");
    fireEvent.change(screen.getByLabelText("الدورة"), { target: { value: "monthly" } });
    expect(dueDay().tagName).toBe("INPUT");
    expect(dueDay().value).toBe("28");
  });

  it("hides management actions without permission", async () => {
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
      periods: [],
    };
    apiMock.mockImplementation(async (url: string) =>
      String(url) === "/accounts/expense-categories"
        ? [{ id: 1, name: "إيجار", is_recurring: 1, affects_profit: 1 }]
        : { items: [item] },
    );

    render(
      <PermissionsProvider permissions={[]} isOwner={false}>
        <RecurringExpensesManager accounts={accounts} onChanged={vi.fn()} />
      </PermissionsProvider>,
    );

    await waitFor(() => expect(screen.getByText("إيجار المحل")).toBeTruthy());
    expect(screen.queryByRole("button", { name: "إضافة بند دوري" })).toBeNull();
    expect(screen.queryByRole("button", { name: "تعديل" })).toBeNull();
    expect(screen.queryByRole("button", { name: "إيقاف" })).toBeNull();
  });
});
