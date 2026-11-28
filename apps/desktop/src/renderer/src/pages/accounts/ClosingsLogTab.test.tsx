// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import { PermissionsProvider } from "../../lib/usePermissions";
import { ClosingsLogTab } from "./ClosingsLogTab";

const apiMock = vi.hoisted(() => vi.fn());
const toastMock = vi.hoisted(() => vi.fn());

vi.mock("../../lib/api", () => ({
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

vi.mock("../../components/Toast", () => ({
  useToast: () => ({ toast: toastMock }),
}));

const alert = {
  id: 4,
  account: "shop",
  account_name: "درج المحل",
  closing_date: "2026-11-27",
  expected_cash: 100_000,
  actual_cash: 99_000,
  difference: -1_000,
  result: "shortage" as const,
  notes: "فرق عد",
  closed_at: "2026-11-27 18:00:00",
  closed_by_owner: false,
  reviewed_at: null,
};

function mockLoads() {
  apiMock.mockImplementation(async (url: string) =>
    String(url).includes("/alerts")
      ? { count: 1, items: [alert] }
      : { items: [], total: 0, page: 1, pageSize: 25 },
  );
}

describe("ClosingsLogTab", () => {
  beforeEach(() => {
    apiMock.mockReset();
    toastMock.mockReset();
    mockLoads();
  });
  afterEach(cleanup);

  it("shows the review control with permission", async () => {
    render(
      <PermissionsProvider permissions={["action.closing.review"]} isOwner={false}>
        <ClosingsLogTab onChanged={vi.fn()} />
      </PermissionsProvider>,
    );

    expect(await screen.findByText("درج المحل")).toBeTruthy();
    expect(screen.getByPlaceholderText("ملاحظة المراجعة (اختياري)")).toBeTruthy();
    expect(screen.getByRole("button", { name: "تمت المراجعة" })).toBeTruthy();
  });

  it("hides the review control without permission", async () => {
    render(
      <PermissionsProvider permissions={[]} isOwner={false}>
        <ClosingsLogTab onChanged={vi.fn()} />
      </PermissionsProvider>,
    );

    expect(await screen.findByText("درج المحل")).toBeTruthy();
    expect(screen.queryByPlaceholderText("ملاحظة المراجعة (اختياري)")).toBeNull();
    expect(screen.queryByRole("button", { name: "تمت المراجعة" })).toBeNull();
  });
});
