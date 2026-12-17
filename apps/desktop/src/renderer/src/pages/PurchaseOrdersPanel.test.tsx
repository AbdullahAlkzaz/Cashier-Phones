// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { ToastProvider } from "../components/Toast";
import { PermissionsProvider } from "../lib/usePermissions";
import { PurchaseOrdersPanel } from "./PurchaseOrdersPanel";

const apiMock = vi.fn();
const apiBlobPostMock = vi.fn();

vi.mock("../lib/api", () => ({
  api: (...args: unknown[]) => apiMock(...args),
  apiBlobPost: (...args: unknown[]) => apiBlobPostMock(...args),
  ApiRequestError: class ApiRequestError extends Error {
    status: number;
    code: string;
    messageAr: string;
    details?: unknown;
    constructor(status: number, code: string, messageAr: string, details?: unknown) {
      super(messageAr);
      this.status = status;
      this.code = code;
      this.messageAr = messageAr;
      this.details = details;
    }
  },
}));

vi.mock("../components/DeviceModelPicker", () => ({
  DeviceModelPicker: (props: any) => (
    <div>
      <span>{props.label}</span>
      <input
        aria-label={props.label}
        value={props.value}
        onChange={(e) => {
          props.onChangeText(e.target.value);
          props.onPick({ model_id: 77, brand: "Apple", model: "iPhone 15", device_type: "phone", release_year: 2023, label: "Apple iPhone 15" });
        }}
      />
      <button type="button" onClick={() => props.onPick({ model_id: 77, brand: "Apple", model: "iPhone 15", device_type: "phone", release_year: 2023, label: "Apple iPhone 15" })}>اختر موديل تجريبي</button>
    </div>
  ),
}));

function renderPanel(perms: string[]) {
  return render(
    <ToastProvider>
      <PermissionsProvider permissions={perms} isOwner={false}>
        <PurchaseOrdersPanel />
      </PermissionsProvider>
    </ToastProvider>,
  );
}

const baseOrder = {
  id: 11,
  number: 7,
  supplier_id: 5,
  supplier_name: "مورد قطع",
  kind: "products",
  status: "open",
  note: null,
  created_at: "2026-12-17T10:00:00Z",
  updated_at: "2026-12-17T10:00:00Z",
  item_count: 1,
  total_ordered: 5,
  total_received: 0,
  total_remaining: 5,
};

const baseDetail = {
  ...baseOrder,
  items: [
    {
      id: 101,
      product_id: 55,
      product_name: "جراب آيفون",
      product_sku: null,
      device_model_id: null,
      device_model_name: null,
      device_brand_name: null,
      description: null,
      qty_ordered: 5,
      qty_received: 0,
      qty_remaining: 5,
      note: null,
    },
  ],
};

describe("PurchaseOrdersPanel", () => {
  beforeEach(() => {
    apiMock.mockReset();
    apiBlobPostMock.mockReset();
  });
  afterEach(cleanup);

  it("lists/filters, expands, edits qty, deletes item, cancels only after confirm", async () => {
    const user = userEvent.setup();
    const calls: Array<{ path: string; options?: any }> = [];
    let detail = JSON.parse(JSON.stringify(baseDetail));
    let listItems = [JSON.parse(JSON.stringify(baseOrder))];

    apiMock.mockImplementation((path: string, options?: any) => {
      calls.push({ path, options });
      if (path.startsWith("/purchase-orders?")) return Promise.resolve({ items: listItems, page: 1, page_size: 20, total: listItems.length });
      if (path === "/purchase-orders/11" && !options?.method) return Promise.resolve(detail);
      if (path === "/purchase-orders/11/items/101" && options?.method === "PATCH") {
        detail = { ...detail, items: [{ ...detail.items[0], qty_ordered: options.body.qty_ordered, qty_remaining: options.body.qty_ordered }] };
        listItems = [{ ...listItems[0], total_ordered: options.body.qty_ordered, total_remaining: options.body.qty_ordered }];
        return Promise.resolve(detail);
      }
      if (path === "/purchase-orders/11/items/101" && options?.method === "DELETE") {
        detail = { ...detail, items: [] };
        return Promise.resolve(detail);
      }
      if (path === "/purchase-orders/11/cancel" && options?.method === "POST") {
        detail = { ...detail, status: "cancelled" };
        listItems = [{ ...listItems[0], status: "cancelled" }];
        return Promise.resolve(detail);
      }
      if (path.startsWith("/suppliers")) return Promise.resolve({ items: [] });
      return Promise.resolve({});
    });

    renderPanel(["view.purchase_orders", "action.purchase_order.manage"]);

    expect(await screen.findByText("مورد قطع")).toBeTruthy();
    // filter
    await user.selectOptions(screen.getByLabelText("الحالة"), "open");
    await waitFor(() => {
      expect(calls.some((c) => c.path.includes("/purchase-orders?") && c.path.includes("status=open"))).toBe(true);
    });

    // expand
    await user.click(screen.getByText("مورد قطع"));
    expect(await screen.findByText("جراب آيفون")).toBeTruthy();

    // edit qty
    const qtyInput = screen.getByDisplayValue("5");
    await user.clear(qtyInput);
    await user.type(qtyInput, "8");
    const row = screen.getByText("جراب آيفون").closest("tr") as HTMLElement;
    await user.click(within(row).getByRole("button", { name: "حفظ" }));
    await waitFor(() => {
      expect(apiMock).toHaveBeenCalledWith(
        "/purchase-orders/11/items/101",
        expect.objectContaining({ method: "PATCH", body: { qty_ordered: 8 } }),
      );
    });

    // delete item
    const rowAfter = screen.getByText("جراب آيفون").closest("tr") as HTMLElement;
    await user.click(within(rowAfter).getByRole("button", { name: "حذف" }));
    await waitFor(() => {
      expect(apiMock).toHaveBeenCalledWith("/purchase-orders/11/items/101", expect.objectContaining({ method: "DELETE" }));
    });

    // cancel: confirm dialog only then request
    const cancelCallsBefore = calls.filter((c) => c.path === "/purchase-orders/11/cancel").length;
    await user.click(screen.getByRole("button", { name: "إلغاء الأمر" }));
    expect(await screen.findByText("إلغاء أمر الشراء؟")).toBeTruthy();
    expect(calls.filter((c) => c.path === "/purchase-orders/11/cancel").length).toBe(cancelCallsBefore);
    await user.click(screen.getByRole("button", { name: "تأكيد الإلغاء" }));
    await waitFor(() => {
      expect(apiMock).toHaveBeenCalledWith("/purchase-orders/11/cancel", expect.objectContaining({ method: "POST" }));
    });
  });

  it("hides manage actions when user lacks action.purchase_order.manage", async () => {
    const user = userEvent.setup();
    apiMock.mockImplementation((path: string) => {
      if (path.startsWith("/purchase-orders?")) return Promise.resolve({ items: [baseOrder], page: 1, page_size: 20, total: 1 });
      if (path === "/purchase-orders/11") return Promise.resolve(baseDetail);
      if (path.startsWith("/suppliers")) return Promise.resolve({ items: [] });
      return Promise.resolve({});
    });

    renderPanel(["view.purchase_orders"]);
    expect(await screen.findByText("مورد قطع")).toBeTruthy();
    await user.click(screen.getByText("مورد قطع"));
    expect(await screen.findByText("جراب آيفون")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "حفظ" })).toBeNull();
    expect(screen.queryByRole("button", { name: "حذف" })).toBeNull();
    expect(screen.queryByRole("button", { name: "إلغاء الأمر" })).toBeNull();
    expect(screen.queryByRole("button", { name: "طلب هواتف جديد" })).toBeNull();
  });

  it("new phone order shows only phone suppliers and sends correct body", async () => {
    const user = userEvent.setup();
    apiMock.mockImplementation((path: string, options?: any) => {
      if (path.startsWith("/purchase-orders?")) return Promise.resolve({ items: [], page: 1, page_size: 20, total: 0 });
      if (path.startsWith("/suppliers")) return Promise.resolve({ items: [
        { id: 1, name: "مورد عادي", categories: "accessories" },
        { id: 2, name: "مورد هواتف", categories: "phones,accessories" },
      ] });
      if (path === "/purchase-orders" && options?.method === "POST") return Promise.resolve({ id: 99, number: 1, status: "open" });
      return Promise.resolve({});
    });

    renderPanel(["view.purchase_orders", "action.purchase_order.manage"]);
    await screen.findByText("لا توجد أوامر شراء");
    await user.click(screen.getByRole("button", { name: "طلب هواتف جديد" }));
    expect(await screen.findByRole("heading", { name: "طلب هواتف جديد" })).toBeTruthy();

    const supplierSelect = screen.getByLabelText("المورد (هواتف)") as HTMLSelectElement;
    const options = Array.from(supplierSelect.options).map((o) => o.textContent);
    expect(options).toContain("مورد هواتف");
    expect(options).not.toContain("مورد عادي");

    await user.selectOptions(supplierSelect, "2");
    fireEvent.click(screen.getAllByRole("button", { name: "اختر موديل تجريبي" })[0]!);
    const qty = screen.getByLabelText("الكمية") as HTMLInputElement;
    fireEvent.change(qty, { target: { value: "3" } });
    fireEvent.click(screen.getByRole("button", { name: "حفظ أمر الشراء" }));

    await waitFor(() => {
      expect(apiMock).toHaveBeenCalledWith(
        "/purchase-orders",
        expect.objectContaining({
          method: "POST",
          body: {
            supplier_id: 2,
            kind: "phones",
            items: [{ device_model_id: 77, description: "Apple iPhone 15", qty_ordered: 3 }],
          },
        }),
      );
    });
  });

  it("adds model to an open phone order and sends correct body", async () => {
    const user = userEvent.setup();
    const phoneOrder = { ...baseOrder, id: 22, number: 8, kind: "phones", supplier_name: "مورد هواتف" };
    const phoneDetail = { ...phoneOrder, items: [{ id: 201, product_id: null, product_name: null, product_sku: null, device_model_id: 77, device_model_name: "iPhone 15", device_brand_name: "Apple", description: "Apple iPhone 15", qty_ordered: 2, qty_received: 0, qty_remaining: 2, note: null }] };
    apiMock.mockImplementation((path: string, options?: any) => {
      if (path.startsWith("/purchase-orders?")) return Promise.resolve({ items: [phoneOrder], page: 1, page_size: 20, total: 1 });
      if (path === "/purchase-orders/22" && !options?.method) return Promise.resolve(phoneDetail);
      if (path.startsWith("/suppliers")) return Promise.resolve({ items: [] });
      if (path === "/purchase-orders/22/items" && options?.method === "POST") return Promise.resolve({ ...phoneDetail, items: [...phoneDetail.items, { id: 202, device_model_id: 77, description: "Apple iPhone 15", qty_ordered: 1, qty_received: 0, qty_remaining: 1 }] });
      return Promise.resolve({});
    });

    renderPanel(["view.purchase_orders", "action.purchase_order.manage"]);
    expect(await screen.findByText("مورد هواتف")).toBeTruthy();
    await user.click(screen.getByText("مورد هواتف"));
    expect(await screen.findByText("Apple iPhone 15")).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "إضافة موديل" }));
    expect(await screen.findByText("إضافة موديل لأمر الشراء")).toBeTruthy();
    const dialog = screen.getByRole("dialog");
    fireEvent.click(within(dialog).getByRole("button", { name: "اختر موديل تجريبي" }));
    const qtyInputs = within(dialog).getAllByLabelText("الكمية") as HTMLInputElement[];
    const modalQty = qtyInputs[qtyInputs.length - 1]!;
    fireEvent.change(modalQty, { target: { value: "4" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "إضافة" }));

    await waitFor(() => {
      expect(apiMock).toHaveBeenCalledWith(
        "/purchase-orders/22/items",
        expect.objectContaining({
          method: "POST",
          body: { items: [{ device_model_id: 77, description: "Apple iPhone 15", qty_ordered: 4 }] },
        }),
      );
    });
  });
});
