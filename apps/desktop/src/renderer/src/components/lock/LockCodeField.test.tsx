// @vitest-environment jsdom
import { useState } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { LockCodeField, type LockValue } from "./LockCodeField";
import { lockDotCenter } from "./LockPatternGrid";

afterEach(cleanup);

function Harness() {
  const [value, setValue] = useState<LockValue>({ lockType: "none", code: "" });
  return <LockCodeField value={value} onChange={setValue} />;
}

const pickPattern = (user: ReturnType<typeof userEvent.setup>) =>
  user.click(screen.getByRole("button", { name: "نقش" }));

/** The grid maps its viewBox 0 0 3 3 onto a square; jsdom reports no layout, so fake a 300×300 box. */
function gridWithRect(w = 300, h = 300) {
  const svg = screen.getByTestId("lock-pattern-grid");
  const rect = { left: 0, top: 0, width: w, height: h, right: w, bottom: h, x: 0, y: 0 };
  vi.spyOn(svg, "getBoundingClientRect").mockReturnValue({
    ...rect,
    toJSON: () => rect,
  } as DOMRect);
  const at = (dot: number) => {
    const center = lockDotCenter(dot);
    return { clientX: (center.x / 3) * w, clientY: (center.y / 3) * h, pointerId: 1 };
  };
  return { svg, at };
}

describe("LockCodeField", () => {
  it("يبدأ على «بدون قفل» ويحوّل النوع لـ PIN أو نقش", async () => {
    const user = userEvent.setup();
    render(<Harness />);
    expect(screen.getByRole("button", { name: "بدون قفل" }).getAttribute("aria-pressed")).toBe("true");
    expect(screen.getByText("الجهاز بدون قفل.")).toBeTruthy();

    await user.click(screen.getByRole("button", { name: "PIN أو كلمة سر" }));
    await user.type(screen.getByLabelText("كود القفل (PIN أو كلمة سر)"), "123٤");
    expect((screen.getByLabelText("كود القفل (PIN أو كلمة سر)") as HTMLInputElement).value).toBe("1234");
  });

  it("يبني النقش من الكتابة: 1598 → 1-5-9-8", async () => {
    const user = userEvent.setup();
    render(<Harness />);
    await pickPattern(user);
    await user.type(screen.getByLabelText("أرقام النقش"), "1598");
    expect(screen.getByText("1 · 5 · 9 · 8")).toBeTruthy();
    expect((screen.getByLabelText("أرقام النقش") as HTMLInputElement).value).toBe("1598");
  });

  it("يبني النقش من الرسم بالماوس/اللمس، ويكتب الأرقام في الحقل الصغير", async () => {
    const user = userEvent.setup();
    render(<Harness />);
    await pickPattern(user);
    const { svg, at } = gridWithRect();

    fireEvent.pointerDown(svg, at(1));
    fireEvent.pointerMove(svg, at(5));
    fireEvent.pointerMove(svg, at(9));
    fireEvent.pointerMove(svg, at(8));
    fireEvent.pointerUp(svg, at(8));

    expect(screen.getByText("1 · 5 · 9 · 8")).toBeTruthy();
    expect((screen.getByLabelText("أرقام النقش") as HTMLInputElement).value).toBe("1598");

    // Writing the digits draws the same gesture, and «مسح» starts over.
    await user.clear(screen.getByLabelText("أرقام النقش"));
    await user.type(screen.getByLabelText("أرقام النقش"), "258");
    expect(screen.getByText("2 · 5 · 8")).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "مسح" }));
    expect(screen.getByText("—")).toBeTruthy();
  });

  it("أقل من 4 نقط يظهر كخطأ تحت الحقل", async () => {
    const user = userEvent.setup();
    render(<Harness />);
    await pickPattern(user);
    await user.type(screen.getByLabelText("أرقام النقش"), "15");
    expect(screen.getByText("النقش لازم يكون من 4 نقط على الأقل")).toBeTruthy();
  });
});
