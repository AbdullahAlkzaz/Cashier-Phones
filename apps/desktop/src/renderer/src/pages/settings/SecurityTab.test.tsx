// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { ApiRequestError } from "../../lib/api";
import { PermissionsProvider } from "../../lib/usePermissions";
import { SecurityTab } from "./SecurityTab";

const apiMock = vi.hoisted(() => vi.fn());
const toastMock = vi.hoisted(() => vi.fn());
const ownerActive = vi.hoisted(() => ({ value: true }));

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
    active: ownerActive.value,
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
  ownerActive.value = true;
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
    expect(apiMock).not.toHaveBeenCalledWith("/settings/auto-lock", expect.anything());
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

  it("lists backups with date, size and images, and creates a new one", async () => {
    const user = userEvent.setup();
    const items = [
      {
        id: "20261128090000-000",
        at: "2026-11-28T09:00:00.000Z",
        size_bytes: 2_500_000,
        has_images: true,
        is_safety: false,
        warnings: [],
      },
    ];
    apiMock.mockImplementation(async (path: string, options?: { method?: string }) => {
      if (path === "/backups" && !options?.method) return { items };
      if (path === "/backups" && options?.method === "POST") return { ...items[0] };
      return { auto_lock_minutes: 0 };
    });
    render(
      <SecurityTab
        minutes="10"
        enforced={false}
        onSaved={vi.fn()}
        onEnforcementChanged={vi.fn()}
      />,
    );

    expect(await screen.findByText(/فيها صور/)).toBeTruthy();
    expect(screen.getByText(/2\.4 م\.ب/)).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "نسخ احتياطي الآن" }));
    expect(
      await screen.findByText("تم إنشاء نسخة احتياطية جديدة"),
    ).toBeTruthy();
    expect(apiMock).toHaveBeenCalledWith("/backups", { method: "POST" });
  });

  it("asks for confirmation before restoring and reports success", async () => {
    const user = userEvent.setup();
    const items = [
      {
        id: "20261128090000-000",
        at: "2026-11-28T09:00:00.000Z",
        size_bytes: 1024,
        has_images: false,
        is_safety: false,
        warnings: [],
      },
    ];
    apiMock.mockImplementation(async (path: string, options?: { method?: string }) => {
      if (path === "/backups" && !options?.method) return { items };
      if (path.includes("/restore")) return { restored_database: true };
      return { auto_lock_minutes: 0 };
    });
    render(
      <SecurityTab
        minutes="10"
        enforced={false}
        onSaved={vi.fn()}
        onEnforcementChanged={vi.fn()}
      />,
    );

    await user.click(await screen.findByRole("button", { name: "استرجاع" }));
    const dialog = await screen.findByRole("dialog", { name: "تأكيد الاسترجاع" });
    expect(dialog.textContent).toContain("سيستبدل الاسترجاع البيانات الحالية");
    expect(dialog.textContent).toContain("نسخة أمان كاملة تلقائيًا");
    await user.click(screen.getByRole("button", { name: "إلغاء" }));
    expect(screen.queryByRole("dialog")).toBeNull();

    await user.click(screen.getByRole("button", { name: "استرجاع" }));
    await user.click(screen.getByRole("button", { name: "تأكيد الاسترجاع" }));
    expect(await screen.findByText("تم استرجاع النسخة بنجاح")).toBeTruthy();
    expect(apiMock).toHaveBeenCalledWith("/backups/20261128090000-000/restore", {
      method: "POST",
    });
  });

  it("shows backup errors in the page", async () => {
    const user = userEvent.setup();
    apiMock.mockImplementation(async (path: string, options?: { method?: string }) => {
      if (path === "/backups" && !options?.method) return { items: [] };
      throw new ApiRequestError(500, "BACKUP_FAILED", "تعذر إنشاء النسخة الاحتياطية");
    });
    render(
      <SecurityTab
        minutes="10"
        enforced={false}
        onSaved={vi.fn()}
        onEnforcementChanged={vi.fn()}
      />,
    );

    await user.click(screen.getByRole("button", { name: "نسخ احتياطي الآن" }));
    expect((await screen.findByRole("alert")).textContent).toContain(
      "تعذر إنشاء النسخة الاحتياطية",
    );
  });

  it("hides backup controls from staff without the permission", async () => {
    render(
      <PermissionsProvider permissions={[]} isOwner={false}>
        <SecurityTab
          minutes="10"
          enforced={false}
          onSaved={vi.fn()}
          onEnforcementChanged={vi.fn()}
        />
      </PermissionsProvider>,
    );

    expect(screen.queryByRole("button", { name: "نسخ احتياطي الآن" })).toBeNull();
  });
});
