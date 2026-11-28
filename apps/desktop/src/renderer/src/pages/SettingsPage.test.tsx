// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import { PermissionsProvider } from "../lib/usePermissions";
import { SettingsPage } from "./SettingsPage";

const apiMock = vi.hoisted(() => vi.fn());
const apiBlobMock = vi.hoisted(() => vi.fn());
const apiMultipartMock = vi.hoisted(() => vi.fn());

vi.mock("../lib/api", () => ({
  api: (...args: unknown[]) => apiMock(...args),
  apiBlob: (...args: unknown[]) => apiBlobMock(...args),
  apiMultipart: (...args: unknown[]) => apiMultipartMock(...args),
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
      super(messageAr);
      this.status = status;
      this.code = code;
      this.messageAr = messageAr;
      this.fields = fields;
    }
  },
}));

vi.mock("../lib/useOwner", () => ({
  useOwner: () => ({
    active: true,
    request: async () => true,
    run: async <T,>(action: () => Promise<T>) => action(),
    close: vi.fn(),
  }),
}));

vi.mock("../components/Toast", () => ({
  useToast: () => ({ toast: vi.fn() }),
}));

const withPermissions = (permissions: string[]) => (
  <PermissionsProvider permissions={permissions} isOwner={false}>
    <SettingsPage />
  </PermissionsProvider>
);

describe("SettingsPage hook order", () => {
  beforeEach(() => {
    apiMock.mockReset();
    apiBlobMock.mockReset();
    apiMultipartMock.mockReset();
    apiMock.mockImplementation(async (path: string) =>
      path === "/settings"
        ? { auto_lock_minutes: "10", auth_enforced: "0", shop_name: "ورشة النور", logo_path: "" }
        : {},
    );
  });

  afterEach(cleanup);

  it("keeps hook order stable when permissions change after loading", async () => {
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => undefined);
    try {
      const view = render(withPermissions([]));
      await waitFor(() => expect(screen.queryByText("جاري التحميل…")).toBeNull());
      expect(screen.queryAllByRole("tab")).toHaveLength(0);

      view.rerender(
        withPermissions(["tab.settings.shop", "tab.settings.printing", "action.security.manage"]),
      );
      expect(await screen.findByRole("tab", { name: "بيانات المحل" })).toBeTruthy();

      const hookWarnings = errorSpy.mock.calls.filter(([first]) => {
        const message = typeof first === "string" ? first : String(first ?? "");
        return /order of Hooks|Rendered more hooks|change in the order/i.test(message);
      });
      expect(hookWarnings).toEqual([]);
    } finally {
      errorSpy.mockRestore();
    }
  });
});
