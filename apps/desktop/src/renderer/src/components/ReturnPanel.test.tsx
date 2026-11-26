// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { ReturnPanel } from "./ReturnPanel";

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

vi.mock("../lib/useOwner", () => ({
  useOwner: () => ({
    active: true,
    run: async <T,>(action: () => Promise<T>) => action(),
    request: async () => true,
    close: vi.fn(),
  }),
}));

vi.mock("./Toast", () => ({
  useToast: () => ({ toast: vi.fn() }),
}));

const returnable = {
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

describe("ReturnPanel", () => {
  beforeEach(() => {
    apiMock.mockReset();
  });

  it("مع بيانات ناقصة: لا يرسل طلبًا، ويظهر ملخص الأخطاء، والزر غير معطّل", async () => {
    apiMock.mockResolvedValueOnce(returnable);
    const onDone = vi.fn();
    const user = userEvent.setup();
    render(
      <ReturnPanel
        kind="sale"
        invoiceId={10}
        invoiceNumber={42}
        onClose={vi.fn()}
        onDone={onDone}
      />,
    );
    const confirm = await screen.findByRole("button", { name: "اعتماد المرتجع" });
    await waitFor(() => expect(apiMock).toHaveBeenCalledTimes(1));
    await user.click(confirm);
    await screen.findByText(/مشكلة لازم تتصلح/);
    await screen.findByText(/اختر صنفاً/);
    expect(apiMock).toHaveBeenCalledTimes(1);
    expect(onDone).not.toHaveBeenCalled();
    expect((confirm as HTMLButtonElement).disabled).toBe(false);
  });
});
