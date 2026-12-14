// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen, within } from "@testing-library/react";
import { PermissionsProvider } from "../lib/usePermissions";
import { SaleDetailDialog } from "./SaleDetailDialog";

const apiMock = vi.hoisted(() => vi.fn());
vi.mock("../lib/api", () => ({
  api: (...args: unknown[]) => apiMock(...args),
  ApiRequestError: class ApiRequestError extends Error {
    messageAr: string;
    constructor(_s: number, _c: string, messageAr: string) {
      super(messageAr);
      this.messageAr = messageAr;
    }
  },
}));
vi.mock("./Toast", () => ({ useToast: () => ({ toast: vi.fn() }) }));

const IMEI = "490154203237518";
const product = {
  id: 11, phone_id: null, product_name: "شاحن", qty: 2,
  unit_price: 5000, line_total: 10000, imei: null,
};
const phone = {
  id: 12, phone_id: 5, phone_brand: "سامسونج", phone_model: "A54", qty: 1,
  unit_price: 15000, line_total: 15000, imei: IMEI,
};
const phoneWithoutImei = { ...phone, imei: null };

function renderDialog(items: unknown[]) {
  apiMock.mockImplementation(async (url: string) => {
    if (url === "/sales/1") {
      return {
        id: 1, number: 42, invoice_date: "2026-11-29",
        created_at: "2026-11-29T10:30:00Z", status: "posted",
        subtotal: 26000, tax: 0, total: 25000, paid: 25000, remaining: 0,
        payment_status: "paid", profit: 8000, payments: [], items,
      };
    }
    return {};
  });
  return render(
    <PermissionsProvider permissions={[]} isOwner>
      <SaleDetailDialog invoiceId={1} onClose={vi.fn()} onReturn={vi.fn()} />
    </PermissionsProvider>,
  );
}

async function itemsTable() {
  const dialog = await screen.findByTestId("sale-detail-dialog");
  return within(dialog).getByTestId("sale-detail-items");
}

function rowWith(table: HTMLElement, text: string) {
  return within(table).getByText(text).closest("tr");
}

beforeEach(() => apiMock.mockReset());
afterEach(cleanup);

describe("SaleDetailDialog: قاعدة عمود IMEI", () => {
  it("فاتورة بلا هواتف: بدون عمود IMEI", async () => {
    renderDialog([product]);
    const table = await itemsTable();
    expect(within(table).queryByRole("columnheader", { name: "IMEI" })).toBeNull();
    expect(rowWith(table, "شاحن")?.textContent).not.toContain(IMEI);
  });

  it("هواتف فقط: العمود ظاهر ويعرض الرقم", async () => {
    renderDialog([phone]);
    const table = await itemsTable();
    expect(within(table).getByRole("columnheader", { name: "IMEI" })).toBeTruthy();
    expect(rowWith(table, "سامسونج A54")?.textContent).toContain(IMEI);
  });

  it("مختلطة: العمود ظاهر وشرطة لغير الهواتف", async () => {
    renderDialog([product, phone]);
    const table = await itemsTable();
    expect(within(table).getByRole("columnheader", { name: "IMEI" })).toBeTruthy();
    expect(rowWith(table, "شاحن")?.textContent).toContain("—");
    expect(rowWith(table, "سامسونج A54")?.textContent).toContain(IMEI);
  });

  it("هاتف بدون IMEI: العمود ظاهر وشرطة في الخلية", async () => {
    renderDialog([phoneWithoutImei]);
    const table = await itemsTable();
    expect(within(table).getByRole("columnheader", { name: "IMEI" })).toBeTruthy();
    expect(rowWith(table, "سامسونج A54")?.textContent).toContain("—");
  });
});
