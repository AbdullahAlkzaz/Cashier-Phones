// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactNode } from "react";
import { PermissionsProvider } from "../../lib/usePermissions";
import { ar } from "../../lib/ar";
import { ExpensesTab } from "./ExpensesTab";

const apiMock = vi.hoisted(() => vi.fn());
const toastMock = vi.hoisted(() => vi.fn());

vi.mock("../../lib/api", () => ({
  api: (...args: unknown[]) => apiMock(...args),
  apiMultipart: (...args: unknown[]) => apiMock(...args),
  apiImageBlob: async () => new Blob(["thumb"], { type: "image/png" }),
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

vi.mock("./RecurringExpensesManager", () => ({
  RecurringExpensesManager: () => <div>tab-recurring</div>,
}));

vi.mock("../../components/Toast", () => ({
  useToast: () => ({ toast: toastMock }),
}));

function receiptInput(): HTMLElement {
  const hidden = document.querySelector("#expense-receipt");
  expect(hidden).toBeTruthy();
  return hidden as HTMLElement;
}

const accounts = [
  { code: "shop", name: "خزنة المحل", balance: 0 },
  { code: "main", name: "الخزنة الرئيسية", balance: 0 },
];

const ALL_CATEGORIES = [
  { id: 1, name: "كهرباء", is_recurring: 1, affects_profit: 1 },
  { id: 2, name: "متنوعة", is_recurring: 0, affects_profit: 1 },
  { id: 3, name: "إيجار", is_recurring: 1, affects_profit: 1 },
  { id: 4, name: "مسحوبات المالك", is_recurring: 0, affects_profit: 0 },
];

function mockApi(
  postResult: unknown,
  categories = ALL_CATEGORIES,
  mine?: unknown,
) {
  apiMock.mockImplementation(async (url: string, options?: { method?: string }) => {
    if (options?.method === "POST") return postResult;
    if (String(url).startsWith("/accounts/expense-categories")) return categories;
    if (String(url).startsWith("/accounts/my-expenses"))
      return mine ?? {
        items: [],
        count: 0,
        total_amount: 0,
        actor_name: "أحمد",
        page: 1,
        pageSize: 10,
      };
    return { items: [], page: 1, page_size: 10, total: 0 };
  });
}

function renderTab(node: ReactNode, isOwner = true, permissions = ["action.expense.create"]) {
  return render(
    <PermissionsProvider permissions={permissions} isOwner={isOwner}>
      {node}
    </PermissionsProvider>,
  );
}

describe("ExpensesTab", () => {
  beforeEach(() => {
    apiMock.mockReset();
    toastMock.mockReset();
    mockApi({ id: 1, balance: 0 });
  });
  afterEach(cleanup);

  function receiptFile(): File {
    return new File(["receipt"], "invoice.png", { type: "image/png" });
  }

  function myRow(id: number, hasReceiptImage = 0) {
    return {
      id,
      at: "2026-11-28 10:00:00",
      expense_category: "كهرباء",
      amount: 12_345,
      description: null,
      actor_name: "أحمد",
      has_receipt_image: hasReceiptImage,
    };
  }

  function mockMine(items: unknown[]) {
    mockApi(
      { id: 1, balance: 0 },
      ALL_CATEGORIES,
      {
        items,
        count: items.length,
        total_amount: 12_345,
        actor_name: "أحمد",
        page: 1,
        pageSize: 10,
      },
    );
  }

  it("selects, previews and removes a receipt image", async () => {
    mockMine([]);
    const user = userEvent.setup();
    renderTab(<ExpensesTab accounts={accounts} onChanged={vi.fn()} />, false);

    expect(ar.accounts.expenses.receiptAttach).toBe("إرفاق صورة الفاتورة");
    const attach = screen.getByRole("button", { name: "إرفاق صورة الفاتورة" });
    expect(screen.getByText(/اضغط Enter للحفظ/)).toBeTruthy();
    await user.upload(receiptInput(), receiptFile());
    expect(screen.getByAltText("معاينة صورة الفاتورة")).toBeTruthy();
    expect(screen.getByText("invoice.png")).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "إزالة" }));
    expect(screen.queryByAltText("معاينة صورة الفاتورة")).toBeNull();
    expect(screen.queryByText("invoice.png")).toBeNull();
    expect(attach).toBeTruthy();
  });

  it("rejects invalid type and oversized images with Arabic messages", async () => {
    mockMine([]);
    renderTab(<ExpensesTab accounts={accounts} onChanged={vi.fn()} />, false);

    fireEvent.change(receiptInput(), {
      target: { files: [new File(["x"], "notes.txt", { type: "text/plain" })] },
    });
    expect(await screen.findByText("يرجى اختيار صورة صحيحة")).toBeTruthy();
    const big = new File([new Uint8Array(5 * 1024 * 1024 + 1)], "big.png", {
      type: "image/png",
    });
    fireEvent.change(receiptInput(), { target: { files: [big] } });
    expect(await screen.findByText("حجم الصورة كبير جدًا (الحد الأقصى 5 ميجابايت)")).toBeTruthy();
    expect(screen.queryByAltText("معاينة صورة الفاتورة")).toBeNull();
  });

  it("uploads a selected receipt after the expense is saved", async () => {
    mockApi({ id: 7, balance: 900_000 }, ALL_CATEGORIES, {
      items: [myRow(7)],
      count: 1,
      total_amount: 12_345,
      actor_name: "أحمد",
      page: 1,
      pageSize: 10,
    });
    apiMock.mockImplementation(async (url: string, options?: { method?: string }) => {
      if (String(url) === "/accounts/expenses" && options?.method === "POST")
        return { id: 7, balance: 900_000 };
      if (String(url) === "/accounts/expenses/7/image") return { ok: true };
      if (String(url).startsWith("/accounts/expense-categories")) return ALL_CATEGORIES;
      if (String(url).startsWith("/accounts/my-expenses"))
        return {
          items: [myRow(7)],
          count: 1,
          total_amount: 12_345,
          actor_name: "أحمد",
          page: 1,
          pageSize: 10,
        };
      return { items: [], page: 1, page_size: 10, total: 0 };
    });
    const user = userEvent.setup();
    renderTab(<ExpensesTab accounts={accounts} onChanged={vi.fn()} />, false);

    expect(ar.accounts.expenses.receiptAttach).toBe("إرفاق صورة الفاتورة");
    const attach = screen.getByRole("button", { name: "إرفاق صورة الفاتورة" });
    expect(screen.getByText(/اضغط Enter للحفظ/)).toBeTruthy();
    await user.upload(receiptInput(), receiptFile());
    expect(screen.getByAltText("معاينة صورة الفاتورة")).toBeTruthy();
    expect(screen.getByText("invoice.png")).toBeTruthy();
    fireEvent.change(screen.getByLabelText("المبلغ (ج.م)"), { target: { value: "10.00" } });
    await user.click(screen.getByRole("button", { name: "حفظ المصروف" }));

    await waitFor(() =>
      expect(apiMock.mock.calls.some(([url]) => url === "/accounts/expenses/7/image")).toBe(
        true,
      ),
    );
    expect(await screen.findByText("تم تسجيل المصروف")).toBeTruthy();
    expect(apiMock.mock.calls.some(([url]) => url === "/accounts/expenses")).toBe(true);
    expect((screen.getByLabelText("المبلغ (ج.م)") as HTMLInputElement).value).toBe("");
    expect(screen.queryByText("تم حفظ المصروف لكن تعذر رفع الصورة")).toBeNull();
  });

  it("saves an expense without a receipt and never calls the image route", async () => {
    mockMine([myRow(8)]);
    const user = userEvent.setup();
    renderTab(<ExpensesTab accounts={accounts} onChanged={vi.fn()} />, false);

    fireEvent.change(screen.getByLabelText("المبلغ (ج.م)"), { target: { value: "10.00" } });
    await user.click(screen.getByRole("button", { name: "حفظ المصروف" }));
    await waitFor(() =>
      expect(apiMock.mock.calls.some(([url]) => url === "/accounts/expenses")).toBe(true),
    );
    expect(apiMock.mock.calls.some(([url]) => String(url).endsWith("/image"))).toBe(false);
  });

  it("keeps the saved expense and offers retry when the upload fails", async () => {
    mockMine([myRow(9)]);
    let uploads = 0;
    apiMock.mockImplementation(async (url: string, options?: { method?: string }) => {
      if (String(url) === "/accounts/expenses" && options?.method === "POST")
        return { id: 9, balance: 900_000 };
      if (String(url) === "/accounts/expenses/9/image") {
        uploads += 1;
        if (uploads === 1) throw new Error("upload failed");
        return { ok: true };
      }
      if (String(url).startsWith("/accounts/expense-categories")) return ALL_CATEGORIES;
      if (String(url).startsWith("/accounts/my-expenses"))
        return {
          items: [myRow(9)],
          count: 1,
          total_amount: 12_345,
          actor_name: "أحمد",
          page: 1,
          pageSize: 10,
        };
      return { items: [], page: 1, page_size: 10, total: 0 };
    });
    const user = userEvent.setup();
    renderTab(<ExpensesTab accounts={accounts} onChanged={vi.fn()} />, false);

    await user.upload(receiptInput(), receiptFile());
    fireEvent.change(screen.getByLabelText("المبلغ (ج.م)"), { target: { value: "10.00" } });
    await user.click(screen.getByRole("button", { name: "حفظ المصروف" }));
    expect(await screen.findByText("تم حفظ المصروف لكن تعذر رفع الصورة")).toBeTruthy();
    expect(apiMock.mock.calls.some(([url]) => url === "/accounts/expenses")).toBe(true);

    await user.click(screen.getByRole("button", { name: "إعادة المحاولة" }));
    await waitFor(() =>
      expect(
        apiMock.mock.calls.filter(([url]) => url === "/accounts/expenses/9/image"),
      ).toHaveLength(2),
    );
    await waitFor(() =>
      expect(screen.queryByText("تم حفظ المصروف لكن تعذر رفع الصورة")).toBeNull(),
    );
  });

  it("saves on Enter and focuses the amount field again", async () => {
    mockMine([]);
    const user = userEvent.setup();
    renderTab(<ExpensesTab accounts={accounts} onChanged={vi.fn()} />, false);
    const amount = screen.getByLabelText("المبلغ (ج.م)") as HTMLInputElement;
    await user.type(amount, "10.00{Enter}");
    await waitFor(() =>
      expect(apiMock.mock.calls.some(([url]) => url === "/accounts/expenses")).toBe(true),
    );
    await waitFor(() => expect(document.activeElement).toBe(amount));
    expect((amount as HTMLInputElement).value).toBe("");
  });

  it("shows a thumbnail and opens the full receipt", async () => {
    mockMine([myRow(10, 1), myRow(11, 0)]);
    const user = userEvent.setup();
    renderTab(<ExpensesTab accounts={accounts} onChanged={vi.fn()} />, false);
    const thumb = await screen.findByRole("button", { name: "عرض صورة الفاتورة" });
    await user.click(thumb);
    expect(await screen.findByRole("button", { name: "إغلاق" })).toBeTruthy();
    expect(screen.getAllByAltText("عرض صورة الفاتورة")).toHaveLength(2);
    expect(screen.getAllByLabelText("لا توجد صورة")).toHaveLength(1);
    await user.click(screen.getByRole("button", { name: "إغلاق" }));
    expect(screen.queryByRole("button", { name: "إغلاق" })).toBeNull();
  });

  it("never disables submit for missing data and shows field errors instead", async () => {
    renderTab(<ExpensesTab accounts={accounts} onChanged={vi.fn()} />);
    await waitFor(() =>
      expect((screen.getByLabelText("التصنيف") as HTMLSelectElement).options.length).toBe(4),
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
    renderTab(<ExpensesTab accounts={accounts} onChanged={vi.fn()} />);
    await waitFor(() =>
      expect((screen.getByLabelText("التصنيف") as HTMLSelectElement).options.length).toBe(4),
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

  it("gives a cashier only two categories, own drawers, today's expenses and no password step", async () => {
    mockApi(
      { id: 9, balance: 100 },
      ALL_CATEGORIES,
      {
        items: [
          {
            id: 9,
            at: new Date().toISOString(),
            expense_category: "كهرباء",
            amount: 12_500,
            description: "نور المحل",
            actor_name: "أحمد",
          },
        ],
        count: 1,
        total_amount: 12_500,
        actor_name: "أحمد",
        page: 1,
        pageSize: 10,
      },
    );
    renderTab(
      <ExpensesTab accounts={accounts} onChanged={vi.fn()} />,
      false,
      ["action.expense.create"],
    );

    const category = (await screen.findByLabelText("التصنيف")) as HTMLSelectElement;
    await waitFor(() => expect(category.options.length).toBe(2));
    expect([...category.options].map((o) => o.textContent)).toEqual(["كهرباء", "متنوعة"]);
    const drawer = screen.getByLabelText("الخزنة") as HTMLSelectElement;
    expect([...drawer.options].map((o) => o.value)).toEqual(["shop"]);

    expect(screen.getByText("مصروفاتي النهارده")).toBeTruthy();
    expect(screen.getByText("نور المحل")).toBeTruthy();
    expect([...document.querySelectorAll("span.inline-flex")].some((node) => /125\s+ج\.م/.test(node.textContent ?? ""))).toBe(true);
    expect(screen.queryByText("آخر المصروفات والمرتبات")).toBeNull();
    expect(screen.queryByText("فتح صلاحية المالك")).toBeNull();
    expect(
      apiMock.mock.calls.some(([url]) => String(url).startsWith("/accounts/my-expenses")),
    ).toBe(true);
    expect(
      apiMock.mock.calls.some(([url]) => String(url).includes("/accounts/shop/transactions")),
    ).toBe(false);

    fireEvent.change(screen.getByLabelText("المبلغ (ج.م)"), { target: { value: "10.00" } });
    fireEvent.click(screen.getByRole("button", { name: "حفظ المصروف" }));
    await waitFor(() =>
      expect(
        apiMock.mock.calls.some(
          ([url, options]) =>
            String(url) === "/accounts/expenses" && options?.method === "POST",
        ),
      ).toBe(true),
    );
    const post = apiMock.mock.calls.find(
      ([url, options]) => String(url) === "/accounts/expenses" && options?.method === "POST",
    );
    expect(post?.[1].body).toMatchObject({ account: "shop", category_id: 1, amount: 1000 });
  });

  it("hides the form when action.expense.create is missing", () => {
    renderTab(<ExpensesTab accounts={accounts} onChanged={vi.fn()} />, false, ["page.accounts"]);
    expect(screen.getByText("لا تملك صلاحية تسجيل المصروف")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "حفظ المصروف" })).toBeNull();
  });
});
