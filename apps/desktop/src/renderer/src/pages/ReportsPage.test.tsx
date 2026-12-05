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
