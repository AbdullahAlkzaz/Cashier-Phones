// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import {
  AddPart,
  DepositForm,
  DeliverForm,
  PriceRequestForm,
  TicketForm,
  priceRequestDecisionPath,
} from "./RepairsPage";
import { ApiRequestError } from "../lib/api";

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
const callsFor = (path: string) => apiMock.mock.calls.filter(([p]) => String(p) === path);
const assertDisabled = (el: HTMLElement, want: boolean) => {
  expect((el as HTMLButtonElement).disabled).toBe(want);
};

describe("فورم الصيانة على نظام forms", () => {
  beforeEach(() => {
    apiMock.mockReset();
    apiMock.mockResolvedValue([]);
  });

  it("استلام جهاز: بيانات ناقصة → لا طلب لـ /repairs ويظهر ملخص الأخطاء، الزر غير معطّل، والضغط على الملخص يركز على الحقل", async () => {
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

  it("استلام بنقش: يرسل lock_type=pattern مع الأرقام 1-5-9-8", async () => {
    const user = userEvent.setup();
    const onCreated = vi.fn();
    render(
      <TicketForm busy={false} submitLabel="حفظ التذكرة" onCancel={vi.fn()} onCreated={onCreated} />,
    );
    await user.type(screen.getByLabelText("اسم العميل"), "أحمد");
    await user.type(screen.getByLabelText("رقم التليفون"), "01012345678");
    await user.type(screen.getByLabelText("موديل الجهاز"), "A15");
    await user.type(screen.getByLabelText("العطل"), "شاشة مكسورة");
    await user.click(screen.getByRole("button", { name: "نقش" }));
    await user.type(screen.getByLabelText("أرقام النقش"), "1598");
    await user.click(screen.getByRole("button", { name: "حفظ التذكرة" }));
    await waitFor(() => {
      expect(callsFor("/repairs")).toHaveLength(1);
    });

    const call = callsFor("/repairs")[0];
    expect(call?.[1]).toMatchObject({
      method: "POST",
      body: { lock_type: "pattern", lock_code: "1-5-9-8" },
    });
    expect(onCreated).toHaveBeenCalled();
  });

  it("إضافة قطعة: بدون اختيار قطعة → لا طلب لـ /repairs/5/parts ويظهر ملخص الأخطاء، الزر غير معطّل", async () => {
    const user = userEvent.setup();
    render(<AddPart ticketId={5} fullView={false} onAdded={vi.fn()} />);
    const confirm = screen.getByRole("button", { name: "إضافة القطعة" });
    assertDisabled(confirm, false);
    await user.click(confirm);
    expect(callsFor("/repairs/5/parts")).toHaveLength(0);
    await screen.findByText(/مشكلة/);
    assertDisabled(confirm, false);
  });

  it("دفعة: مبلغ مفقود → لا طلب لـ /repairs/5/deposit ويظهر ملخص الأخطاء، الزر غير معطّل", async () => {
    const user = userEvent.setup();
    render(<DepositForm ticketId={5} busy={false} onDone={vi.fn()} />);
    const confirm = screen.getByRole("button", { name: "تسجيل العربون" });
    assertDisabled(confirm, false);
    await user.click(confirm);
    expect(callsFor("/repairs/5/deposit")).toHaveLength(0);
    await screen.findByText(/مشكلة/);
    assertDisabled(confirm, false);
  });

  it("دفعة: أكبر من السعر المتفق عليه → رسالة واضحة ولا طلب", async () => {
    const user = userEvent.setup();
    render(
      <DepositForm
        ticketId={5}
        busy={false}
        agreedPrice={20_000}
        paid={19_000}
        onDone={vi.fn()}
      />,
    );
    await user.type(screen.getByLabelText("مبلغ العربون (ج)"), "20");
    await user.click(screen.getByRole("button", { name: "تسجيل العربون" }));
    expect(callsFor("/repairs/5/deposit")).toHaveLength(0);
    expect(
      (
        await screen.findAllByText(
          "العربون أكبر من السعر المتفق عليه. اطلب تعديل السعر بموافقة العميل أولًا",
        )
      ).length,
    ).toBeGreaterThanOrEqual(1);
    expect(screen.getByText(/الحد الأقصى المتاح للعربون/)).toBeTruthy();
  });

  it("تسليم: سعر النهائي مفقود → لا طلب لـ /repairs/5/deliver ويظهر ملخص الأخطاء، الزر غير معطّل", async () => {
    const user = userEvent.setup();
    render(<DeliverForm ticketId={5} held={0} busy={false} onDone={vi.fn()} />);
    const confirm = screen.getByRole("button", { name: "تأكيد التسليم وقبض المتبقي" });
    assertDisabled(confirm, false);
    await user.click(confirm);
    expect(callsFor("/repairs/5/deliver")).toHaveLength(0);
    await screen.findByText(/مشكلة/);
    assertDisabled(confirm, false);
  });

  it("تسليم: سعر أعلى من المتفق عليه → رسالة واضحة ولا طلب", async () => {
    const user = userEvent.setup();
    render(
      <DeliverForm
        ticketId={5}
        held={0}
        agreedPrice={20_000}
        busy={false}
        onDone={vi.fn()}
      />,
    );
    await user.type(screen.getByLabelText("السعر النهائي (ج)"), "250");
    await user.click(screen.getByRole("button", { name: "تأكيد التسليم وقبض المتبقي" }));
    expect(callsFor("/repairs/5/deliver")).toHaveLength(0);
    expect(
      (
        await screen.findAllByText(
          "السعر أعلى من المتفق عليه. استخدم «تعديل السعر» لأخذ موافقة العميل أولًا.",
        )
      ).length,
    ).toBeGreaterThanOrEqual(1);
  });

  it("تسليم: خطأ سيرفر (السعر محتاج موافقة) يظهر في تنبيه بدل ما يتبلع", async () => {
    const user = userEvent.setup();
    apiMock.mockImplementation((path: unknown) =>
      String(path).includes("/deliver")
        ? Promise.reject(
            new ApiRequestError(
              409,
              "REPAIR_PRICE_NEEDS_APPROVAL",
              "زيادة السعر لازم بموافقة العميل",
            ),
          )
        : Promise.resolve([]),
    );
    render(
      <DeliverForm ticketId={5} held={0} agreedPrice={null} busy={false} onDone={vi.fn()} />,
    );
    await user.type(screen.getByLabelText("السعر النهائي (ج)"), "250");
    await user.click(screen.getByRole("button", { name: "تأكيد التسليم وقبض المتبقي" }));
    expect(await screen.findByRole("alert")).toBeTruthy();
    expect((await screen.findAllByText("زيادة السعر لازم بموافقة العميل")).length).toBeGreaterThanOrEqual(1);
  });

  it("طلب تعديل سعر: سعر + سبب مفقودان → لا طلب لـ /repairs/5/price-requests ويظهر ملخص الأخطاء، الزر غير معطّل", async () => {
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
