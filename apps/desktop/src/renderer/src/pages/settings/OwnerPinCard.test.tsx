// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { OwnerPinCard } from "./OwnerPinCard";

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
  apiMock.mockResolvedValue({});
});

afterEach(cleanup);

describe("owner PIN card", () => {
  it("saves a 6-digit owner PIN only with the current password", async () => {
    const user = userEvent.setup();
    render(<OwnerPinCard />);

    expect(screen.getAllByText("PIN المالك").length).toBeGreaterThan(0);
    const pin = screen.getByLabelText("PIN الجديد") as HTMLInputElement;
    const password = screen.getByLabelText("كلمة السر الحالية") as HTMLInputElement;

    fireEvent.change(pin, { target: { value: "١٢٣٤" } });
    fireEvent.change(password, { target: { value: "supersecret1" } });
    await user.click(screen.getByRole("button", { name: "حفظ PIN المالك" }));
    expect(await screen.findByText("PIN المالك يجب أن يكون 6 أرقام")).toBeTruthy();
    expect(apiMock).not.toHaveBeenCalledWith("/auth/owner-pin", expect.anything());

    fireEvent.change(pin, { target: { value: "١٢٣٤٥٦" } });
    await user.click(screen.getByRole("button", { name: "حفظ PIN المالك" }));
    await waitFor(() =>
      expect(apiMock).toHaveBeenCalledWith("/auth/owner-pin", {
        method: "POST",
        body: { pin: "123456", current_password: "supersecret1" },
      }),
    );
  });
});
