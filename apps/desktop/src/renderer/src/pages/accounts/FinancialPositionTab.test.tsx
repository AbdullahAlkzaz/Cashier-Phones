// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { FinancialPositionTab } from "./FinancialPositionTab";

const apiMock = vi.hoisted(() => vi.fn());

vi.mock("../../lib/api", () => ({
  api: (...args: unknown[]) => apiMock(...args),
}));

describe("FinancialPositionTab", () => {
  afterEach(cleanup);

  it("shows net worth and opens the source of every figure", async () => {
    apiMock.mockReset();
    apiMock.mockResolvedValue({
      cash: 500_000,
      stock_cost: 200_000,
      receivables: 80_000,
      payables: 30_000,
      net: 750_000,
    });
    const onOpenCashbox = vi.fn();
    const onOpenInventory = vi.fn();
    const onOpenDebts = vi.fn();
    render(
      <FinancialPositionTab
        onOpenCashbox={onOpenCashbox}
        onOpenInventory={onOpenInventory}
        onOpenDebts={onOpenDebts}
      />,
    );

    expect(await screen.findByText("صافي المحل الآن")).toBeTruthy();
    expect(screen.getByText("7,500")).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "فتح مصدر نقدية في الخزائن والمحافظ" }));
    expect(onOpenCashbox).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByRole("button", { name: "فتح مصدر مخزون (بالتكلفة)" }));
    expect(onOpenInventory).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByRole("button", { name: "فتح مصدر علينا للموردين" }));
    expect(onOpenDebts).toHaveBeenCalledTimes(1);
  });
});
