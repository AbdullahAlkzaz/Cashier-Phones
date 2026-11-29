// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { PermissionsProvider } from "../lib/usePermissions";
import { SuppliersPage } from "./SuppliersPage";

const apiMock = vi.hoisted(() => vi.fn());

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
    phone: null,
    address: null,
    business: null,
    notes: null,
    categories: "phones,accessories",
    is_active: 1,
    updated_at: null,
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
      if (path.startsWith("/suppliers?")) return suppliers;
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
    expect(screen.queryByText("مورد الهواتف")).toBeNull();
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

  it("hides category management from a reader without supplier manage", async () => {
    renderPage(["page.suppliers"]);
    expect(await screen.findByText("مورد الهواتف")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "إضافة مورد" })).toBeNull();
  });
});
