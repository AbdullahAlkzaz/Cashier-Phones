// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import { PermissionsProvider } from "../lib/usePermissions";
import { ReportsPage } from "./ReportsPage";

const apiMock = vi.hoisted(() => vi.fn());
vi.mock("../lib/api", () => ({
  api: (...args: unknown[]) => apiMock(...args),
}));

// Only the debts tab is visible, so it is the active tab and no other report is fetched.
const perms = ["page.reports", "tab.reports.debts"];

const context = {
  today: "2026-12-05",
  current_month: { from: "2026-12-01", to: "2026-12-31" },
  previous_month: { from: "2026-11-01", to: "2026-11-30" },
};

const fullDebts = {
  customers: {
    items: [{ id: 1, name: "عميل أول", phone: "01000000000", remaining: 30000, oldest_doc_date: "2026-11-02T10:00:00Z" }],
    page: 1,
    page_size: 20,
    total: 1,
  },
  suppliers: [
    { id: 7, name: "مورد الشرق", phone: null, remaining: 500000, oldest_invoice_date: "2026-11-10", next_due_date: null },
  ],
  suppliers_visible: true,
  repairs: [
    { id: 3, number: 12, customer_name: "عميل صيانة", customer_phone: null, remaining: 15000, price_basis: "estimate" },
  ],
  totals: { receivables: 45000, customers: 30000, repairs: 15000, payables: 500000, net: -455000 },
};

function mockDebts(debts: unknown) {
  apiMock.mockImplementation(async (path: string) => {
    if (path.startsWith("/reports/context")) return context;
    if (path.startsWith("/reports/debts")) return debts;
    throw new Error(`unexpected request ${path}`);
  });
}

function renderPage() {
  return render(
    <PermissionsProvider permissions={perms} isOwner={false}>
      <ReportsPage />
    </PermissionsProvider>,
  );
}

beforeEach(() => {
  apiMock.mockReset();
});

afterEach(() => {
  cleanup();
});

describe("ReportsPage debts tab", () => {
  it("shows the snapshot, hides the period controls and marks estimated repairs", async () => {
    mockDebts(fullDebts);
    renderPage();

    expect(await screen.findByText("لينا عند الناس")).toBeTruthy();
    expect(screen.getByText("علينا للموردين")).toBeTruthy();
    expect(screen.getByText("عميل أول")).toBeTruthy();
    expect(screen.getByText("مورد الشرق")).toBeTruthy();
    expect(screen.getByText("عميل صيانة")).toBeTruthy();
    expect(screen.getByText("تقديري")).toBeTruthy();
    expect(screen.queryByText("الفترة")).toBeNull();
    expect(apiMock.mock.calls.some(([path]) => String(path).startsWith("/reports/debts?page=1"))).toBe(true);
  });

  it("hides supplier numbers and shows a notice when supplier balances are not visible", async () => {
    mockDebts({
      ...fullDebts,
      suppliers: [],
      suppliers_visible: false,
      totals: { ...fullDebts.totals, payables: null, net: null },
    });
    renderPage();

    expect(await screen.findByText("أرصدة الموردين غير متاحة لحسابك")).toBeTruthy();
    expect(screen.queryByText("علينا للموردين")).toBeNull();
    expect(screen.queryByText("الموردون الدائنون")).toBeNull();
    expect(screen.getByText("لينا عند الناس")).toBeTruthy();
  });

  it("shows an empty state for each table", async () => {
    mockDebts({
      customers: { items: [], page: 1, page_size: 20, total: 0 },
      suppliers: [],
      suppliers_visible: true,
      repairs: [],
      totals: { receivables: 0, customers: 0, repairs: 0, payables: 0, net: 0 },
    });
    renderPage();

    await waitFor(() => {
      expect(screen.getAllByText("لا توجد ديون").length).toBe(3);
    });
  });

  it("shows an error with retry when the report fails to load", async () => {
    apiMock.mockImplementation(async (path: string) => {
      if (path.startsWith("/reports/context")) return context;
      throw new Error("network");
    });
    renderPage();

    expect((await screen.findByRole("alert")).textContent).toContain("تعذّر تحميل تقرير الديون");
    expect(screen.getByRole("button", { name: "إعادة المحاولة" })).toBeTruthy();
  });
});
