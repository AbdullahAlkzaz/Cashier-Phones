// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import {
  supplierOverdueAlertSchema,
  supplierScheduleListSchema,
  supplierStatementSchema,
  supplierSummarySchema,
} from "@cashier/shared";
import { PermissionsProvider } from "../lib/usePermissions";
import { SupplierDetails } from "./SupplierDetails";

const apiMock = vi.hoisted(() => vi.fn());
const toastMock = vi.hoisted(() => vi.fn());

vi.mock("../lib/api", () => ({
  api: (...args: unknown[]) => apiMock(...args),
  apiParsed: async (url: string, schema: { parse: (value: unknown) => unknown }) =>
    schema.parse(await apiMock(url)),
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
  categories?: string | null;
  has_phone_purchases?: number;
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

const baseRows = supplierScheduleListSchema.parse([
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
]);

const baseAlert = supplierOverdueAlertSchema.parse({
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
});

let scheduleRows: typeof baseRows;
let overdueAlert: typeof baseAlert | null;
let remaining: number;
let purchases: number;
let statementResponse: unknown;
let summaryResponse: unknown;

const CLOCK = () => Date.parse("2026-11-29T10:00:00Z");

function makeStatement() {
  return supplierStatementSchema.parse({
    supplier: { id: 1, name: supplier.name },
    invoices: remaining > 0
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
    lines: [
      {
        key: "p1",
        date: "2026-11-01",
        at: "2026-11-01T12:45:00Z",
        created_at: "2026-11-01T12:45:00Z",
        type: "purchase",
        number: 10,
        amount: remaining,
        balance_after: remaining,
        method: null,
        status: remaining > 0 ? "unpaid" : "paid",
        recorder: "أمين",
        note: null,
        schedule_date: null,
      },
    ],
    cards: {
      purchases: remaining,
      returns: 0,
      paid: 0,
      remaining,
    },
  });
}

function makeSummary() {
  return supplierSummarySchema.parse({
    supplier: { id: 1, name: supplier.name },
    stats: {
      invoice_count: 1,
      void_count: 0,
      total_purchases: purchases,
      first_invoice_date: null,
      last_invoice_date: null,
    },
  });
}

function renderDetails(
  permissions: string[],
  isOwner = false,
  supplierOverride = supplier,
  now: () => number = CLOCK,
) {
  return render(
    <PermissionsProvider permissions={permissions} isOwner={isOwner}>
      <SupplierDetails
        supplier={supplierOverride}
        onBack={vi.fn()}
        onEdit={vi.fn()}
        now={now}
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
    statementResponse = makeStatement();
    summaryResponse = makeSummary();
    apiMock.mockImplementation(
      async (url: string, options?: { method?: string; body?: Record<string, unknown> }) => {
        const path = String(url);
        if (path.includes("/accounts/payment-methods"))
          return [
            {
              code: "shop",
              name: "خزنة المحل",
              type: "cash",
              identifier: null,
              brand: null,
              holder_name: null,
            },
          ];
        if (path.includes("/schedule/overdue-alert")) return overdueAlert;
        if (path.includes("/schedule")) {
          if (options?.method === "POST" && path.endsWith("/postpone"))
            return { ...baseRows[0], id: 9, due_date: options.body?.due_date };
          if (options?.method === "POST") return { ...baseRows[0], ...(options.body ?? {}) };
          return scheduleRows;
        }
        if (path.includes("/statement")) {
          const query = new URLSearchParams(path.split("?")[1] ?? "");
          const status = query.get("status") ?? "all";
          const from = query.get("date_from") ?? "";
          const to = query.get("date_to") ?? "";
          const response = statementResponse as ReturnType<typeof makeStatement>;
          return {
            ...response,
            lines: response.lines.filter(
              (line) =>
                (status === "all" || line.status === status) &&
                (!from || line.date >= from) &&
                (!to || line.date <= to),
            ),
          };
        }
        if (path.includes("/summary")) return summaryResponse;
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
    expect(pair.textContent).toBe("120.50\u00a0ج.م من 190.50\u00a0ج.م · 70\u00a0ج.م غير مجدول");
    expect(pair.className).toContain("text-base");
    expect(pair.querySelector("bdi")?.getAttribute("dir")).toBe("ltr");
    expect(pair.querySelector("bdi")?.textContent).toBe("120.50");
    expect(pair.querySelector("bdi")?.parentElement?.textContent).toBe("120.50\u00a0ج.م");
    expect(pair.parentElement?.querySelector('[style*="width"]')).toBeTruthy();
    expect(screen.getByText("20 ديسمبر")).toBeTruthy();
    expect(screen.getByText("بعد 21 أيام")).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "سدّد دفعة" }));
    await screen.findByText("طريقة الدفع");
    const amount = screen.getByLabelText("المبلغ (ج.م)") as HTMLInputElement;
    expect(amount.value).toBe("120.50");
    fireEvent.click(screen.getByRole("button", { name: "احسب التوزيع" }));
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
    statementResponse = makeStatement();
    summaryResponse = makeSummary();
    renderDetails([], true);
    expect(await screen.findByTestId("scheduled-vs-remaining")).toBeTruthy();
    expect(screen.getByTestId("scheduled-vs-remaining").textContent).toBe(
      "3,609\u00a0ج.م من 3,609\u00a0ج.م",
    );
    expect(screen.queryByText(/3,609\.00/)).toBeNull();
    const moneyNodes = screen.getAllByText("3,609");
    expect(moneyNodes.length).toBeGreaterThan(0);
    expect(moneyNodes.every((node) => node.tagName === "BDI")).toBe(true);
    expect(moneyNodes[0]?.nextSibling?.textContent).toBe("\u00a0ج.م");
  });

  it("shows no schedule text and no faded pay button when everything is zero", async () => {
    scheduleRows = [];
    remaining = 0;
    statementResponse = makeStatement();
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
    const dateValue = dateLabel.parentElement?.querySelector("p.mt-2");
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

  it("renders phone digits in Western form and opens WhatsApp", async () => {
    renderDetails(
      [],
      true,
      { ...supplier, phone: "٠١٠١٢٣٤٥٦٧٨" },
    );
    const link = await screen.findByRole("link", { name: "فتح واتساب للرقم 01012345678" });
    expect(link.getAttribute("href")).toBe("https://wa.me/201012345678");
    expect(link.textContent).toContain("01012345678");
    expect(link.closest('[dir="ltr"]')).not.toBeNull();
  });

  it("shows an overdue bar with pay/postpone actions to a cashier who can pay", async () => {
    renderDetails(["action.supplier.pay"]);
    const bar = await screen.findByText(/يوجد 1 موعد سداد متأخر بقيمة/);
    expect(bar.textContent).toContain("50\u00a0ج.م");
    expect(bar.textContent).toContain("حتى 29 نوفمبر 2026");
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

  it("renders Money with the LTR number before the Arabic currency label", async () => {
    renderDetails([], true);
    const label = await screen.findByText("إجمالي المشتريات");
    const value = label.parentElement!.parentElement!.querySelector("span.inline-flex")!;
    expect(value.querySelector("bdi")?.textContent).toBe("190.50");
    expect(value.querySelector("bdi")?.getAttribute("dir")).toBe("ltr");
    expect(value.textContent).toBe("190.50\u00a0ج.م");
    expect(value.querySelector("bdi")?.nextSibling?.textContent).toBe("\u00a0ج.م");
  });

  it("colors the payable card red when we owe money and calm green when we do not", async () => {
    renderDetails([], true);
    // the payable card is the one carrying the pay button (a zero card shows first while the statement loads)
    const card = (await screen.findByRole("button", { name: "سدّد دفعة" })).closest(
      "[data-stat-card]",
    ) as HTMLElement;
    expect(card.className).toContain("bg-red-600");
    expect(within(card).getByRole("button", { name: "سدّد دفعة" })).toBeTruthy();
    expect(card.querySelector("[class*='bg-white']")).toBeTruthy();

    cleanup();
    remaining = 0;
    statementResponse = makeStatement();
    renderDetails([], true);
    const zeroLabel = await screen.findByText("لا يوجد مستحق");
    const zeroCard = zeroLabel.closest("[data-stat-card]") as HTMLElement;
    expect(zeroCard.className).toContain("bg-emerald-50");
    expect(within(zeroCard).queryByRole("button", { name: "سدّد دفعة" })).toBeNull();
  });

  it("shows the phones tab only for phone suppliers and falls back when it disappears", async () => {
    const view = renderDetails([], true, { ...supplier, categories: "phones" });
    expect(await screen.findByRole("button", { name: "الهواتف" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "الهواتف" }));
    expect(screen.getByRole("button", { name: "الهواتف" }).className).toContain("bg-brand");

    view.rerender(
      <PermissionsProvider permissions={[]} isOwner>
        <SupplierDetails supplier={supplier} onBack={vi.fn()} onEdit={vi.fn()} now={CLOCK} />
      </PermissionsProvider>,
    );
    await waitFor(() => expect(screen.queryByRole("button", { name: "الهواتف" })).toBeNull());
    expect(screen.getByRole("button", { name: "فواتير الشراء" }).className).toContain("bg-brand");
  });

  it("shows an Arabic tab error when the server omits statement cards", async () => {
    const { cards: _cards, ...missingCards } = statementResponse as ReturnType<
      typeof makeStatement
    >;
    statementResponse = missingCards;
    renderDetails([], true);
    fireEvent.click(await screen.findByRole("button", { name: "الحساب" }));
    expect(await screen.findByText("تعذّر تحميل كشف الحساب")).toBeTruthy();
    expect(
      screen.getByText("الرد القادم من السيرفر غير مطابق للصيغة المتوقعة"),
    ).toBeTruthy();
    expect(screen.getByRole("button", { name: "إعادة المحاولة" })).toBeTruthy();
  });

  it("filters the statement by payment status and Cairo dates", async () => {
    renderDetails([], true);
    fireEvent.click(await screen.findByRole("button", { name: "الحساب" }));
    expect(await screen.findByText("1 نوفمبر · 2:45 م")).toBeTruthy();
    expect(screen.getByText("أمين")).toBeTruthy();

    fireEvent.change(screen.getByLabelText("حالة السداد"), { target: { value: "paid" } });
    fireEvent.change(screen.getByLabelText("من تاريخ الحساب"), {
      target: { value: "2026-11-01" },
    });
    fireEvent.change(screen.getByLabelText("إلى تاريخ الحساب"), {
      target: { value: "2026-11-30" },
    });
    await waitFor(() =>
      expect(
        apiMock.mock.calls.some(([url]) =>
          String(url).includes("/statement?status=paid&date_from=2026-11-01&date_to=2026-11-30"),
        ),
      ).toBe(true),
    );
    await waitFor(() => expect(screen.getByText("لا توجد حركات مطابقة")).toBeTruthy());
  });

  it("adds a schedule in piasters and shows a field error for a bad amount", async () => {
    renderDetails([], true);
    fireEvent.click(screen.getByRole("button", { name: "جدول السداد" }));
    expect(await screen.findByRole("heading", { name: "جدول السداد" })).toBeTruthy();
    fireEvent.click(await screen.findByRole("button", { name: "إضافة موعد" }));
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

  it("shows the schedule budget line, defaults and caps the amount at what is available", async () => {
    renderDetails([], true);
    fireEvent.click(screen.getByRole("button", { name: "جدول السداد" }));
    fireEvent.click(await screen.findByRole("button", { name: "إضافة موعد" }));
    const dialog = screen.getByRole("dialog", { name: "إضافة موعد سداد" });
    expect(screen.getByTestId("schedule-budget-line").textContent).toContain(
      "متاح للجدولة",
    );
    expect(screen.getByTestId("schedule-budget-line").textContent).toContain("70");
    const amount = screen.getByLabelText("المبلغ (ج.م)") as HTMLInputElement;
    expect(amount.value).toBe("70");
    expect(amount.max).toBe("70");
    expect(
      within(dialog).getByRole("button", { name: "حفظ" }).hasAttribute("disabled"),
    ).toBe(false);

    fireEvent.change(amount, { target: { value: "100" } });
    expect(
      within(dialog).getByRole("button", { name: "حفظ" }).hasAttribute("disabled"),
    ).toBe(true);
    expect(screen.getByText(/المتاح للجدولة 70 ج.م فقط/).textContent).toContain(
      "الباقي 190.50، المجدول 120.50",
    );
  });

  it("locks the add button with a plain note when everything left is already scheduled", async () => {
    remaining = 12050; // 190.50 - 120.50 = 0 available
    statementResponse = makeStatement();
    renderDetails([], true);
    fireEvent.click(screen.getByRole("button", { name: "جدول السداد" }));
    await screen.findByRole("heading", { name: "جدول السداد" });
    const buttons = screen.getAllByRole("button", { name: "إضافة موعد" });
    expect(buttons.length).toBe(1);
    expect(buttons[0]!.hasAttribute("disabled")).toBe(true);
    expect(screen.getByText("كل المستحق مجدول")).toBeTruthy();
  });

  it("warns in the scheduled card and the payment table when plans exceed the debt", async () => {
    remaining = 10000; // a payment or return reduced the debt after scheduling
    statementResponse = makeStatement();
    renderDetails([], true);
    expect(
      (await screen.findByTestId("scheduled-over-remaining-card")).textContent,
    ).toContain("المجدول أكبر من المستحق بـ 20.50");
    fireEvent.click(screen.getByRole("button", { name: "جدول السداد" }));
    expect(
      (await screen.findByTestId("scheduled-over-remaining-table")).textContent,
    ).toContain("المجدول أكبر من المستحق بـ 20.50");
    // Nothing is cancelled or rewritten automatically.
    expect(screen.getByText("القسط الأول")).toBeTruthy();
  });
});
