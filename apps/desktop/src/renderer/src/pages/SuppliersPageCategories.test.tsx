// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { PermissionsProvider } from "../lib/usePermissions";
import { SuppliersPage } from "./SuppliersPage";

const apiMock = vi.hoisted(() => vi.fn());
const toastMock = vi.hoisted(() => vi.fn());

vi.mock("../components/Toast", () => ({ useToast: () => ({ toast: toastMock }) }));

vi.mock("../lib/api", () => ({
  api: (...args: unknown[]) => apiMock(...args),
  ApiRequestError: class ApiRequestError extends Error {
    status: number;
    code: string;
    messageAr: string;
    fields?: Array<{ path: string; message_ar: string }>;
    constructor(status: number, code: string, messageAr: string) {
      super(code);
      this.status = status;
      this.code = code;
      this.messageAr = messageAr;
    }
  },
}));

const suppliers = [
  {
    id: 1,
    name: "مورد الهواتف",
    phone: "٠١٠١٢٣٤٥٦٧٨",
    address: null,
    business: null,
    notes: null,
    categories: "phones,accessories",
    is_active: 1,
    updated_at: null,
    balance: 12345,
    next_due_date: "2026-11-20",
    is_overdue: 1,
    last_purchase_at: "2026-11-02",
    unpaid_invoices_count: 3,
  },
  {
    id: 2,
    name: "مورد القطع",
    phone: null,
    address: null,
    business: null,
    notes: null,
    categories: "parts",
    is_active: 1,
    updated_at: null,
    balance: 0,
    next_due_date: null,
    is_overdue: 0,
    last_purchase_at: "2026-10-30",
    unpaid_invoices_count: 0,
  },
];

function renderPage(permissions: string[]) {
  return render(
    <PermissionsProvider permissions={permissions} isOwner={false}>
      <SuppliersPage />
    </PermissionsProvider>,
  );
}

describe("supplier categories", () => {
  beforeEach(() => {
    apiMock.mockReset();
    apiMock.mockImplementation(async (url: string, options?: { method?: string; body?: Record<string, unknown> }) => {
      const path = String(url);
      if (path.startsWith("/suppliers?")) {
        const category = new URLSearchParams(path.split("?")[1] ?? "").get("category");
        return category
          ? suppliers.filter((supplier) => supplier.categories?.includes(category))
          : suppliers;
      }
      if (options?.method === "POST") return { ...suppliers[0], ...options.body };
      if (options?.method === "PATCH") return suppliers[0];
      return suppliers;
    });
  });
  afterEach(cleanup);

  it("shows category badges and filters the table", async () => {
    renderPage(["page.suppliers", "action.supplier.manage", "action.supplier.pay"]);
    expect(await screen.findByText("مورد الهواتف")).toBeTruthy();
    expect(screen.getByText("مورد القطع")).toBeTruthy();
    expect(screen.getAllByText("هواتف").length).toBeGreaterThan(0);
    expect(screen.getAllByText("إكسسوارات").length).toBeGreaterThan(0);
    expect(screen.getAllByText("قطع غيار").length).toBeGreaterThan(0);

    fireEvent.change(screen.getByLabelText("التصنيف"), {
      target: { value: "parts" },
    });
    await waitFor(() => expect(screen.queryByText("مورد الهواتف")).toBeNull());
    expect(screen.getByText("مورد القطع")).toBeTruthy();
  });

  it("saves chosen categories from the add form", async () => {
    renderPage(["page.suppliers", "action.supplier.manage"]);
    expect(await screen.findByText("مورد الهواتف")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "إضافة مورد" }));
    fireEvent.change(screen.getByLabelText(/اسم المورد/), {
      target: { value: "مورد جديد" },
    });
    fireEvent.click(screen.getByRole("checkbox", { name: "هواتف" }));
    fireEvent.click(screen.getByRole("checkbox", { name: "قطع غيار" }));
    fireEvent.click(screen.getByRole("button", { name: "حفظ" }));
    await waitFor(() =>
      expect(
        apiMock.mock.calls.some(
          ([url, options]) =>
            String(url) === "/suppliers" &&
            options?.method === "POST" &&
            JSON.stringify(options.body?.categories) === JSON.stringify(["phones", "parts"]),
        ),
      ).toBe(true),
    );
  });

  it("shows payable, next due and unpaid-count columns with Western dates and numbers", async () => {
    const nowSpy = vi
      .spyOn(Date, "now")
      .mockReturnValue(Date.parse("2026-11-29T12:00:00Z"));
    try {
    renderPage(["page.suppliers", "action.supplier.manage", "action.supplier.pay"]);
    expect(await screen.findByText("مورد الهواتف")).toBeTruthy();
    expect(screen.getByText("باقي له")).toBeTruthy();
    const headers = screen.getAllByRole("columnheader").map((node) => node.textContent);
    expect(headers).toEqual(
      expect.arrayContaining([
        "المورد",
        "باقي له",
        "الموعد القادم",
        "آخر شراء",
        "فواتير غير مسددة",
      ]),
    );
    const row = screen.getByText("مورد الهواتف").closest("tr")!;
    expect(headers).not.toContain("الهاتف");
    const nameCell = screen.getByText("مورد الهواتف").parentElement!;
    expect(nameCell.children[0]?.textContent).toBe("مورد الهواتف");
    expect(nameCell.children[1]?.className).toContain("text-xs");
    expect(nameCell.children[1]?.textContent).toContain("الهاتف:");
    expect(within(row).getByRole("link", { name: "فتح واتساب للرقم 01012345678" })).toBeTruthy();
    expect(within(row).getByRole("link", { name: "فتح واتساب للرقم 01012345678" }).getAttribute("href")).toBe("https://wa.me/201012345678");
    expect(within(row).getByText("123.45")).toBeTruthy();
    expect(within(row).getByText("20 نوفمبر 2026")).toBeTruthy();
    expect(within(row).getByText("متأخر 9 أيام")).toBeTruthy();
    expect(within(row).getByText("2026-11-02")).toBeTruthy();
    expect(within(row).getByText("3")).toBeTruthy();
    const card = screen.getByText("إجمالي باقي له").parentElement!.parentElement!;
    expect(card.className).toContain("bg-red-600");
    } finally {
      nowSpy.mockRestore();
    }
  });

  it("opens details from a row click", async () => {
    renderPage(["page.suppliers", "action.supplier.manage", "action.supplier.pay"]);
    const row = await screen.findByText("مورد الهواتف");
    fireEvent.click(row.closest("tr")!);
    expect(await screen.findByRole("button", { name: "رجوع للموردين" })).toBeTruthy();
    expect(screen.getByRole("heading", { name: "مورد الهواتف" })).toBeTruthy();
  });

  it("keeps edit and disable in the ⋯ menu and asks for confirmation before disabling", async () => {
    renderPage(["page.suppliers", "action.supplier.manage"]);
    const menu = await screen.findByRole("button", { name: "خيارات مورد الهواتف" });
    expect(screen.queryByRole("button", { name: "تعطيل" })).toBeNull();
    fireEvent.click(menu);
    expect(screen.getByRole("menu")).toBeTruthy();
    expect(screen.getByRole("menuitem", { name: "تعديل" })).toBeTruthy();
    fireEvent.click(screen.getByRole("menuitem", { name: "تعطيل" }));
    expect(screen.getByText("تعطيل المورد: مورد الهواتف")).toBeTruthy();
    expect(screen.getByRole("button", { name: "تأكيد التعطيل" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "تأكيد التعطيل" }));
    await waitFor(() =>
      expect(
        apiMock.mock.calls.some(
          ([url, options]) =>
            String(url) === "/suppliers/1/status" &&
            options?.method === "PATCH" &&
            options?.body?.is_active === false,
        ),
      ).toBe(true),
    );
  });

  it("hides category management from a reader without supplier manage", async () => {
    renderPage(["page.suppliers"]);
    expect(await screen.findByText("مورد الهواتف")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "إضافة مورد" })).toBeNull();
  });
});
