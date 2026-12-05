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

const profitReport = {
  period: { from: "2026-12-01", to: "2026-12-05" },
  summary: { net_sales: 26_000, net_cost: 13_600, damaged_cost: 2_000, profit: 12_400 },
  days: [
    { date: "2026-12-01", net_sales: 17_000, net_cost: 5_000, damaged_cost: 0, profit: 12_000 },
    { date: "2026-12-03", net_sales: -1_000, net_cost: -400, damaged_cost: 2_000, profit: -600 },
  ],
};

function renderWith(permissions: string[]) {
  return render(
    <PermissionsProvider permissions={permissions} isOwner={false}>
      <ReportsPage />
    </PermissionsProvider>,
  );
}

function mockProfit(profit: unknown) {
  apiMock.mockImplementation(async (url: string) => {
    if (String(url).startsWith("/reports/context")) return context;
    if (String(url).startsWith("/reports/sales")) return salesReport;
    if (String(url).startsWith("/reports/profit")) return profit;
    throw new Error(`unexpected url ${url}`);
  });
}

describe("ReportsPage profit tab", () => {
  it("renders cards, the daily table and the expenses note", async () => {
    mockProfit(profitReport);
    renderWith([...perms, "view.cost"]);

    fireEvent.click(await screen.findByRole("tab", { name: "الربح" }));

    expect(
      await screen.findByText("قبل المصروفات والمرتبات، ولا يشمل الصيانة"),
    ).toBeTruthy();
    expect(screen.getAllByText("صافي المبيعات").length).toBeGreaterThan(0);
    expect(screen.getAllByText("صافي التكلفة").length).toBeGreaterThan(0);
    expect(screen.getAllByText("تكلفة التالف").length).toBeGreaterThan(0);
    expect(screen.getAllByText("مجمل الربح").length).toBeGreaterThan(0);
    expect(screen.getByText("2026-12-01")).toBeTruthy();
    expect(screen.getByText("2026-12-03")).toBeTruthy();
    expect(screen.getAllByText("260").length).toBeGreaterThan(0);
    expect(screen.getAllByText("136").length).toBeGreaterThan(0);
    expect(screen.getAllByText("20").length).toBeGreaterThan(0);
    expect(screen.getAllByText("124").length).toBeGreaterThan(0);
    expect(screen.getAllByText("-6").length).toBeGreaterThan(0);
  });

  it("shows an empty state when the period has no rows", async () => {
    mockProfit({
      ...profitReport,
      summary: { net_sales: 0, net_cost: 0, damaged_cost: 0, profit: 0 },
      days: [],
    });
    renderWith([...perms, "view.cost"]);

    fireEvent.click(await screen.findByRole("tab", { name: "الربح" }));

    expect(
      await screen.findByText("لا توجد مبيعات أو مرتجعات في هذه الفترة"),
    ).toBeTruthy();
  });

  it("shows a profit error with retry (no silent failure)", async () => {
    let failProfit = true;
    apiMock.mockImplementation(async (url: string) => {
      if (String(url).startsWith("/reports/context")) return context;
      if (String(url).startsWith("/reports/sales")) return salesReport;
      if (String(url).startsWith("/reports/profit")) {
        if (failProfit) {
          failProfit = false;
          throw new Error("network");
        }
        return profitReport;
      }
      throw new Error(`unexpected url ${url}`);
    });
    renderWith([...perms, "view.cost"]);

    fireEvent.click(await screen.findByRole("tab", { name: "الربح" }));

    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toContain("تعذر تحميل تقرير الربح");

    fireEvent.click(screen.getByRole("button", { name: "إعادة المحاولة" }));
    expect(
      await screen.findByText("قبل المصروفات والمرتبات، ولا يشمل الصيانة"),
    ).toBeTruthy();
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("hides the profit tab without view.cost even when tab.reports.profit is granted", async () => {
    mockProfit(profitReport);
    renderWith(perms);

    await screen.findByRole("tab", { name: "المبيعات" });
    expect(screen.queryByRole("tab", { name: "الربح" })).toBeNull();
  });
});

const inventoryReport = {
  summary: {
    active_products: 2,
    low_stock_products: 1,
    out_of_stock_products: 1,
    available_phones: 3,
    products_lot_cost: 6000,
    products_unlotted_cost: 1500,
    phones_cost: 20000,
    total_cost: 27500,
  },
  alerts: {
    items: [
      { product_id: 1, name: "سماعة", min_qty: 2, current_qty: 0, status: "out" },
    ],
    page: 1,
    page_size: 20,
    total: 1,
  },
  last_stocktake: {
    count_id: 7,
    completed_at: "2026-12-01T10:00:00Z",
    shortage_cost: 300,
    surplus_cost: 100,
    missing_phones_count: 2,
  },
};

function mockInventory() {
  apiMock.mockImplementation(async (url: string) => {
    if (String(url).startsWith("/reports/context")) return context;
    if (String(url).startsWith("/reports/sales")) return salesReport;
    if (String(url).startsWith("/reports/inventory")) return inventoryReport;
    throw new Error(`unexpected url ${url}`);
  });
}

describe("ReportsPage inventory tab", () => {
  it("shows current-stock report and hides cost fields without view.cost", async () => {
    mockInventory();
    renderWith([...perms]);

    fireEvent.click(await screen.findByRole("tab", { name: "المخزون" }));

    expect(await screen.findByText("الرصيد الحالي")).toBeTruthy();
    expect(screen.getByText("المنتجات النشطة")).toBeTruthy();
    expect(screen.getByText("سماعة")).toBeTruthy();
    expect(screen.getByText("آخر جرد مكتمل")).toBeTruthy();
    expect(screen.getByText("هواتف مفقودة")).toBeTruthy();

    expect(screen.queryByText("قيمة تكلفة المخزون")).toBeNull();
    expect(screen.queryByText("تكلفة الدفعات")).toBeNull();
    expect(screen.queryByText("تكلفة بدون دفعة")).toBeNull();
    expect(screen.queryByText("تكلفة الهواتف")).toBeNull();
    expect(screen.queryByText("إجمالي قيمة التكلفة")).toBeNull();
    expect(screen.queryByText("تكلفة العجز")).toBeNull();
    expect(screen.queryByText("تكلفة الزيادة")).toBeNull();

    // period filter is hidden on the inventory tab
    expect(screen.queryByLabelText("من")).toBeNull();
  });

  it("shows cost fields with view.cost", async () => {
    mockInventory();
    renderWith([...perms, "view.cost"]);

    fireEvent.click(await screen.findByRole("tab", { name: "المخزون" }));

    expect(await screen.findByText("قيمة تكلفة المخزون")).toBeTruthy();
    expect(screen.getByText("تكلفة الدفعات")).toBeTruthy();
    expect(screen.getByText("تكلفة بدون دفعة")).toBeTruthy();
    expect(screen.getByText("تكلفة الهواتف")).toBeTruthy();
    expect(screen.getByText("إجمالي قيمة التكلفة")).toBeTruthy();
    expect(screen.getByText("تكلفة العجز")).toBeTruthy();
    expect(screen.getByText("تكلفة الزيادة")).toBeTruthy();
  });
});

const purchasesReportFixture = {
  period: { from: "2026-12-01", to: "2026-12-05" },
  summary: { invoice_count: 3, purchases_total: 90_000, returns_count: 1, returns_total: 10_000, net_total: 80_000 },
  days: [
    { date: "2026-12-01", invoice_count: 2, purchases_total: 70_000, returns_count: 0, returns_total: 0, net_total: 70_000 },
    { date: "2026-12-02", invoice_count: 1, purchases_total: 20_000, returns_count: 1, returns_total: 10_000, net_total: 10_000 },
  ],
  suppliers: [
    { supplier_id: 7, supplier_name: "مورد الاختبار", invoice_count: 2, purchases_total: 70_000, returns_count: 1, returns_total: 10_000, net_total: 60_000 },
    { supplier_id: null, supplier_name: null, invoice_count: 1, purchases_total: 20_000, returns_count: 0, returns_total: 0, net_total: 20_000 },
  ],
};

function mockPurchases(purchases: unknown) {
  apiMock.mockImplementation(async (url: string) => {
    if (String(url).startsWith("/reports/context")) return context;
    if (String(url).startsWith("/reports/sales")) return salesReport;
    if (String(url).startsWith("/reports/purchases")) return purchases;
    throw new Error(`unexpected url ${url}`);
  });
}

describe("ReportsPage purchases tab", () => {
  it("shows cards, daily table and supplier table with an individuals row", async () => {
    mockPurchases(purchasesReportFixture);
    renderWith([...perms, "view.cost"]);
    fireEvent.click((await screen.findAllByText("المشتريات"))[0]!);

    expect((await screen.findAllByText("إجمالي المشتريات")).length).toBeGreaterThan(0);
    expect(screen.getAllByText("مرتجعات الشراء").length).toBeGreaterThan(0);
    expect(screen.getByText("2026-12-01")).toBeTruthy();
    expect(screen.getByText("مورد الاختبار")).toBeTruthy();
    expect(screen.getByText("أفراد (بدون مورد)")).toBeTruthy();
    expect(screen.getAllByText("900").length).toBeGreaterThan(0);
  });

  it("shows an empty state when the period has no rows", async () => {
    mockPurchases({
      ...purchasesReportFixture,
      summary: { invoice_count: 0, purchases_total: 0, returns_count: 0, returns_total: 0, net_total: 0 },
      days: [],
      suppliers: [],
    });
    renderWith([...perms, "view.cost"]);
    fireEvent.click((await screen.findAllByText("المشتريات"))[0]!);
    expect(await screen.findByText("لا توجد مشتريات أو مرتجعات في هذه الفترة")).toBeTruthy();
  });

  it("shows an error with retry (no silent failure)", async () => {
    let fail = true;
    apiMock.mockImplementation(async (url: string) => {
      if (String(url).startsWith("/reports/context")) return context;
      if (String(url).startsWith("/reports/sales")) return salesReport;
      if (String(url).startsWith("/reports/purchases")) {
        if (fail) {
          fail = false;
          throw new Error("network");
        }
        return purchasesReportFixture;
      }
      throw new Error(`unexpected url ${url}`);
    });
    renderWith([...perms, "view.cost"]);
    fireEvent.click((await screen.findAllByText("المشتريات"))[0]!);

    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toContain("تعذر تحميل تقرير المشتريات");
    fireEvent.click(screen.getByRole("button", { name: "إعادة المحاولة" }));
    expect((await screen.findAllByText("إجمالي المشتريات")).length).toBeGreaterThan(0);
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("hides the purchases tab without view.cost even when tab.reports.purchases is granted", async () => {
    mockPurchases(purchasesReportFixture);
    renderWith(perms);
    await screen.findAllByText("المبيعات");
    expect(screen.queryByText("المشتريات")).toBeNull();
  });
});

describe("ReportsPage period presets", () => {
  it("marks the selected preset and clears it when the dates are edited", async () => {
    mockReports(salesReport);
    renderPage();
    const pressed = (name: string) =>
      screen.getByRole("button", { name }).getAttribute("aria-pressed");

    await waitFor(() => {
      expect(screen.getByRole("button", { name: "اليوم" })).toHaveProperty("disabled", false);
    });
    expect(pressed("الشهر")).toBe("true");
    expect(pressed("اليوم")).toBe("false");

    fireEvent.click(screen.getByRole("button", { name: "الأسبوع" }));
    expect(pressed("الأسبوع")).toBe("true");
    expect(pressed("الشهر")).toBe("false");

    fireEvent.click(screen.getByRole("button", { name: "الشهر السابق" }));
    expect(pressed("الشهر السابق")).toBe("true");
    expect(pressed("الأسبوع")).toBe("false");

    fireEvent.change(screen.getByLabelText("من"), { target: { value: "2026-11-05" } });
    for (const name of ["اليوم", "الأسبوع", "الشهر", "الشهر السابق"]) {
      expect(pressed(name)).toBe("false");
    }
  });
});
