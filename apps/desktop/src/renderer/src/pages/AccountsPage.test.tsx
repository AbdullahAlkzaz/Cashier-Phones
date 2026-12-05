// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { PermissionsProvider } from "../lib/usePermissions";
import { AccountsPage } from "./AccountsPage";

const apiMock = vi.hoisted(() => vi.fn());

vi.mock("../lib/api", () => ({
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

vi.mock("./accounts/ClosingTab", () => ({ ClosingTab: () => <div>tab-closing</div> }));
vi.mock("./accounts/CashboxTab", () => ({ CashboxTab: () => <div>tab-cashbox</div> }));
vi.mock("./accounts/ExpensesTab", () => ({ ExpensesTab: () => <div>tab-expenses</div> }));
vi.mock("./accounts/ClosingsLogTab", () => ({ ClosingsLogTab: () => <div>tab-log</div> }));
vi.mock("./accounts/WalletsTab", () => ({ WalletsTab: () => <div>tab-wallets</div> }));
vi.mock("./accounts/DebtsTab", () => ({ DebtsTab: () => <div>tab-debts</div> }));
vi.mock("./accounts/FinancialPositionTab", () => ({
  FinancialPositionTab: () => <div>tab-financial</div>,
}));

function renderPage(permissions: string[], isOwner: boolean) {
  const node: ReactNode = <AccountsPage />;
  return render(
    <PermissionsProvider permissions={permissions} isOwner={isOwner}>
      {node}
    </PermissionsProvider>,
  );
}

const called = (url: string) =>
  apiMock.mock.calls.some(([request]) => String(request).startsWith(url));

describe("AccountsPage permissions", () => {
  beforeEach(() => {
    apiMock.mockReset();
    apiMock.mockImplementation(async (url: string) => {
      if (url === "/accounts") return [{ code: "shop", name: "خزنة المحل", balance: 0 }];
      if (url === "/accounts/closings/alerts") return { count: 2 };
      return {};
    });
  });
  afterEach(cleanup);

  it("shows every tab and loads balances/alerts for the owner without any password prompt", async () => {
    renderPage([], true);
    for (const label of [
      "التقفيل اليومي",
      "الخزنة",
      "المصروفات",
      "المحافظ",
      "الديون",
      "المركز المالي",
    ])
      expect(screen.getByRole("tab", { name: label })).toBeTruthy();
    await waitFor(() => {
      expect(called("/accounts")).toBe(true);
      expect(called("/accounts/closings/alerts")).toBe(true);
      expect(screen.getByRole("tab", { name: "سجل التقفيل (2)" })).toBeTruthy();
    });
    expect(screen.getByText(/تقفيل بفرق لم تتم مراجعته/)).toBeTruthy();
    expect(screen.getByRole("button", { name: "مراجعة" })).toBeTruthy();
    expect(screen.queryByText("فتح صلاحية المالك")).toBeNull();
    expect(screen.getByText("tab-closing")).toBeTruthy();

    fireEvent.click(screen.getByRole("tab", { name: "الديون" }));
    expect(screen.getByText("tab-debts")).toBeTruthy();
    expect(screen.getByText("لينا عند الناس وعلينا للموردين — بالأرقام وبساطة")).toBeTruthy();

    fireEvent.click(screen.getByRole("tab", { name: "المركز المالي" }));
    expect(screen.getByText("tab-financial")).toBeTruthy();
    expect(screen.getByText("صورة سريعة للمحل: النقدية والمخزون والديون")).toBeTruthy();
  });

  it("defaults to the first allowed tab for a cashier and never loads owner balances", async () => {
    renderPage(
      ["page.accounts", "tab.accounts.closing", "tab.accounts.expenses", "action.expense.create"],
      false,
    );
    expect(screen.queryByRole("tab", { name: "الخزنة" })).toBeNull();
    expect(screen.queryByRole("tab", { name: "المحافظ" })).toBeNull();
    expect(screen.getByText("tab-closing")).toBeTruthy();
    expect(called("/accounts")).toBe(false);
    expect(called("/accounts/closings/alerts")).toBe(false);
    expect(screen.queryByText("فتح صلاحية المالك")).toBeNull();

    fireEvent.click(screen.getByRole("tab", { name: "المصروفات" }));
    expect(screen.getByText("tab-expenses")).toBeTruthy();
    expect(screen.queryByText("فتح صلاحية المالك")).toBeNull();
  });

  it("shows a plain no-permission card when page.accounts is missing", () => {
    renderPage(["page.sales"], false);
    expect(screen.getByText("لا تملك صلاحية فتح الحسابات")).toBeTruthy();
    expect(screen.queryByRole("tab")).toBeNull();
    expect(apiMock.mock.calls.length).toBe(0);
    expect(screen.queryByText("فتح صلاحية المالك")).toBeNull();
  });
});
