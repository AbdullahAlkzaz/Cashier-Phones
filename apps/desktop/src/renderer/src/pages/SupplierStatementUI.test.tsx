// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import {
  supplierOverdueAlertSchema,
  supplierScheduleListSchema,
  supplierStatementSchema,
  supplierSummarySchema,
  type SupplierStatementLine,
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

const CLOCK = () => Date.parse("2026-11-29T12:00:00Z");
type SupplierView = {
  id: number;
  name: string;
  phone: string | null;
  address: string | null;
  business: string | null;
  notes: string | null;
  categories: string | null;
  is_active: number;
};
const supplier: SupplierView = {
  id: 1,
  name: "مورد الكشف",
  phone: null,
  address: null,
  business: null,
  notes: null,
  categories: null,
  is_active: 1,
};
const scheduleRows = supplierScheduleListSchema.parse([
  {
    id: 7,
    supplier_id: 1,
    due_date: "2026-11-30",
    original_due_date: "2026-11-30",
    postpone_count: 0,
    amount: 12050,
    note: "القسط الأول",
    status: "scheduled",
    overdue: false,
  },
]);
const overdueAlert = supplierOverdueAlertSchema.parse({
  count: 0,
  total: 0,
  items: [],
});

let statement: unknown;
let schedule = scheduleRows;

function line(value: Partial<SupplierStatementLine>): SupplierStatementLine {
  const base: SupplierStatementLine = {
    key: `k${Math.random()}`,
    date: "2026-11-18",
    type: "purchase",
    number: 12,
    amount: 200000,
    balance_after: 200000,
    method: null,
    method_code: value.method === "خزنة المحل" ? "shop" : value.method_code ?? null,
    status: "unpaid",
    recorder: null,
    note: null,
    schedule_date: null,
  };
  return { ...base, ...value };
}

function makeStatement(
  lines: SupplierStatementLine[],
  cards = { purchases: 0, returns: 0, paid: 0, remaining: 0 },
  totalRemaining = 0,
  invoices: Array<{
    id: number;
    number: number;
    total: number;
    remaining: number;
  }> = [],
) {
  return supplierStatementSchema.parse({
    supplier: { id: 1, name: supplier.name },
    invoices: invoices.map((invoice) => ({
      ...invoice,
      invoice_date: "2026-11-26",
      paid: invoice.total - invoice.remaining,
      returned: 0,
    })),
    total_remaining: totalRemaining,
    lines,
    cards,
  });
}

function renderDetails(supplierOverride: SupplierView = supplier) {
  const summary = supplierSummarySchema.parse({
    supplier: { id: 1, name: supplier.name },
    stats: {
      invoice_count: 1,
      void_count: 0,
      total_purchases: 200000,
      first_invoice_date: null,
      last_invoice_date: null,
    },
  });
  apiMock.mockImplementation(async (url: string, options?: { method?: string }) => {
    const path = String(url);
    if (path.includes("/statement")) return statement;
    if (path.includes("/summary")) return summary;
    if (path.includes("/schedule/overdue-alert")) return overdueAlert;
    if (path.includes("/schedule") && !options?.method) return schedule;
    return { items: [], page: 1, page_size: 20, total: 0 };
  });
  return render(
    <PermissionsProvider permissions={[]} isOwner>
      <SupplierDetails
        supplier={supplierOverride}
        onBack={vi.fn()}
        onEdit={vi.fn()}
        now={CLOCK}
      />
    </PermissionsProvider>,
  );
}

async function openStatement() {
  fireEvent.click(await screen.findByRole("button", { name: "الحساب" }));
  return screen.findByRole("table");
}

function statementRows() {
  return [...screen.getAllByRole("row")].slice(1);
}

describe("supplier statement presentation", () => {
  beforeEach(() => {
    apiMock.mockReset();
    toastMock.mockReset();
    schedule = scheduleRows;
    statement = makeStatement([]);
  });
  afterEach(cleanup);

  it("removes the equation line and keeps the payable total unchanged", async () => {
    statement = makeStatement(
      [],
      { purchases: 200000, returns: 5000, paid: 120000, remaining: 25000 },
      25000,
      [{ id: 18, number: 18, total: 245000, remaining: 25000 }],
    );
    renderDetails();
    await openStatement();
    expect(screen.queryByTestId("statement-equation")).toBeNull();
    expect(screen.queryByText(/− مرتجع/)).toBeNull();
    const label = screen.getByText("باقي له");
    const card = label.parentElement!.parentElement!;
    expect(card.querySelector("span.inline-flex")?.textContent).toBe("250 ج.م");
  });

  it("uses clear labels, Cairo date-time and the real refund route", async () => {
    schedule = [
      ...scheduleRows,
      {
        ...scheduleRows[0]!,
        id: 8,
        due_date: "2026-11-20",
        original_due_date: "2026-11-20",
        amount: 5000,
        status: "scheduled",
        overdue: true,
      },
    ];
    statement = makeStatement([
      line({ key: "schedule", type: "schedule", number: null, date: "2026-11-30", status: "scheduled", schedule_date: "2026-11-30", amount: 0, balance_after: 0 }),
      line({ key: "purchase", number: 3, date: "2026-11-18", at: "2026-11-18T13:45:00Z", status: "unpaid", balance_after: 200000 }),
      line({ key: "return", type: "return", number: 3, return_number: 4, date: "2026-11-21", at: "2026-11-21T10:00:00Z", amount: 0, refund_amount: 60000, debt_reduction: 0, method: "خزنة المحل", status: "paid", balance_after: 200000 }),
      line({ key: "payment", type: "payment", date: "2026-11-22", at: "2026-11-22T10:00:00Z", amount: -50000, method: "محفظة فودافون", status: "paid", balance_after: 150000, schedule_date: "2026-11-22" }),
    ]);
    renderDetails();
    await openStatement();
    expect(screen.queryByText("سجّلها")).toBeNull();

    const upcoming = screen.getByTestId("upcoming-schedules");
    expect(upcoming.textContent).toContain("مواعيد قادمة");
    expect(upcoming.textContent).toContain("120.50");
    expect(upcoming.textContent).toContain("قادم");
    expect(upcoming.textContent).toContain("50");
    expect(upcoming.textContent).toContain("متأخر");

    const rows = statementRows();
    expect(rows.map((row) => row.querySelector("td:nth-child(2)")?.textContent)).toEqual([
      "دفعة #12",
      "مرتجع #4 · فاتورة #3",
      "فاتورة شراء #3",
    ]);
    expect(statementRows().some((row) => row.textContent?.includes("دفعة مجدولة"))).toBe(false);
    expect(rows[0]?.querySelector("td:nth-child(6)")?.textContent).toContain("1,500");
    expect(rows[1]?.querySelector("td:nth-child(3)")?.textContent).toBe("600 ج.م");
    expect(rows[1]?.querySelector("td:nth-child(4)")?.textContent).toBe("استرداد نقدي");
    expect(rows[2]?.textContent).toContain("18 نوفمبر · 3:45 م");
    expect(rows[2]?.querySelector("td:nth-child(4)")?.textContent).toBe("آجل");
    expect(rows[2]?.querySelector("td:nth-child(5)")?.textContent).toBe("غير مسددة");
    expect(rows[2]?.querySelector("td:nth-child(6) span")?.className).not.toContain("text-red-700");
    // الأحدث أولًا هو المُثقّل، ولا تظهر ملاحظة الموعد عندما يطابق تاريخ الصف.
    expect(rows[0]?.className).toContain("font-bold");
    expect(rows[1]?.className).not.toContain("font-bold");
    expect(rows[0]?.textContent).not.toContain("عن موعد");
  });

  it("labels a genuinely zero-value return with both numbers and its piece count", async () => {
    statement = makeStatement([
      line({ key: "zero", type: "return", number: 3, return_number: 7, date: "2026-11-21", at: "2026-11-21T10:00:00Z", amount: 0, refund_amount: 0, debt_reduction: 45000, item_count: 2, status: "paid", balance_after: 200000 }),
    ]);
    renderDetails();
    await openStatement();
    const row = statementRows()[0]!;
    expect(row.querySelector("td:nth-child(2)")?.textContent).toBe("مرتجع #7 · فاتورة #3 · 2 قطعة");
    expect(row.querySelector("td:nth-child(3)")?.textContent).toBe("0 ج.م");
    expect(row.querySelector("td:nth-child(4)")?.textContent).toBe("خصم من الحساب");
  });

  it("keeps the schedule hint when the due date differs from the movement date", async () => {
    statement = makeStatement([
      line({ key: "linked", type: "payment", date: "2026-11-18", at: "2026-11-18T10:00:00Z", amount: -50000, method: "خزنة المحل", status: "paid", balance_after: 150000, schedule_date: "2026-11-30" }),
    ]);
    renderDetails();
    await openStatement();
    expect(statementRows()[0]?.textContent).toContain("عن موعد 30 نوفمبر");
  });

  it("shows the recorder column only when someone is named", async () => {
    statement = makeStatement([line({ key: "paid", status: "paid", recorder: "أمين" })]);
    renderDetails();
    await openStatement();
    expect(screen.getByText("سجّلها")).toBeTruthy();
    expect(screen.getByText("أمين")).toBeTruthy();
  });

  it("folds an invoice paid in full at creation into one row", async () => {
    const at = "2026-11-22T05:41:36Z";
    statement = makeStatement([
      line({ key: "p", number: 13, at: "2026-11-22", created_at: at, amount: 120000, balance_after: 120000 }),
      line({ key: "now", type: "payment", number: 13, at, created_at: at, origin: "purchase_invoice", date: "2026-11-22", amount: -120000, method: "خزنة المحل", status: "paid", balance_after: 0 }),
    ]);
    renderDetails();
    await openStatement();
    expect(statementRows()).toHaveLength(1);
    const row = statementRows()[0]!;
    expect(row.querySelector("td:nth-child(2)")?.textContent).toBe("فاتورة شراء #13");
    expect(row.querySelector("td:nth-child(4)")?.textContent).toBe("نقدي");
    expect(row.querySelector("td:nth-child(5)")?.textContent).toBe("مسددة");
    expect(row.querySelector("td:nth-child(3)")?.textContent).toBe("1,200 ج.م");
  });

  it("folds by time difference when the origin field is absent", async () => {
    statement = makeStatement([
      line({ key: "p", at: "2026-11-22", created_at: "2026-11-22T05:41:36Z", amount: 120000, balance_after: 120000 }),
      line({ key: "now", type: "payment", at: "2026-11-22T05:42:36Z", date: "2026-11-22", amount: -120000, method: "خزنة المحل", status: "paid", balance_after: 0 }),
    ]);
    renderDetails();
    await openStatement();
    expect(statementRows()).toHaveLength(1);
    expect(statementRows()[0]?.querySelector("td:nth-child(5)")?.textContent).toBe("مسددة");
  });

  it("keeps an unpaid invoice separate and marked آجل", async () => {
    statement = makeStatement([
      line({ key: "p", at: "2026-11-18T13:45:00Z", balance_after: 200000 }),
      line({ key: "later", type: "payment", at: "2026-11-20T10:00:00Z", date: "2026-11-20", amount: -50000, method: "خزنة المحل", status: "paid", balance_after: 150000 }),
    ]);
    renderDetails();
    await openStatement();
    const invoice = statementRows().find((row) => row.textContent?.includes("فاتورة شراء"))!;
    expect(invoice.querySelector("td:nth-child(4)")?.textContent).toBe("آجل");
    expect(invoice.querySelector("td:nth-child(5)")?.textContent).toBe("غير مسددة");
    expect(statementRows().some((row) => row.textContent?.includes("دفعة #12"))).toBe(true);
  });

  it("folds invoice 18 partial purchase payments and keeps the later payment separate", async () => {
    statement = makeStatement(
      [
        line({ key: "p18", number: 18, date: "2026-11-26", at: "2026-11-26", created_at: "2026-11-26T23:58:07Z", amount: 245000, balance_after: 245000 }),
        line({ key: "cash", type: "payment", number: 18, at: "2026-11-26T23:58:07Z", created_at: "2026-11-26T23:58:07Z", origin: "purchase_invoice", date: "2026-11-26", amount: -100000, method: "خزنة المحل", status: "paid", balance_after: 145000 }),
        line({ key: "wallet", type: "payment", number: 18, at: "2026-11-26T23:58:07Z", created_at: "2026-11-26T23:58:07Z", origin: "purchase_invoice", date: "2026-11-26", amount: -100000, method: "محفظة فودافون", status: "paid", balance_after: 45000 }),
        line({ key: "later", type: "payment", number: 18, at: "2026-11-26T23:58:42Z", created_at: "2026-11-26T23:58:07Z", origin: "supplier_payment", date: "2026-11-26", amount: -20000, method: "خزنة المحل", status: "paid", balance_after: 25000, recorder: "أمين" }),
      ],
      { purchases: 245000, returns: 0, paid: 220000, remaining: 25000 },
      25000,
      [{ id: 18, number: 18, total: 245000, remaining: 25000 }],
    );
    renderDetails();
    await openStatement();
    expect(statementRows()).toHaveLength(2);
    const folded = statementRows().find((row) =>
      row.querySelector("td:nth-child(2)")?.textContent?.includes("فاتورة شراء #18"),
    )!;
    expect(folded).toBeTruthy();
    expect(folded.querySelector("td:nth-child(4)")?.textContent).toBe("نقدي 1,000 ج.م · فودافون 1,000 ج.م");
    expect(folded.querySelector("td:nth-child(5)")?.textContent).toBe("مسددة جزئيًا · باقي 250 ج.م");
    expect(folded.querySelector("td:nth-child(6)")?.textContent).toBe("450 ج.م");
    const later = statementRows().find((row) =>
      row.querySelector("td:nth-child(2)")?.textContent?.includes("دفعة #18"),
    )!;
    expect(later).toBeTruthy();
    expect(later.querySelector("td:nth-child(6)")?.textContent).toBe("250 ج.م");
    expect(screen.getByText("باقي له").parentElement!.parentElement!.querySelector("span.inline-flex")?.textContent).toBe("250 ج.م");

    fireEvent.click(folded);
    const details = screen.getByTestId("payment-details-p18");
    const amounts = [...details.querySelectorAll("span.inline-flex")].map((node) =>
      node.textContent?.replace(/\u00a0/g, " "),
    );
    expect(amounts.filter((text) => text === "1,000 ج.م")).toHaveLength(2);
    expect(details.textContent).toContain("دفعات وقت الشراء");
  });

  it("hides free-text activity when it matches a category after Arabic normalisation", async () => {
    renderDetails({ ...supplier, categories: "phones,accessories", business: "الإكسسوارات" });
    expect(await screen.findByText("إكسسوارات")).toBeTruthy();
    expect(screen.queryByText(/النشاط:/)).toBeNull();

    cleanup();
    renderDetails({ ...supplier, categories: "phones,accessories", business: "الهواتف والإكسسوارات" });
    expect(await screen.findByText("إكسسوارات")).toBeTruthy();
    expect(screen.queryByText(/النشاط:/)).toBeNull();

    cleanup();
    renderDetails({ ...supplier, categories: "phones", business: "بيع بالجملة" });
    expect(await screen.findByText("النشاط: بيع بالجملة")).toBeTruthy();
  });

  it("shows the due year only when it differs from the current one", async () => {
    schedule = scheduleRows.map((row) => ({
      ...row,
      due_date: "2027-11-30",
      original_due_date: "2027-11-30",
    }));
    renderDetails();
    expect(await screen.findByText("30 نوفمبر 2027")).toBeTruthy();
  });
});
