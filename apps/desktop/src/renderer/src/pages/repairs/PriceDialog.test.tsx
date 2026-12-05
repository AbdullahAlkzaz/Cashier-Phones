// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { PriceDialog } from "./PriceDialog";
import type { Detail } from "./shared";

afterEach(cleanup);

const apiMock = vi.hoisted(() => vi.fn());

vi.mock("../../lib/api", () => ({
  api: (...args: unknown[]) => apiMock(...args),
}));

vi.mock("../../components/Toast", () => ({
  useToast: () => ({ toast: vi.fn() }),
}));

const ticket = {
  id: 1,
  number: 7,
  customer_name: "أحمد",
  customer_phone: "01012345678",
  device_model: "A15",
  fault: "شاشة مكسورة",
  status: "in_progress",
  estimated_price: null,
  final_price: 20000,
  received_at: "2026-11-28T10:00:00Z",
  deposits_paid: 15000,
  refunded: 0,
  accessories: null,
  lock_code: null,
  lock_type: "none",
  notes: null,
  ready_at: null,
  delivered_at: null,
  cancelled_at: null,
  cancel_reason: null,
  final_paid: 0,
  parts_price: 0,
  parts: [],
  payments: [],
  price_requests: [],
} as unknown as Detail;

beforeEach(() => {
  apiMock.mockReset();
  apiMock.mockResolvedValue({ ...ticket, price_requests: [{ id: 1, status: "pending" }] });
});

const saveButton = () => screen.getByRole("button", { name: /تسجيل/ });

async function fillPrice(user: ReturnType<typeof userEvent.setup>, value: string, reasonText: string) {
  const priceInput = screen.getByLabelText("السعر الجديد (ج)") as HTMLInputElement;
  await user.clear(priceInput);
  await user.type(priceInput, value);
  await user.type(screen.getByLabelText("سبب التعديل"), reasonText);
  return priceInput;
}

describe("PriceDialog: تعديل السعر", () => {
  it("يحسب الفرق تحت السعر الجديد ويعرض ملخص الحساب", () => {
    render(<PriceDialog ticket={ticket} busy={false} mayDecide={false} onClose={vi.fn()} onChanged={vi.fn()} />);
    expect(screen.getByText("السعر الحالي المتفق عليه")).toBeTruthy();
    expect(screen.getByText("العربون المحتجز")).toBeTruthy();
    expect(screen.getByText("أقل سعر مسموح")).toBeTruthy();
  });

  it("سعر أقل من العربون المحتجز يرفض محليًا وبلا طلب", async () => {
    const user = userEvent.setup();
    render(<PriceDialog ticket={ticket} busy={false} mayDecide={false} onClose={vi.fn()} onChanged={vi.fn()} />);
    const priceInput = screen.getByLabelText("السعر الجديد (ج)") as HTMLInputElement;
    await user.clear(priceInput);
    await user.type(priceInput, "100");
    await user.type(screen.getByLabelText("سبب التعديل"), "قطعة إضافية");
    await user.click(saveButton());
    expect(apiMock).not.toHaveBeenCalled();
    expect((await screen.findAllByText(/السعر أقل من العربون المحتجز/)).length).toBeGreaterThan(0);
  });

  it("يساوي السعر الحالي يعطل زر التسجيل", async () => {
    const user = userEvent.setup();
    render(<PriceDialog ticket={ticket} busy={false} mayDecide={false} onClose={vi.fn()} onChanged={vi.fn()} />);
    const priceInput = await fillPrice(user, "200", "تصحيح خطأ");
    expect((saveButton() as HTMLButtonElement).disabled).toBe(true);
    expect(priceInput).toBeTruthy();
  });

  it("مالك: «تسجيل وتطبيق السعر» ينفذ create ثم decide بالترتيب والقناة", async () => {
    const user = userEvent.setup();
    const onChanged = vi.fn();
    render(<PriceDialog ticket={ticket} busy={false} mayDecide onClose={vi.fn()} onChanged={onChanged} />);
    const priceInput = await fillPrice(user, "250", "قطعة إضافية");
    expect((priceInput as HTMLInputElement).value).toBe("250");
    await user.click(saveButton());

    await waitFor(() => expect(apiMock).toHaveBeenCalledTimes(2));
    expect(apiMock.mock.calls[0]?.[0]).toBe("/repairs/1/price-requests");
    expect(apiMock.mock.calls[0]?.[1]).toMatchObject({ method: "POST", body: { new_price: 25000, reason: "قطعة إضافية" } });
    expect(String(apiMock.mock.calls[1]?.[0])).toBe("/repairs/1/price-requests/1/decide");
    expect(apiMock.mock.calls[1]?.[1]).toMatchObject({
      method: "POST",
      body: { decision: "approve", channel: "phone" },
    });
    await waitFor(() => expect(onChanged).toHaveBeenCalled());
  });

  it("مالك: «بانتظار رد العميل» يسجّل الطلب فقط", async () => {
    const user = userEvent.setup();
    const onChanged = vi.fn();
    render(<PriceDialog ticket={ticket} busy={false} mayDecide onClose={vi.fn()} onChanged={onChanged} />);
    await fillPrice(user, "250", "قطعة إضافية");
    await user.click(screen.getByRole("button", { name: "بانتظار رد العميل" }));
    await waitFor(() => expect(apiMock).toHaveBeenCalledTimes(1));
    expect(String(apiMock.mock.calls[0]?.[0])).toBe("/repairs/1/price-requests");
    await waitFor(() => expect(onChanged).toHaveBeenCalled());
  });

  it("من بلا صلاحية الموافقة: زر واحد «تسجيل الطلب» وبلا خيار موافقة", () => {
    render(<PriceDialog ticket={ticket} busy={false} mayDecide={false} onClose={vi.fn()} onChanged={vi.fn()} />);
    expect(screen.getByRole("button", { name: "تسجيل الطلب" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "تسجيل وتطبيق السعر" })).toBeNull();
    expect(screen.getByText(/الطلب بيتسجل ويستنى رد العميل/)).toBeTruthy();
  });
});
