// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { PermissionsProvider } from "../lib/usePermissions";
import { ReturnsList } from "./ReturnPanel";

const apiMock = vi.hoisted(() => vi.fn());

vi.mock("../lib/api", () => ({
  api: (...args: unknown[]) => apiMock(...args),
  ApiRequestError: class ApiRequestError extends Error {
    messageAr: string;
    constructor(_status: number, _code: string, messageAr: string) {
      super(messageAr);
      this.messageAr = messageAr;
    }
  },
}));
vi.mock("./Toast", () => ({ useToast: () => ({ toast: vi.fn() }) }));

const rows = [
  {
    id: 1,
    number: 5,
    return_date: "2026-11-05",
    total_refund: 3000,
    debt_reduction: 0,
    cash_refund: 3000,
    reason: "عيب",
    invoice_number: 12,
    supplier_name: "مورد الاختبار",
  },
  {
    id: 2,
    number: 6,
    return_date: "2026-11-06",
    total_refund: 2000,
    debt_reduction: 2000,
    cash_refund: 0,
    reason: "زيادة كمية",
    invoice_number: 13,
    supplier_name: "مورد ثانٍ",
  },
];

function renderList() {
  return render(
    <PermissionsProvider permissions={["page.purchases"]} isOwner={false}>
      <ReturnsList kind="purchase" />
    </PermissionsProvider>,
  );
}

beforeEach(() => {
  apiMock.mockReset();
  apiMock.mockImplementation(async (url: string) => {
    if (String(url).startsWith("/purchase-returns?"))
      return { items: rows, page: 1, page_size: 10, total: rows.length };
    if (String(url) === "/purchase-returns/1")
      return { ...rows[0]!, items: [{ id: 1, product_name: "شاحن", qty: 1, line_total: 3000 }] };
    return {};
  });
});
afterEach(cleanup);

describe("جدول مرتجعات الشراء", () => {
  it("التاريخ الموحد وطريقة الاسترداد ورقم المرتجع والفاتورة الأصلية", async () => {
    renderList();
    expect(await screen.findByText("5 نوفمبر 2026")).toBeTruthy();
    expect(screen.getByText("6 نوفمبر 2026")).toBeTruthy();
    expect(screen.getByText("استرداد نقدي")).toBeTruthy();
    expect(screen.getByText("خصم من الحساب")).toBeTruthy();
    const row = screen.getByText("استرداد نقدي").closest("tr")!;
    expect(row.textContent).toContain("#5");
    expect(row.textContent).toContain("#12");
  });

  it("ضغط الصف أو قائمة ⋯ يفتح التفاصيل", async () => {
    const user = userEvent.setup();
    renderList();
    const cell = await screen.findByText("استرداد نقدي");
    const row = cell.closest("tr")!;
    await user.click(row);
    await waitFor(() =>
      expect(apiMock).toHaveBeenCalledWith("/purchase-returns/1"),
    );
    expect(await screen.findByText("شاحن")).toBeTruthy();

    await user.click(screen.getByRole("button", { name: "خيارات المرتجع 5" }));
    expect(screen.getByRole("menuitem", { name: "إخفاء التفاصيل" })).toBeTruthy();
  });
});
