// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { LockCodeView } from "./LockCodeView";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe("LockCodeView", () => {
  it("يعرض «بدون قفل» للتذكرة بدون كود", () => {
    render(<LockCodeView lockType="none" lockCode={null} />);
    expect(screen.getByText("بدون قفل")).toBeTruthy();
  });

  it("يخفي كود النص ثم يظهره وينسخه", async () => {
    const user = userEvent.setup();
    const writeText = vi.spyOn(navigator.clipboard, "writeText").mockResolvedValue(undefined);
    render(<LockCodeView lockType="text" lockCode="1234" />);

    expect(screen.getByText("••••")).toBeTruthy();
    expect(screen.queryByText("1234")).toBeNull();

    await user.click(screen.getByRole("button", { name: "إظهار" }));
    expect(screen.getByText("1234")).toBeTruthy();

    await user.click(screen.getByRole("button", { name: "نسخ" }));
    expect(writeText).toHaveBeenCalledWith("1234");
    expect(await screen.findByText("تم النسخ")).toBeTruthy();

    await user.click(screen.getByRole("button", { name: "إخفاء" }));
    expect(screen.getByText("••••")).toBeTruthy();
  });

  it("يرسم النقش بأرقامه المرقمة بعد «إظهار»", async () => {
    const user = userEvent.setup();
    render(<LockCodeView lockType="pattern" lockCode="1-5-9-8" />);

    expect(screen.getByText("••••")).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "إظهار" }));

    expect(screen.getByLabelText("نقش القفل: 1 · 5 · 9 · 8")).toBeTruthy();
    expect(screen.getByText("1 · 5 · 9 · 8")).toBeTruthy();
  });

  it("يتعامل مع التذاكر القديمة التي تعرف النوع من النص فقط", () => {
    // Old payloads have no lock_type: a code is treated as PIN/password like before.
    render(<LockCodeView lockType={null} lockCode="2468" />);
    expect(screen.getByText("••••")).toBeTruthy();
  });
});
