// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { PermissionsProvider } from "../lib/usePermissions";
import { ReturnPanel, defaultReturnDate } from "./ReturnPanel";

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

vi.mock("./Toast", () => ({
  useToast: () => ({ toast: vi.fn() }),
}));

const saleReturnable = {
  invoice: { id: 10, number: 42 },
  items: [
    {
      id: 1,
      phone_id: null,
      qty: 2,
      returned_qty: 0,
      returnable_qty: 2,
      unit_price: 5000,
      product_name: "جوال",
      phone_brand: null,
      phone_model: null,
      imei: null,
    },
  ],
};
const purchaseReturnable = {
  invoice: { id: 11, number: 43 },
  items: [
    {
      id: 2,
      phone_id: null,
      qty: 2,
      returned_qty: 0,
      returnable_qty: 2,
      unit_cost: 3000,
      product_name: "شاحن",
      phone_brand: null,
      phone_model: null,
      imei: null,
    },
  ],
};

function renderPanel(
  kind: "sale" | "purchase",
  permissions: string[],
  onDone = vi.fn(),
) {
  render(
    <PermissionsProvider permissions={permissions} isOwner={false}>
      <ReturnPanel
        kind={kind}
        invoiceId={kind === "sale" ? 10 : 11}
        invoiceNumber={kind === "sale" ? 42 : 43}
        onClose={vi.fn()}
        onDone={onDone}
      />
    </PermissionsProvider>,
  );
  return { onDone };
}

describe("ReturnPanel permissions", () => {
  beforeEach(() => {
    apiMock.mockReset();
  });

  afterEach(cleanup);

  it("مع بيانات ناقصة: لا يرسل طلبًا، ويظهر ملخص الأخطاء، والزر غير معطّل", async () => {
    apiMock.mockResolvedValueOnce(saleReturnable);
    const { onDone } = renderPanel("sale", ["page.sales", "action.sale.return"]);
    const user = userEvent.setup();
    const confirm = await screen.findByRole("button", { name: "اعتماد المرتجع" });
    await waitFor(() => expect(apiMock).toHaveBeenCalledTimes(1));
    await user.click(confirm);
    await screen.findByText(/مشكلة لازم تتصلح/);
    await screen.findByText(/اختر صنفاً/);
    expect(apiMock).toHaveBeenCalledTimes(1);
    expect(onDone).not.toHaveBeenCalled();
    expect((confirm as HTMLButtonElement).disabled).toBe(false);
  });

  it("الكاشير بصلاحية مرتجع البيع يرى زر الاعتماد بلا نافذة كلمة سر", async () => {
    apiMock.mockResolvedValueOnce(saleReturnable);
    renderPanel("sale", ["page.sales", "action.sale.return"]);
    expect(await screen.findByRole("button", { name: "اعتماد المرتجع" })).toBeTruthy();
    expect(screen.queryByText("كلمة سر المالك")).toBeNull();
    expect(screen.queryByText("تحقق من صلاحية المالك")).toBeNull();
  });

  it("بدون صلاحية مرتجع الشراء لا يظهر زر الاعتماد", async () => {
    apiMock.mockResolvedValueOnce(purchaseReturnable);
    renderPanel("purchase", ["page.purchases"]);
    expect(await screen.findByText("شاحن")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "اعتماد المرتجع" })).toBeNull();
    expect(screen.getByText("لا تملك صلاحية تسجيل المرتجع")).toBeTruthy();
    expect(screen.queryByText("كلمة سر المالك")).toBeNull();
  });

  it("بصلاحية مرتجع الشراء يرسل الطلب مباشرة", async () => {
    apiMock
      .mockResolvedValueOnce(purchaseReturnable)
      .mockResolvedValueOnce({ number: 5, total_refund: 3000 });
    const { onDone } = renderPanel("purchase", [
      "page.purchases",
      "action.purchase.return",
    ]);
    const user = userEvent.setup();
    await user.type(await screen.findByRole("spinbutton"), "1");
    await user.click(screen.getByRole("button", { name: "اعتماد المرتجع" }));
    await waitFor(() =>
      expect(apiMock).toHaveBeenCalledWith(
        "/purchase-returns",
        expect.objectContaining({ method: "POST" }),
      ),
    );
    expect(onDone).toHaveBeenCalled();
    expect(screen.queryByText("كلمة سر المالك")).toBeNull();
  });
});

describe("defaultReturnDate (Cairo)", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it("uses the Cairo winter date when UTC is still on the previous day", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-04T23:30:00Z"));
    expect(defaultReturnDate()).toBe("2026-12-05");
  });

  it("uses the Cairo summer date when UTC is still on the previous day", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-07-14T21:30:00Z"));
    expect(defaultReturnDate()).toBe("2026-07-15");
  });
});
