// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { PermissionsProvider } from "../lib/usePermissions";
import { ar } from "../lib/ar";
import { cairoToday, periodFor } from "../lib/dashboardMath";
import { clearQuickAction, peekQuickAction } from "../lib/quickActions";
import { DashboardPage } from "./DashboardPage";

const apiMock = vi.hoisted(() => vi.fn());
vi.mock("../lib/api", () => ({
  api: (...args: unknown[]) => apiMock(...args),
}));

const today = cairoToday();
const salesReport = {
  summary: { invoice_count: 2, sales_total: 10000, returns_total: 0, net_total: 10000 },
  days: [{ date: today, sales_total: 10000, net_total: 10000 }],
};

const paths = (): string[] => apiMock.mock.calls.map((call) => String(call[0]));

function renderDashboard(perms: string[]) {
  const onNavigate = vi.fn();
  render(
    <PermissionsProvider permissions={perms} isOwner={false}>
      <DashboardPage shopName="Alpha" onNavigate={onNavigate} />
    </PermissionsProvider>,
  );
  return onNavigate;
}

beforeEach(() => {
  apiMock.mockReset();
  apiMock.mockImplementation(async (path: string) => {
    if (path.startsWith("/reports/sales")) return salesReport;
    throw new Error(`unexpected request ${path}`);
  });
});

afterEach(() => {
  cleanup();
  clearQuickAction("sale");
  clearQuickAction("repair");
});

describe("DashboardPage", () => {
  it("always shows the search field at the top", () => {
    renderDashboard(["page.home"]);
    expect(screen.getByRole("combobox", { name: "بحث عام" })).toBeTruthy();
  });

  it("shows only the cards the session may see and requests only their reports", async () => {
    renderDashboard(["page.home", "tab.reports.sales"]);
    await screen.findByText(ar.dashboard.todaySales);
    expect(screen.queryByText(ar.dashboard.repairsTitle)).toBeNull();
    expect(screen.queryByText(ar.dashboard.inventoryTitle)).toBeNull();
    expect(screen.queryByText(ar.dashboard.debtsTitle)).toBeNull();
    expect(paths().some((p) => p.startsWith("/reports/repairs"))).toBe(false);
    expect(paths().some((p) => p.startsWith("/reports/inventory"))).toBe(false);
    expect(paths().some((p) => p.startsWith("/reports/debts"))).toBe(false);
  });

  it("shows the no-access message when nothing is allowed", () => {
    renderDashboard(["page.home"]);
    expect(screen.getByText(ar.dashboard.noAccess)).toBeTruthy();
    expect(apiMock).not.toHaveBeenCalled();
  });

  it("shows action buttons, not the empty message, to a cashier without report tabs", () => {
    renderDashboard(["page.home", "page.sales", "action.sale.create", "page.repairs", "action.repair.intake"]);
    expect(screen.getByRole("button", { name: ar.dashboard.actions.sale })).toBeTruthy();
    expect(screen.getByRole("button", { name: ar.dashboard.actions.repair })).toBeTruthy();
    expect(screen.queryByText(ar.dashboard.noAccess)).toBeNull();
    expect(apiMock).not.toHaveBeenCalled();
  });

  it("hides an action when its action permission is missing", () => {
    renderDashboard(["page.home", "page.sales"]);
    expect(screen.queryByRole("button", { name: ar.dashboard.actions.sale })).toBeNull();
  });

  it("asks the page to open its form and navigates", () => {
    const onNavigate = renderDashboard(["page.home", "page.sales", "action.sale.create"]);
    fireEvent.click(screen.getByRole("button", { name: ar.dashboard.actions.sale }));
    expect(onNavigate).toHaveBeenCalledWith("sales");
    expect(peekQuickAction("sale")).toBe(true);
  });

  it("shows the purchase, expense and closing buttons by permission", () => {
    renderDashboard([
      "page.home",
      "page.purchases",
      "action.purchase.create",
      "page.accounts",
      "tab.accounts.expenses",
      "action.expense.create",
      "tab.accounts.closing",
      "action.closing.count",
    ]);
    expect(screen.getByRole("button", { name: ar.dashboard.actions.purchase })).toBeTruthy();
    expect(screen.getByRole("button", { name: ar.dashboard.actions.expense })).toBeTruthy();
    expect(screen.getByRole("button", { name: ar.dashboard.actions.closing })).toBeTruthy();
  });

  it("opens the accounts page on the expense form", () => {
    const onNavigate = renderDashboard([
      "page.home",
      "page.accounts",
      "tab.accounts.expenses",
      "action.expense.create",
    ]);
    fireEvent.click(screen.getByRole("button", { name: ar.dashboard.actions.expense }));
    expect(onNavigate).toHaveBeenCalledWith("accounts");
    expect(peekQuickAction("expense")).toBe(true);
  });

  it("reloads the reports when the period changes", async () => {
    renderDashboard(["page.home", "tab.reports.sales"]);
    await screen.findByText(ar.dashboard.todaySales);
    fireEvent.click(screen.getByRole("button", { name: ar.dashboard.presets.week }));
    const week = periodFor("week", cairoToday());
    await waitFor(() =>
      expect(paths()).toContain(`/reports/sales?date_from=${week.from}&date_to=${week.to}`),
    );
  });
});


describe("DashboardPage work lists", () => {
  const readyRow = {
    id: 7,
    number: 12,
    customer_name: "أحمد",
    customer_phone: "01000000000",
    device_model: "iPhone 11",
    fault: "شاشة",
    status: "ready",
    estimated_price: 100000,
    final_price: 150000,
    received_at: "2026-12-01",
    deposits_paid: 50000,
    paid_net: 50000,
  };
  const inventoryReport = {
    summary: {
      active_products: 10,
      low_stock_products: 1,
      out_of_stock_products: 1,
      available_phones: 2,
    },
    alerts: {
      items: [{ product_id: 3, name: "شاحن 20W", min_qty: 5, current_qty: 0, status: "out" }],
      page: 1,
      page_size: 6,
      total: 1,
    },
    last_stocktake: null,
  };

  function renderWork(perms: string[]) {
    const onOpen = vi.fn();
    const onNavigate = vi.fn();
    render(
      <PermissionsProvider permissions={perms} isOwner={false}>
        <DashboardPage shopName="Alpha" onNavigate={onNavigate} onOpen={onOpen} />
      </PermissionsProvider>,
    );
    return { onOpen, onNavigate };
  }

  beforeEach(() => {
    apiMock.mockReset();
    apiMock.mockImplementation(async (path: string) => {
      if (path.startsWith("/repairs?status=ready"))
        return { items: [readyRow], page: 1, page_size: 6, total: 1 };
      if (path.startsWith("/reports/inventory")) return inventoryReport;
      throw new Error(`unexpected request ${path}`);
    });
  });

  it("lists devices ready for delivery and opens the ticket from its button", async () => {
    const { onOpen } = renderWork(["page.home", "page.repairs", "action.repair.deliver"]);
    await screen.findByText("iPhone 11");
    expect(paths()).toContain("/repairs?status=ready&page=1&page_size=6");
    fireEvent.click(screen.getByRole("button", { name: new RegExp(ar.dashboard.readyDeliver) }));
    expect(onOpen).toHaveBeenCalledWith({ type: "repair", id: 7 });
  });

  it("does not request ready devices without the deliver permission", () => {
    renderWork(["page.home", "page.repairs", "action.repair.work"]);
    expect(apiMock).not.toHaveBeenCalled();
    expect(screen.queryByText(ar.dashboard.readyTitle)).toBeNull();
  });

  it("lists low-stock products and opens one in the inventory page", async () => {
    const { onOpen } = renderWork(["page.home", "tab.reports.inventory", "page.inventory"]);
    await screen.findByText("شاحن 20W");
    expect(paths()).toContain("/reports/inventory?page=1&page_size=6");
    fireEvent.click(screen.getByRole("button", { name: /شاحن 20W/ }));
    expect(onOpen).toHaveBeenCalledWith({ type: "product", id: 3 });
  });

  it("shows low-stock products as plain rows when the inventory page is not allowed", async () => {
    renderWork(["page.home", "tab.reports.inventory"]);
    await screen.findByText("شاحن 20W");
    expect(screen.queryByRole("button", { name: /شاحن 20W/ })).toBeNull();
  });
});


describe("DashboardPage with few permissions", () => {
  it("shows no period tabs when no card depends on the period", async () => {
    apiMock.mockReset();
    apiMock.mockImplementation(async (path: string) => {
      if (path.startsWith("/repairs?status=ready")) return { items: [], page: 1, page_size: 6, total: 0 };
      throw new Error(`unexpected request ${path}`);
    });
    render(
      <PermissionsProvider permissions={["page.home", "page.repairs", "action.repair.deliver"]} isOwner={false}>
        <DashboardPage shopName="Alpha" onNavigate={vi.fn()} />
      </PermissionsProvider>,
    );
    await screen.findByText(ar.dashboard.readyNone);
    expect(screen.queryByRole("group", { name: ar.dashboard.periodLabel })).toBeNull();
  });
});
