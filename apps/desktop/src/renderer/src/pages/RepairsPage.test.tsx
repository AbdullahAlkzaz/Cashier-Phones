// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import {
  AddPart,
  DepositForm,
  DeliverForm,
  PriceRequestForm,
  TicketForm,
  priceRequestDecisionPath,
} from "./RepairsPage";

afterEach(cleanup);

it("يستخدم مسار اعتماد طلب السعر المسجّل في السيرفر", () => {
  expect(priceRequestDecisionPath(5, 7)).toBe(
    "/repairs/5/price-requests/7/decide",
  );
});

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

vi.mock("../components/Toast", () => ({
  useToast: () => ({ toast: vi.fn() }),
}));

/** Only the calls for one form's endpoint — the request itself, not all calls. */
const callsFor = (path: string) => apiMock.mock.calls.filter(([p]) => String(p).includes(path));
const assertDisabled = (el: HTMLElement, want: boolean) => {
  expect((el as HTMLButtonElement).disabled).toBe(want);
};

describe("فورم الصيانة على نظام forms", () => {
  beforeEach(() => {
    apiMock.mockReset();
    apiMock.mockResolvedValue([]);
  });

  it("استلام جهاز: بيانات ناقصة → لا طلب لـ /repairs، يظهر ملخص الأخطاء، الزر غير معطّل، والضغط على الملخص يركز على الحقل", async () => {
    const user = userEvent.setup();
    render(<TicketForm busy={false} submitLabel="حفظ التذكرة" onCancel={vi.fn()} onCreated={vi.fn()} />);
    const confirm = screen.getByRole("button", { name: "حفظ التذكرة" });
    assertDisabled(confirm, false);
    await user.click(confirm);
    expect(callsFor("/repairs")).toHaveLength(0);
    await screen.findByText(/مشكلة/);
    assertDisabled(confirm, false);
    const summaryLine = screen.getAllByRole("button", { name: /اسم العميل|مطلوب/ })[0]!;
    await user.click(summaryLine);
    expect(document.activeElement).toBe(document.getElementById("customer_name"));
  });

  it("إضافة قطعة: بدون اختيار قطعة → لا طلب لـ /repairs/5/parts، يظهر ملخص الأخطاء، الزر غير معطّل", async () => {
    const user = userEvent.setup();
    render(<AddPart ticketId={5} fullView={false} onAdded={vi.fn()} />);
    const confirm = screen.getByRole("button", { name: "إضافة القطعة" });
    assertDisabled(confirm, false);
    await user.click(confirm);
    expect(callsFor("/repairs/5/parts")).toHaveLength(0);
    await screen.findByText(/مشكلة/);
    assertDisabled(confirm, false);
  });

  it("دفعة: مبلغ مفقود → لا طلب لـ /repairs/5/deposit، يظهر ملخص الأخطاء، الزر غير معطّل", async () => {
    const user = userEvent.setup();
    render(<DepositForm ticketId={5} busy={false} onDone={vi.fn()} />);
    const confirm = screen.getByRole("button", { name: "تسجيل العربون" });
    assertDisabled(confirm, false);
    await user.click(confirm);
    expect(callsFor("/repairs/5/deposit")).toHaveLength(0);
    await screen.findByText(/مشكلة/);
    assertDisabled(confirm, false);
  });

  it("تسليم: سعر النهائي مفقود → لا طلب لـ /repairs/5/deliver، يظهر ملخص الأخطاء، الزر غير معطّل", async () => {
    const user = userEvent.setup();
    render(<DeliverForm ticketId={5} held={0} busy={false} onDone={vi.fn()} />);
    const confirm = screen.getByRole("button", { name: "تأكيد التسليم وقبض المتبقي" });
    assertDisabled(confirm, false);
    await user.click(confirm);
    expect(callsFor("/repairs/5/deliver")).toHaveLength(0);
    await screen.findByText(/مشكلة/);
    assertDisabled(confirm, false);
  });

  it("طلب تعديل سعر: سعر + سبب مفقودان → لا طلب لـ /repairs/5/price-requests، يظهر ملخص الأخطاء، الزر غير معطّل", async () => {
    const user = userEvent.setup();
    render(<PriceRequestForm ticketId={5} busy={false} onDone={vi.fn()} />);
    const confirm = screen.getByRole("button", { name: "تسجيل الطلب" });
    assertDisabled(confirm, false);
    await user.click(confirm);
    expect(callsFor("/repairs/5/price-requests")).toHaveLength(0);
    await screen.findByText(/مشكلة/);
    assertDisabled(confirm, false);
  });
});
