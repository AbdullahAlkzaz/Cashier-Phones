// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { PermissionsProvider } from "../lib/usePermissions";
import { ReportsPage } from "./ReportsPage";

const apiMock = vi.hoisted(() => vi.fn());
vi.mock("../lib/api", () => ({
  api: (...args: unknown[]) => apiMock(...args),
}));

const perms = ["page.reports", "tab.reports.sales", "tab.reports.profit", "tab.reports.inventory", "tab.reports.purchases", "tab.reports.debts", "tab.reports.repairs", "tab.reports.cash"];

const context = {
  today: "2026-12-05",
  current_month: { from: "2026-12-01", to: "2026-12-31" },
  previous_month: { from: "2026-11-01", to: "2026-11-30" },
};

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

describe("ReportsPage", () => {
  it("shows error and retry when context load fails (no silent failure)", async () => {
    apiMock.mockRejectedValueOnce(new Error("network"));
    renderPage();

    expect((await screen.findByRole("alert")).textContent).toContain("تعذر تحميل فترة التقارير");
    const retry = screen.getByRole("button", { name: "إعادة المحاولة" });
    expect(retry).toBeTruthy();

    // period buttons stay disabled until context is available
    expect(screen.getByRole("button", { name: "اليوم" })).toHaveProperty("disabled", true);

    apiMock.mockResolvedValueOnce(context);
    fireEvent.click(retry);

    await waitFor(() => {
      expect(screen.getByRole("button", { name: "اليوم" })).toHaveProperty("disabled", false);
    });
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("loads context and applies period buttons from server today", async () => {
    apiMock.mockResolvedValueOnce(context);
    renderPage();

    await waitFor(() => {
      expect(screen.getByRole("button", { name: "اليوم" })).toHaveProperty("disabled", false);
    });

    const from = screen.getByLabelText("من") as HTMLInputElement;
    const to = screen.getByLabelText("إلى") as HTMLInputElement;
    expect(from.value).toBe("2026-12-01");
    expect(to.value).toBe("2026-12-05");

    fireEvent.click(screen.getByRole("button", { name: "اليوم" }));
    expect(from.value).toBe("2026-12-05");
    expect(to.value).toBe("2026-12-05");

    fireEvent.click(screen.getByRole("button", { name: "الأسبوع" }));
    expect(from.value).toBe("2026-11-29");
    expect(to.value).toBe("2026-12-05");

    fireEvent.click(screen.getByRole("button", { name: "الشهر السابق" }));
    expect(from.value).toBe("2026-11-01");
    expect(to.value).toBe("2026-11-30");

    fireEvent.click(screen.getByRole("button", { name: "الشهر" }));
    expect(from.value).toBe("2026-12-01");
    expect(to.value).toBe("2026-12-05");
  });
});

const salesReport = {
  period: { from: "2026-12-01", to: "2026-12-05" },
  summary: {
    invoice_count: 3,
    sales_total: 50_000,
    returns_count: 1,
    returns_total: 5_000,
    net_total: 45_000,
  },
  days: [
    {
      date: "2026-12-01",
      invoice_count: 2,
      sales_total: 30_000,
      returns_count: 1,
      returns_total: 5_000,
      net_total: 25_000,
    },
    {
      date: "2026-12-02",
      invoice_count: 1,
      sales_total: 20_000,
      returns_count: 0,
      returns_total: 0,
      net_total: 20_000,
    },
  ],
};

function mockReports(sales: unknown) {
  apiMock.mockImplementation(async (url: string) => {
    if (String(url).startsWith("/reports/context")) return context;
    if (String(url).startsWith("/reports/sales")) return sales;
    throw new Error(`unexpected url ${url}`);
  });
}

describe("ReportsPage sales tab", () => {
  it("renders summary cards and the daily table", async () => {
    mockReports(salesReport);
    renderPage();

    expect((await screen.findAllByText("إجمالي المبيعات")).length).toBeGreaterThan(0);
    expect(screen.getAllByText("عدد الفواتير").length).toBeGreaterThan(0);
    expect(screen.getAllByText("المرتجعات").length).toBeGreaterThan(0);
    expect(screen.getAllByText("الصافي").length).toBeGreaterThan(0);
    expect(screen.getByText("التاريخ")).toBeTruthy();
    expect(screen.getByText("2026-12-01")).toBeTruthy();
    expect(screen.getByText("2026-12-02")).toBeTruthy();
    expect(screen.getAllByText("500").length).toBeGreaterThan(0);
    expect(screen.getAllByText("450").length).toBeGreaterThan(0);
  });

  it("shows an empty state when the period has no rows", async () => {
    mockReports({ ...salesReport, summary: { ...salesReport.summary, invoice_count: 0, sales_total: 0, returns_count: 0, returns_total: 0, net_total: 0 }, days: [] });
    renderPage();

    expect(
      await screen.findByText("لا توجد مبيعات أو مرتجعات في هذه الفترة"),
    ).toBeTruthy();
  });

  it("shows a report error with retry (no silent failure)", async () => {
    let failSales = true;
    apiMock.mockImplementation(async (url: string) => {
      if (String(url).startsWith("/reports/context")) return context;
      if (String(url).startsWith("/reports/sales")) {
        if (failSales) {
          failSales = false;
          throw new Error("network");
        }
        return salesReport;
      }
      throw new Error(`unexpected url ${url}`);
    });
    renderPage();

    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toContain("تعذر تحميل تقرير المبيعات");

    fireEvent.click(screen.getByRole("button", { name: "إعادة المحاولة" }));
    expect(await screen.findByText("التاريخ")).toBeTruthy();
    expect(screen.queryByRole("alert")).toBeNull();
  });
});
