// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import { PermissionsProvider } from "../../lib/usePermissions";
import { WalletsTab } from "./WalletsTab";
import type { Account } from "./shared";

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

const accounts: Account[] = [
  {
    code: "w1",
    name: "محفظتي",
    type: "wallet",
    brand: "vodafone",
    identifier: "01000000001",
    holder_name: "أحمد",
    is_active: true,
    is_service: false,
    balance: 10_000,
  },
];

function mockLoads() {
  apiMock.mockImplementation(async () => accounts);
}

describe("WalletsTab", () => {
  beforeEach(() => {
    apiMock.mockReset();
    toastMock.mockReset();
    mockLoads();
  });
  afterEach(cleanup);

  it("shows wallet management controls with permission", async () => {
    render(
      <PermissionsProvider permissions={["action.wallet.manage"]} isOwner={false}>
        <WalletsTab accounts={accounts} onChanged={vi.fn()} />
      </PermissionsProvider>,
    );

    expect(await screen.findByRole("button", { name: "إضافة محفظة" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "تعديل" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "تعطيل" })).toBeTruthy();
  });

  it("hides wallet management controls without permission", async () => {
    render(
      <PermissionsProvider permissions={[]} isOwner={false}>
        <WalletsTab accounts={accounts} onChanged={vi.fn()} />
      </PermissionsProvider>,
    );

    expect(await screen.findByText("محفظتي")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "إضافة محفظة" })).toBeNull();
    expect(screen.queryByRole("button", { name: "تعديل" })).toBeNull();
    expect(screen.queryByRole("button", { name: "تعطيل" })).toBeNull();
  });
});
