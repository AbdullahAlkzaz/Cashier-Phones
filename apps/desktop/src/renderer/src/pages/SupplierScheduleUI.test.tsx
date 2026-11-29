// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { PermissionsProvider } from "../lib/usePermissions";
import { SupplierDetails } from "./SupplierDetails";

const apiMock = vi.hoisted(() => vi.fn());
const toastMock = vi.hoisted(() => vi.fn());

vi.mock("../lib/api", () => ({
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
vi.mock("../components/Toast", () => ({ useToast: () => ({ toast: toastMock }) }));

const supplier: {
  id: number;
  name: string;
  phone: string | null;
  address: string | null;
  business: string | null;
  notes: string | null;
  is_active: number;
} = {
  id: 1,
  name: "مورد المواعيد",
  phone: null,
  address: null,
  business: null,
  notes: null,
  is_active: 1,
};

const baseRows = [
  {
    id: 7,
    supplier_id: 1,
    due_date: "2026-12-20",
    original_due_date: "2026-12-20",
    postpone_count: 0,
    amount: 12050,
    note: "القسط الأول",
    status: "scheduled",
    overdue: false,
  },
];

const baseAlert = {
  count: 1,
  total: 5000,
  items: [
    {
      id: 9,
      supplier_id: 1,
      supplier_name: "مورد المواعيد",
      due_date: "2026-11-20",
      original_due_date: "2026-11-01",
      postpone_count: 1,
      amount: 5000,
    },
  ],
};

let scheduleRows: typeof baseRows;
let overdueAlert: typeof baseAlert | null;
let remaining: number;
let purchases: number;

function renderDetails(
  permissions: string[],
  isOwner = false,
  supplierOverride = supplier,
) {
  return render(
    <PermissionsProvider permissions={permissions} isOwner={isOwner}>
      <SupplierDetails
        supplier={supplierOverride}
        onBack={vi.fn()}
        onEdit={vi.fn()}
      />
    </PermissionsProvider>,
  );
}

describe("supplier schedule UI", () => {
  beforeEach(() => {
    apiMock.mockReset();
    toastMock.mockReset();
    scheduleRows = baseRows.map((row) => ({ ...row }));
    overdueAlert = baseAlert;
    remaining = 19050;
    purchases = 19050;
    apiMock.mockImplementation(
      async (url: string, options?: { method?: string; body?: Record<string, unknown> }) => {
        const path = String(url);
        if (path.includes("/schedule/overdue-alert")) return overdueAlert;
        if (path.includes("/schedule")) {
          if (options?.method === "POST" && path.endsWith("/postpone"))
            return { ...baseRows[0], id: 9, due_date: options.body?.due_date };
          if (options?.method === "POST") return { ...baseRows[0], ...(options.body ?? {}) };
          return scheduleRows;
        }
        if (path.includes("/statement"))
          return {
            supplier: { id: 1, name: supplier.name },
            invoices:
              remaining > 0
                ? [
                    {
                      id: 1,
                      number: 10,
                      invoice_date: "2026-11-01",
                      total: remaining,
                      paid: 0,
                      returned: 0,
                      remaining,
                    },
                  ]
                : [],
            total_remaining: remaining,
          };
        if (path.includes("/summary"))
          return {
            stats: {
              invoice_count: 1,
              void_count: 0,
              total_purchases: purchases,
              first_invoice_date: null,
              last_invoice_date: null,
            },
          };
        if (options?.method === "POST") {
          if (options.body?.dry_run)
            return { allocations: [{ doc_id: 1, invoice_number: 10, amount: 100 }] };
          return { allocations: [], transaction_id: 55 };
        }
        if (path.includes("/products")) return [];
        if (path.includes("/phones")) return { items: [], page: 1, page_size: 20, total: 0 };
        return { items: [], page: 1, page_size: 20, total: 0 };
      },
    );
  });
  afterEach(cleanup);

  it("shows the new cards with Western money and suggests the nearest schedule on payment", async () => {
    renderDetails([], true);
    expect(await screen.findByText("عدد الفواتير غير المسددة")).toBeTruthy();
    expect(screen.getByText("موعد السداد القادم")).toBeTruthy();
    expect(screen.getByText("المجدول مقابل المتبقي")).toBeTruthy();

    const pair = screen.getByTestId("scheduled-vs-remaining");
    expect(pair.textContent).toBe("120.50 ج.م من 190.50 ج.م");
    expect(pair.className).toContain("text-base");
    expect(pair.querySelector("bdi")?.getAttribute("dir")).toBe("ltr");
    expect(pair.parentElement?.querySelector('[style*="width"]')).toBeTruthy();
    expect(screen.getAllByText("2026-12-20").length).toBeGreaterThan(0);

    fireEvent.click(screen.getByRole("button", { name: "سدّد دفعة" }));
    const amount = screen.getByLabelText("المبلغ (ج.م)") as HTMLInputElement;
    expect(amount.value).toBe("120.50");
    fireEvent.click(screen.getByRole("button", { name: "احسب التحصيل" }));
    await waitFor(() =>
      expect(
        apiMock.mock.calls.some(
          ([url, options]) =>
            String(url).endsWith("/payments") &&
            options?.body?.schedule_id === 7,
        ),
      ).toBe(true),
    );
  });

  it("drops .00 from whole amounts and keeps the currency after the number", async () => {
    scheduleRows = [{ ...baseRows[0]!, amount: 360900 }];
    remaining = 360900;
    purchases = 360900;
    renderDetails([], true);
    expect(await screen.findByTestId("scheduled-vs-remaining")).toBeTruthy();
    expect(screen.getByTestId("scheduled-vs-remaining").textContent).toBe(
      "3,609 ج.م من 3,609 ج.م",
    );
    expect(screen.queryByText(/3,609\.00/)).toBeNull();
    expect(
      screen.getAllByText("3,609 ج.م").every((node) => node.tagName === "BDI"),
    ).toBe(true);
  });

  it("shows no schedule text and no faded pay button when everything is zero", async () => {
    scheduleRows = [];
    remaining = 0;
    renderDetails([], true);
    expect(await screen.findByText("لا توجد جدولة")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "سدّد دفعة" })).toBeNull();
  });

  it("uses medium numbers and plain grey text for missing values", async () => {
    scheduleRows = [];
    renderDetails([], true);
    const countLabel = await screen.findByText("عدد الفواتير غير المسددة");
    const countValue = countLabel.parentElement?.parentElement?.querySelector("p.mt-2");
    expect(countValue?.className).toContain("text-2xl");

    const dateLabel = screen.getByText("موعد السداد القادم");
    const dateValue = dateLabel.parentElement?.parentElement?.querySelector("p.mt-2");
    expect(dateValue?.textContent).toBe("لا يوجد موعد");
    expect(dateValue?.className).toContain("text-sm");
    expect(dateValue?.className).toContain("text-slate-500");
    expect(dateValue?.className).not.toContain("text-2xl");
  });

  it("uses a compact empty state with one add button and no empty columns", async () => {
    scheduleRows = [];
    renderDetails([], true);
    fireEvent.click(screen.getByRole("button", { name: "جدول السداد" }));
    expect(await screen.findByText("لا توجد مواعيد مجدولة")).toBeTruthy();
    expect(screen.getAllByRole("button", { name: "إضافة موعد" }).length).toBe(1);
    expect(screen.queryByRole("table")).toBeNull();
  });

  it("keeps the compact date filter in the invoices tab and clears it", async () => {
    renderDetails([], true);
    const from = screen.getByLabelText("من تاريخ") as HTMLInputElement;
    const to = screen.getByLabelText("إلى تاريخ") as HTMLInputElement;
    expect(from.className).toContain("h-9");
    fireEvent.change(from, { target: { value: "2026-01-01" } });
    fireEvent.change(to, { target: { value: "2026-01-31" } });
    await waitFor(() =>
      expect(
        apiMock.mock.calls.some(([url]) =>
          String(url).includes("/purchases?date_from=2026-01-01&date_to=2026-01-31"),
        ),
      ).toBe(true),
    );
    fireEvent.click(screen.getByRole("button", { name: "مسح" }));
    expect(from.value).toBe("");
    expect(to.value).toBe("");
    await waitFor(() =>
      expect(
        apiMock.mock.calls.some(
          ([url]) =>
            String(url).includes("/purchases?") &&
            !String(url).includes("date_from"),
        ),
      ).toBe(true),
    );
  });

  it("renders the tabs in the requested order", async () => {
    renderDetails([], true);
    const labels = [
      "فواتير الشراء",
      "الأصناف المشتراة",
      "الهواتف",
      "الحساب",
      "جدول السداد",
    ];
    const buttons = labels.map((label) => screen.getByRole("button", { name: label }));
    for (let index = 1; index < buttons.length; index += 1) {
      expect(
        buttons[index - 1]!.compareDocumentPosition(buttons[index]!) &
          Node.DOCUMENT_POSITION_FOLLOWING,
      ).toBeGreaterThan(0);
    }
  });

  it("renders phone digits in Western form inside bdi", async () => {
    renderDetails(
      [],
      true,
      { ...supplier, phone: "٠١٠١٢٣٤٥٦٧" },
    );
    const phone = await screen.findByText("0101234567");
    expect(phone.tagName).toBe("BDI");
    expect(phone.getAttribute("dir")).toBe("ltr");
  });

  it("shows an overdue bar with pay/postpone actions to a cashier who can pay", async () => {
    renderDetails(["action.supplier.pay"]);
    const bar = await screen.findByText(/يوجد 1 موعد سداد متأخر بقيمة 50 ج\.م/);
    expect(bar).toBeTruthy();
    expect(screen.getByText(/أُجّل 1 مرة/)).toBeTruthy();
    expect(screen.getAllByRole("button", { name: "سدّد الآن" }).length).toBeGreaterThan(0);
    // No schedule management: the drawer actions in the table are hidden.
    expect(screen.queryByRole("button", { name: "إضافة موعد" })).toBeNull();
    expect(screen.queryByRole("button", { name: "تعديل" })).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "أجّل" }));
    expect(screen.getByRole("dialog", { name: "تأجيل موعد السداد" })).toBeTruthy();
    const date = screen.getByLabelText("الموعد") as HTMLInputElement;
    expect(date.value).toBe("2026-11-20");
    fireEvent.change(date, { target: { value: "2026-12-25" } });
    fireEvent.change(screen.getByLabelText(/السبب/), { target: { value: "المورد وافق" } });
    fireEvent.click(screen.getByRole("button", { name: "حفظ" }));
    await waitFor(() =>
      expect(
        apiMock.mock.calls.some(
          ([url, options]) =>
            String(url).endsWith("/schedule/9/postpone") &&
            options?.method === "POST" &&
            options?.body?.due_date === "2026-12-25",
        ),
      ).toBe(true),
    );
  });

  it("hides the overdue alert from a cashier without pay permission", async () => {
    renderDetails(["page.suppliers", "tab.suppliers.account", "tab.suppliers.purchases"]);
    await waitFor(() =>
      expect(apiMock.mock.calls.some(([url]) => String(url).includes("/summary"))).toBe(true),
    );
    expect(screen.queryByText(/موعد سداد متأخر/)).toBeNull();
    expect(screen.queryByRole("button", { name: "سدّد الآن" })).toBeNull();
    expect(screen.queryByRole("button", { name: "أجّل" })).toBeNull();
  });

  it("adds a schedule in piasters and shows a field error for a bad amount", async () => {
    renderDetails([], true);
    fireEvent.click(screen.getByRole("button", { name: "جدول السداد" }));
    expect(await screen.findByRole("heading", { name: "جدول السداد" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "إضافة موعد" }));
    const dialog = screen.getByRole("dialog", { name: "إضافة موعد سداد" });
    expect(dialog).toBeTruthy();
    const amount = screen.getByLabelText("المبلغ (ج.م)") as HTMLInputElement;
    fireEvent.change(amount, { target: { value: "0" } });
    fireEvent.click(screen.getByRole("button", { name: "حفظ" }));
    expect(await screen.findByText("أدخل مبلغاً صحيحاً")).toBeTruthy();

    fireEvent.change(screen.getByLabelText("الموعد"), { target: { value: "2026-12-31" } });
    fireEvent.change(amount, { target: { value: "12.50" } });
    fireEvent.change(screen.getByLabelText(/ملاحظة/), { target: { value: "قسط" } });
    fireEvent.click(screen.getByRole("button", { name: "حفظ" }));
    await waitFor(() =>
      expect(
        apiMock.mock.calls.some(
          ([url, options]) =>
            String(url).endsWith("/suppliers/1/schedule") &&
            options?.method === "POST" &&
            options?.body?.amount === 1250 &&
            options?.body?.due_date === "2026-12-31",
        ),
      ).toBe(true),
    );
  });
});
