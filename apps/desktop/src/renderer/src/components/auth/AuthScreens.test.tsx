// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { LoginScreen } from "./LoginScreen";
import { PairingScreen } from "./PairingScreen";
import { LockScreen } from "./LockScreen";
import { ApiRequestError } from "../../lib/api";
import { AuthProvider, useAuth } from "../../lib/useAuth";
import {
  PermissionsProvider,
  useVisibleTabs,
} from "../../lib/usePermissions";

const apiMock = vi.hoisted(() => vi.fn());
const tokenMock = vi.hoisted(() => ({
  clearAuthTokens: vi.fn(),
  clearOwnerToken: vi.fn(),
  getSessionToken: vi.fn(() => "session-token"),
  setDeviceToken: vi.fn(),
  setOwnerToken: vi.fn(),
  setSessionToken: vi.fn(),
}));

vi.mock("../../lib/api", () => ({
  api: (...args: unknown[]) => apiMock(...args),
  ...tokenMock,
  ApiRequestError: class ApiRequestError extends Error {
    code: string;
    messageAr: string;
    details?: Record<string, unknown>;
    fields?: Array<{ path: string; message_ar: string }>;
    constructor(
      _status: number,
      code: string,
      messageAr: string,
      details?: Record<string, unknown>,
      fields?: Array<{ path: string; message_ar: string }>,
    ) {
      super(code);
      this.code = code;
      this.messageAr = messageAr;
      this.details = details;
      this.fields = fields;
    }
  },
}));

afterEach(() => {
  cleanup();
  apiMock.mockReset();
  vi.useRealTimers();
});

describe("app-open login", () => {
  it("shows one hidden input, no name cards, and accepts Arabic-Indic digits", async () => {
    const user = userEvent.setup();
    const onLogin = vi.fn().mockResolvedValue(undefined);
    render(<LoginScreen onLogin={onLogin} />);

    const input = screen.getByLabelText("رمز الدخول") as HTMLInputElement;
    expect(input.type).toBe("password");
    expect(screen.queryByText("أحمد")).toBeNull();
    expect(screen.queryByText("المالك")).toBeNull();
    expect(screen.queryByRole("button", { name: "الدخول بكلمة السر" })).toBeNull();

    fireEvent.change(input, { target: { value: "١٢٣٤٥٦" } });
    expect(input.value).toBe("123456");

    await user.click(screen.getByRole("button", { name: "دخول" }));
    expect(onLogin).toHaveBeenCalledWith("123456");
  });

  it("shows the Arabic lock error with remaining attempts", async () => {
    const user = userEvent.setup();
    const onLogin = vi.fn().mockRejectedValue(
      new ApiRequestError(429, "LOCKED", "تم قفل الحساب دقيقة", {
        attempts_remaining: 0,
      }),
    );
    render(<LoginScreen onLogin={onLogin} />);

    const input = screen.getByLabelText("رمز الدخول") as HTMLInputElement;
    fireEvent.change(input, { target: { value: "000000" } });
    await user.click(screen.getByRole("button", { name: "دخول" }));

    expect(await screen.findByText(/تم قفل الحساب دقيقة/)).toBeTruthy();
    expect(screen.getByText("المحاولات المتبقية: 0")).toBeTruthy();
  });
});

describe("device pairing", () => {
  it("pairs with an address and a 6-digit code, and never asks for the LAN key", async () => {
    const user = userEvent.setup();
    const onPair = vi.fn().mockResolvedValue(undefined);
    render(<PairingScreen defaultName="جهاز الصيانة" onPair={onPair} />);

    expect(screen.queryByText(/مفتاح الشبكة/)).toBeNull();

    await user.click(screen.getByRole("button", { name: "ربط الجهاز" }));
    expect(await screen.findByText(/مشكلة لازم تتصلح/)).toBeTruthy();
    expect(onPair).not.toHaveBeenCalled();

    fireEvent.change(screen.getByLabelText("كود الربط"), {
      target: { value: "١٢٣٤٥٦" },
    });
    fireEvent.change(screen.getByLabelText("عنوان جهاز الكاشير"), {
      target: { value: "192.168.1.9:4800/" },
    });
    await user.click(screen.getByRole("button", { name: "ربط الجهاز" }));

    expect(onPair).toHaveBeenCalledWith({
      code: "123456",
      name: "جهاز الصيانة",
      serverUrl: "http://192.168.1.9:4800",
    });
    expect(onPair.mock.calls[0]![0]).not.toHaveProperty("lan_key");
  });

  it("fills the address and code from a pasted cashier:// link", async () => {
    const user = userEvent.setup();
    const onPair = vi.fn().mockResolvedValue(undefined);
    render(<PairingScreen defaultName="جهاز الصيانة" onPair={onPair} />);

    fireEvent.change(screen.getByLabelText("رابط الربط (اختياري)"), {
      target: {
        value:
          "cashier://pair?v=1&code=654321&lan=http%3A%2F%2F10.0.0.5%3A4800",
      },
    });

    expect(
      (screen.getByLabelText("كود الربط") as HTMLInputElement).value,
    ).toBe("654321");
    expect(
      (screen.getByLabelText("عنوان جهاز الكاشير") as HTMLInputElement).value,
    ).toBe("http://10.0.0.5:4800");

    await user.click(screen.getByRole("button", { name: "ربط الجهاز" }));
    expect(onPair).toHaveBeenCalledWith({
      code: "654321",
      name: "جهاز الصيانة",
      serverUrl: "http://10.0.0.5:4800",
    });
  });

  it("shows an Arabic address error and sends nothing for a bad address", async () => {
    const user = userEvent.setup();
    const onPair = vi.fn().mockResolvedValue(undefined);
    render(<PairingScreen defaultName="جهاز الصيانة" onPair={onPair} />);

    fireEvent.change(screen.getByLabelText("عنوان جهاز الكاشير"), {
      target: { value: "ftp://server" },
    });
    fireEvent.change(screen.getByLabelText("كود الربط"), {
      target: { value: "123456" },
    });
    await user.click(screen.getByRole("button", { name: "ربط الجهاز" }));

    expect((await screen.findAllByText(/يجب أن يبدأ بـ http/)).length).toBeGreaterThan(0);
    expect(onPair).not.toHaveBeenCalled();
  });
});

describe("lock screen", () => {
  it("uses the same single hidden input and accepts Arabic-Indic digits", async () => {
    const user = userEvent.setup();
    const onUnlock = vi.fn().mockResolvedValue(undefined);
    render(<LockScreen onUnlock={onUnlock} />);

    const input = screen.getByLabelText("رمز الفتح") as HTMLInputElement;
    expect(input.type).toBe("password");
    expect(screen.queryByText("أحمد")).toBeNull();
    fireEvent.change(input, { target: { value: "١٢٣٤" } });
    expect(input.value).toBe("1234");
    await user.click(screen.getByRole("button", { name: "دخول" }));
    expect(onUnlock).toHaveBeenCalledWith("1234");
  });
});

describe("auto lock", () => {
  function Probe() {
    const auth = useAuth();
    return (
      <div>
        {auth.me?.user?.name ?? "بدون"} | {auth.locked ? "مقفل" : "مفتوح"}
      </div>
    );
  }

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["setInterval", "clearInterval", "Date"] });
    apiMock.mockReset();
  });

  it("locks after the configured idle minutes and posts /auth/lock", async () => {
    apiMock.mockImplementation((url: string) => {
      if (url === "/auth/me")
        return Promise.resolve({
          user: { id: 1, name: "أحمد", role: "cashier" },
          device: { id: 1, name: "كاشير", kind: "cashier_pc" },
          permissions: [],
          is_owner: false,
          auto_lock_minutes: 1,
        });
      if (url === "/auth/lock") return Promise.resolve({ ok: true });
      return Promise.resolve({});
    });

    render(
      <AuthProvider>
        <Probe />
      </AuthProvider>,
    );
    expect(await screen.findByText(/أحمد \| مفتوح/)).toBeTruthy();
    await act(async () => {
      vi.advanceTimersByTime(61_000);
    });
    expect(apiMock).toHaveBeenCalledWith("/auth/lock", { method: "POST" });
    expect(apiMock).not.toHaveBeenCalledWith("/auth/users");
    expect(screen.getByText(/أحمد \| مقفل/)).toBeTruthy();
  });

  it("never locks when auto_lock_minutes is zero", async () => {
    apiMock.mockImplementation((url: string) => {
      if (url === "/auth/me")
        return Promise.resolve({
          user: { id: 1, name: "أحمد", role: "cashier" },
          device: { id: 1, name: "كاشير", kind: "cashier_pc" },
          permissions: [],
          is_owner: false,
          auto_lock_minutes: 0,
        });
      return Promise.resolve({});
    });

    render(
      <AuthProvider>
        <Probe />
      </AuthProvider>,
    );
    expect(await screen.findByText(/أحمد \| مفتوح/)).toBeTruthy();
    await act(async () => {
      vi.advanceTimersByTime(61_000);
    });
    expect(apiMock).not.toHaveBeenCalledWith("/auth/lock", { method: "POST" });
  });
});

describe("permission-based hiding", () => {
  it("filters tabs without the granted permission", () => {
    function Tabs() {
      const tabs = useVisibleTabs([{ key: "products" }, { key: "movements" }], {
        products: "tab.inventory.products",
        movements: "tab.inventory.movements",
      });
      return <div>{tabs.map((tab) => <span key={tab.key}>{tab.key}</span>)}</div>;
    }
    render(
      <PermissionsProvider permissions={["tab.inventory.products"]} isOwner={false}>
        <Tabs />
      </PermissionsProvider>,
    );
    expect(screen.getByText("products")).toBeTruthy();
    expect(screen.queryByText("movements")).toBeNull();
  });
});
