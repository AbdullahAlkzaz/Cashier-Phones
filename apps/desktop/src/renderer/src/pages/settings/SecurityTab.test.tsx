// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { ApiRequestError } from "../../lib/api";
import { SecurityTab } from "./SecurityTab";

const apiMock = vi.hoisted(() => vi.fn());
const toastMock = vi.hoisted(() => vi.fn());

vi.mock("../../lib/api", () => ({
  api: (...args: unknown[]) => apiMock(...args),
  ApiRequestError: class ApiRequestError extends Error {
    status: number;
    code: string;
    messageAr: string;
    fields?: Array<{ path: string; message_ar: string }>;
    constructor(
      status: number,
      code: string,
      messageAr: string,
      _details?: unknown,
      fields?: Array<{ path: string; message_ar: string }>,
    ) {
      super(code);
      this.status = status;
      this.code = code;
      this.messageAr = messageAr;
      this.fields = fields;
    }
  },
}));

vi.mock("../../lib/useOwner", () => ({
  useOwner: () => ({
    active: true,
    request: async () => true,
    run: async <T,>(action: () => Promise<T>) => action(),
    close: vi.fn(),
  }),
}));

vi.mock("../../components/Toast", () => ({
  useToast: () => ({
    toast: (...args: unknown[]) => toastMock(...args),
    sound: "on",
    setSound: vi.fn(),
    testSound: vi.fn(),
  }),
}));

beforeEach(() => {
  apiMock.mockReset();
  toastMock.mockReset();
  apiMock.mockResolvedValue({ auto_lock_minutes: 0 });
});

afterEach(cleanup);

describe("security tab", () => {
  it("shows the enforcement state and validates before saving", async () => {
    const user = userEvent.setup();
    const onSaved = vi.fn();
    render(
      <SecurityTab
        minutes="10"
        enforced={false}
        onSaved={onSaved}
        onEnforcementChanged={vi.fn()}
      />,
    );

    expect(screen.getByText("الحالة: غير مفعّل")).toBeTruthy();
    const input = screen.getByLabelText("القفل التلقائي (دقائق)") as HTMLInputElement;
    expect(input.value).toBe("10");

    fireEvent.change(input, { target: { value: "" } });
    await user.click(screen.getByRole("button", { name: "حفظ إعداد الأمان" }));
    expect(await screen.findByText(/مشكلة لازم تتصلح/)).toBeTruthy();
    expect(apiMock).not.toHaveBeenCalled();
    expect(onSaved).not.toHaveBeenCalled();

    fireEvent.change(input, { target: { value: "0" } });
    await user.click(screen.getByRole("button", { name: "حفظ إعداد الأمان" }));
    await waitFor(() =>
      expect(apiMock).toHaveBeenCalledWith("/settings/auto-lock", {
        method: "PUT",
        body: { auto_lock_minutes: 0 },
      }),
    );
    expect(onSaved).toHaveBeenCalledWith("0");
  });

  it("saves a 6-digit owner PIN only with the current password", async () => {
    const user = userEvent.setup();
    render(
      <SecurityTab
        minutes="10"
        enforced={false}
        onSaved={vi.fn()}
        onEnforcementChanged={vi.fn()}
      />,
    );

    expect(screen.getAllByText("PIN المالك").length).toBeGreaterThan(0);
    const pin = screen.getByLabelText("PIN المالك") as HTMLInputElement;
    const password = screen.getByLabelText("كلمة السر الحالية") as HTMLInputElement;

    fireEvent.change(pin, { target: { value: "١٢٣٤" } });
    fireEvent.change(password, { target: { value: "supersecret1" } });
    await user.click(screen.getByRole("button", { name: "حفظ PIN المالك" }));
    expect(await screen.findByText("PIN المالك يجب أن يكون 6 أرقام")).toBeTruthy();
    expect(apiMock).not.toHaveBeenCalledWith(
      "/auth/owner-pin",
      expect.anything(),
    );

    fireEvent.change(pin, { target: { value: "١٢٣٤٥٦" } });
    await user.click(screen.getByRole("button", { name: "حفظ PIN المالك" }));
    await waitFor(() =>
      expect(apiMock).toHaveBeenCalledWith("/auth/owner-pin", {
        method: "POST",
        body: { pin: "123456", current_password: "supersecret1" },
      }),
    );
  });

  it("turns enforcement on and shows the Arabic refusal inline", async () => {
    const user = userEvent.setup();
    const onEnforcementChanged = vi.fn();
    render(
      <SecurityTab
        minutes="10"
        enforced={false}
        onSaved={vi.fn()}
        onEnforcementChanged={onEnforcementChanged}
      />,
    );

    await user.click(screen.getByRole("button", { name: "تفعيل منع الصلاحيات" }));
    await waitFor(() =>
      expect(apiMock).toHaveBeenCalledWith("/settings/auth-enforced", {
        method: "PUT",
        body: { enabled: true },
      }),
    );
    expect(onEnforcementChanged).toHaveBeenCalledWith(true);

    apiMock.mockRejectedValueOnce(
      new ApiRequestError(
        409,
        "AUTH_NOT_READY",
        "لا يمكن التفعيل: سجّل جهاز الكاشير المحلي",
      ),
    );
    await user.click(screen.getByRole("button", { name: "إيقاف منع الصلاحيات" }));
    expect(
      await screen.findByText("لا يمكن التفعيل: سجّل جهاز الكاشير المحلي"),
    ).toBeTruthy();
    expect(onEnforcementChanged).toHaveBeenCalledTimes(1);
  });
});
