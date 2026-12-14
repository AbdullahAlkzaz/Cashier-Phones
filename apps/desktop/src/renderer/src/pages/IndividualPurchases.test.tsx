// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { IndividualPurchases } from "./IndividualPurchases";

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

const IMEI = "490154203237518";
const product = {
  id: 11, phone_id: null, phone_brand: null, phone_model: null,
  imei: null, qty: 2, unit_cost: 5000, line_total: 10000,
};
const phone = {
  id: 12, phone_id: 5, phone_brand: "سامسونج", phone_model: "A54",
  imei: IMEI, qty: 1, unit_cost: 14000, line_total: 14000,
};
const phoneWithoutImei = { ...phone, imei: null };

const listRow = {
  id: 5, number: 7, invoice_date: "2026-11-29", total: 24000,
  status: "posted", seller_name: "أحمد", seller_phone: null,
  national_id_masked: null, devices: null, kind: "mixed",
};

async function renderAndOpen(items: unknown[]) {
  apiMock.mockImplementation(async (url: string) => {
    const u = String(url);
    if (u === "/individual-purchases/5") {
      return {
        id: 5, number: 7, invoice_date: "2026-11-29", total: 24000,
        status: "posted", notes: null,
        seller: { name: "أحمد", phone: null, national_id: null },
        items,
      };
    }
    if (u.startsWith("/individual-purchases")) {
      return { items: [listRow], page: 1, page_size: 10, total: 1 };
    }
    return {};
  });
  render(<IndividualPurchases />);
  const numberCell = await screen.findByText("#7");
  fireEvent.click(numberCell);
  await screen.findByText("فاتورة شراء #7 من فرد");
}

/** Data rows of the detail table, located through its IMEI header cell. */
function detailRows() {
  const header = screen.getByRole("columnheader", { name: "IMEI" });
  const table = header.closest("table")!;
  return within(table).getAllByRole("row").slice(1);
}

function imeiCell(row: HTMLElement) {
  return (row as HTMLTableRowElement).cells[1];
}

beforeEach(() => apiMock.mockReset());
afterEach(cleanup);

describe("IndividualPurchases: قاعدة عمود IMEI", () => {
  it("فاتورة بلا هواتف: بدون عمود IMEI", async () => {
    await renderAndOpen([product]);
    expect(screen.queryByRole("columnheader", { name: "IMEI" })).toBeNull();
  });

  it("هواتف فقط: العمود ظاهر ويعرض الرقم", async () => {
    await renderAndOpen([phone]);
    expect(screen.getByRole("columnheader", { name: "IMEI" })).toBeTruthy();
    expect(imeiCell(detailRows()[0]!)?.textContent).toContain(IMEI);
  });

  it("مختلطة: العمود ظاهر وشرطة لغير الهواتف", async () => {
    await renderAndOpen([product, phone]);
    expect(screen.getByRole("columnheader", { name: "IMEI" })).toBeTruthy();
    const rows = detailRows();
    expect(imeiCell(rows[0]!)?.textContent).toContain("—");
    expect(imeiCell(rows[1]!)?.textContent).toContain(IMEI);
  });

  it("هاتف بدون IMEI: العمود ظاهر وشرطة في الخلية", async () => {
    await renderAndOpen([phoneWithoutImei]);
    expect(screen.getByRole("columnheader", { name: "IMEI" })).toBeTruthy();
    expect(imeiCell(detailRows()[0]!)?.textContent).toContain("—");
  });
});
