// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { PermissionsProvider } from "../lib/usePermissions";
import { SaleCreatePage } from "./SaleCreatePage";

const apiMock = vi.hoisted(() => vi.fn());
vi.mock("../lib/api", () => ({
  api: (...args: unknown[]) => apiMock(...args),
  ApiRequestError: class ApiRequestError extends Error {
    messageAr: string;
    constructor(_s: number, _c: string, messageAr: string) { super(messageAr); this.messageAr = messageAr; }
  },
}));
vi.mock("../components/Toast", () => ({ useToast: () => ({ toast: vi.fn() }) }));

const permissions = ["page.inventory", "action.sale.create", "page.sales", "tab.sales.new"];

beforeEach(() => {
  apiMock.mockReset();
  apiMock.mockImplementation(async (url: string) => {
    const u = String(url);
    if (u.startsWith("/search")) {
      const query = new URL(u, "http://local");
      const types = query.searchParams.get("types") || "";
      const sellable = query.searchParams.get("sellable") === "1";
      if (types.includes("phone")) {
        const all = [
          { type: "phone", id: 1, title: "شاحن", route: "inventory", data: { id: 1, brand: "شاحن", model: "", sale_price: 1000, status: "in_stock" } },
          { type: "phone", id: 2, title: "شاحن مباع", route: "inventory", data: { id: 2, brand: "شاحن مباع", model: "", sale_price: 1000, status: "sold" } },
          { type: "phone", id: 3, title: "شاحن تالف", route: "inventory", data: { id: 3, brand: "شاحن تالف", model: "", sale_price: 1000, status: "damaged" } },
        ];
        const items = sellable ? all.filter((x) => (x.data as { status: string }).status === "in_stock") : all;
        return { query: "شاحن", normalized: "شاحن", groups: { phone: items }, items, total: items.length };
      }
      const all = [
        { type: "product", id: 1, title: "شاحن", route: "inventory", data: { id: 1, name: "شاحن", current_qty: 5, sale_price: 1000, is_active: 1 } },
        { type: "product", id: 2, title: "شاحن موقوف", route: "inventory", data: { id: 2, name: "شاحن موقوف", current_qty: 5, sale_price: 1000, is_active: 0 } },
      ];
      const items = sellable ? all.filter((x) => (x.data as { is_active: number }).is_active !== 0) : all;
      return { query: "شاحن", normalized: "شاحن", groups: { product: items }, items, total: items.length };
    }
    if (u.startsWith("/products")) return { items: [], page: 1, page_size: 20, total: 0 };
    if (u.startsWith("/phones")) return { items: [], page: 1, page_size: 20, total: 0 };
    if (u.startsWith("/customers")) return { items: [], page: 1, page_size: 20, total: 0 };
    if (u === "/settings") return {};
    return {};
  });
});

afterEach(cleanup);

describe("SaleCreatePage search filtering", () => {
  it("excludes inactive products", async () => {
    render(<PermissionsProvider permissions={permissions} isOwner={false}><SaleCreatePage /></PermissionsProvider>);
    const search = screen.getByPlaceholderText("اسم المنتج أو الكود");
    fireEvent.change(search, { target: { value: "شاحن" } });
    await waitFor(() => expect(screen.getByRole("button", { name: /شاحن/ })).toBeTruthy());
    expect(screen.queryByRole("button", { name: /شاحن موقوف/ })).toBeNull();
  });

  it("excludes sold and damaged phones", async () => {
    render(<PermissionsProvider permissions={permissions} isOwner={false}><SaleCreatePage /></PermissionsProvider>);
    const kindSelect = screen.getByLabelText("نوع البيع");
    fireEvent.change(kindSelect, { target: { value: "phones" } });
    const search = screen.getByPlaceholderText("IMEI أو اسم الهاتف");
    fireEvent.change(search, { target: { value: "شاحن" } });
    await waitFor(() => expect(screen.getByRole("button", { name: /شاحن/ })).toBeTruthy());
    expect(screen.queryByRole("button", { name: /شاحن مباع/ })).toBeNull();
    expect(screen.queryByRole("button", { name: /شاحن تالف/ })).toBeNull();
  });
});

describe("SaleCreatePage invoice date defaults to Cairo", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it("uses the Cairo winter date when UTC is still on the previous day", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-04T23:30:00Z"));
    render(<PermissionsProvider permissions={permissions} isOwner={false}><SaleCreatePage /></PermissionsProvider>);
    expect((screen.getByLabelText("تاريخ الفاتورة") as HTMLInputElement).value).toBe("2026-12-05");
  });

  it("uses the Cairo summer date when UTC is still on the previous day", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-07-14T21:30:00Z"));
    render(<PermissionsProvider permissions={permissions} isOwner={false}><SaleCreatePage /></PermissionsProvider>);
    expect((screen.getByLabelText("تاريخ الفاتورة") as HTMLInputElement).value).toBe("2026-07-15");
  });
});

describe("SaleCreatePage invoice date source", () => {
  it("uses the shared cairoDate helper instead of UTC toISOString", async () => {
    const { readFileSync } = await import("node:fs");
    const { dirname, join } = await import("node:path");
    const { fileURLToPath } = await import("node:url");
    const here = dirname(fileURLToPath(import.meta.url));
    const source = readFileSync(join(here, "SaleCreatePage.tsx"), "utf8");
    expect(source.includes('from "../lib/cairoDate"')).toBe(true);
    expect(source.includes("new Date().toISOString().slice(0, 10)")).toBe(false);
  });
});
