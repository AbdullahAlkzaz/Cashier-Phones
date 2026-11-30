// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { ImportBatchesPanel } from "./ImportBatchesPanel";

const apiMock = vi.hoisted(() => vi.fn());

vi.mock("../lib/api", () => ({
  api: (...args: unknown[]) => apiMock(...args),
  apiDownload: vi.fn(),
  apiUploadFile: vi.fn(),
  ApiRequestError: class ApiRequestError extends Error {
    status: number;
    code: string;
    messageAr: string;
    constructor(status: number, code: string, messageAr: string) {
      super(messageAr);
      this.status = status;
      this.code = code;
      this.messageAr = messageAr;
    }
  },
}));

const batch = {
  id: 7,
  file_name: "منتجات-نوفمبر.xlsx",
  file_hash: "a".repeat(64),
  mode: "create_only",
  create_categories: 1,
  new_count: 3,
  updated_count: 0,
  skipped_count: 1,
  error_count: 0,
  warning_count: 1,
  opening_value: 12345,
  created_at: "2026-11-30T10:00:00.000Z",
  status: "completed",
  cancelled_at: null,
};

beforeEach(() => {
  apiMock.mockReset();
  apiMock.mockImplementation(async (path: string) => {
    if (path === "/inventory/import/batches") return [batch];
    if (path === "/inventory/import/batches/7") return { batch, items: [], blockers: [] };
    return { ok: true };
  });
});
afterEach(() => cleanup());

describe("ImportBatchesPanel", () => {
  it("lists batches and requires a second click before cancelling", async () => {
    const user = userEvent.setup();
    const onClose = vi.fn();
    render(<ImportBatchesPanel onClose={onClose} />);
    await waitFor(() => expect(screen.getByText("منتجات-نوفمبر.xlsx")).toBeTruthy());

    await user.click(screen.getByRole("button", { name: "تفاصيل" }));
    await waitFor(() =>
      expect(screen.getByTestId("import-batch-detail")).toBeTruthy(),
    );
    await user.click(screen.getByRole("button", { name: "إلغاء الدفعة" }));
    expect(screen.getByRole("alertdialog")).toBeTruthy();
    expect(screen.getByText(/سيتم عكس الرصيد/)).toBeTruthy();
    expect(apiMock).not.toHaveBeenCalledWith(
      "/inventory/import/batches/7/cancel",
      expect.anything(),
    );
    await user.click(screen.getByRole("button", { name: "تأكيد الإلغاء" }));
    await waitFor(() =>
      expect(apiMock).toHaveBeenCalledWith("/inventory/import/batches/7/cancel", {
        method: "POST",
      }),
    );
  });
});
