// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { ActionMenu, Modal } from "./ui";

afterEach(cleanup);

describe("النافذة المشتركة", () => {
  it("نوافذ العرض تغلق بـ Esc وبالضغط على الخلفية، وفوق السايد بار", () => {
    const onClose = vi.fn();
    render(
      <>
        <aside data-testid="sidebar" className="sticky z-50 h-screen" />
        <Modal open title="تفاصيل" onClose={onClose}>
          <p>محتوى العرض</p>
        </Modal>
      </>,
    );
    const overlay = screen.getByTestId("modal-overlay");
    expect(overlay.parentElement).toBe(document.body);
    expect(overlay.className).toContain("z-[100]");
    expect(screen.getByTestId("sidebar").className).toContain("z-50");
    expect(document.body.style.overflow).toBe("hidden");

    fireEvent.click(screen.getByTestId("modal-backdrop"));
    expect(onClose).toHaveBeenCalledTimes(1);
    fireEvent.keyDown(window, { key: "Escape" });
    expect(onClose).toHaveBeenCalledTimes(2);
  });

  it("نوافذ الفورم لا تغلق بالخلفية، وتطلب تأكيداً عند وجود تعديلات", () => {
    const onClose = vi.fn();
    render(
      <Modal open mode="form" dirty title="تعديل" onClose={onClose}>
        <input aria-label="الاسم" />
      </Modal>,
    );
    fireEvent.click(screen.getByTestId("modal-backdrop"));
    expect(onClose).not.toHaveBeenCalled();

    fireEvent.keyDown(window, { key: "Escape" });
    const confirm = screen.getByTestId("modal-unsaved-confirm");
    expect(confirm).toBeTruthy();
    expect(onClose).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "متابعة التحرير" }));
    expect(screen.queryByTestId("modal-unsaved-confirm")).toBeNull();
    fireEvent.keyDown(window, { key: "Escape" });
    fireEvent.click(screen.getByRole("button", { name: "إغلاق دون حفظ" }));
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});

describe("قائمة الإجراءات المشتركة", () => {
  it("تغلق خارجياً وبـ Esc وعند التمرير، ولا تُبقي قائمتين مفتوحتين", () => {
    const first = vi.fn();
    const second = vi.fn();
    render(
      <>
        <ActionMenu label="خيارات الأولى" items={[{ label: "تفاصيل", onSelect: first }]} />
        <ActionMenu label="خيارات الثانية" items={[{ label: "تعديل", onSelect: second }]} />
      </>,
    );
    fireEvent.click(screen.getByRole("button", { name: "خيارات الأولى" }));
    expect(screen.getByRole("menu", { name: "خيارات الأولى" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "خيارات الثانية" }));
    expect(screen.queryByRole("menu", { name: "خيارات الأولى" })).toBeNull();
    const menu = screen.getByRole("menu", { name: "خيارات الثانية" });
    expect(menu.parentElement).toBe(document.body);

    fireEvent.pointerDown(document.body);
    expect(screen.queryByRole("menu")).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "خيارات الثانية" }));
    fireEvent.keyDown(window, { key: "Escape" });
    expect(screen.queryByRole("menu")).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "خيارات الثانية" }));
    fireEvent.scroll(window);
    expect(screen.queryByRole("menu")).toBeNull();
  });

  it("تغلق عند اختيار عنصر وتنفّذ الإجراء", () => {
    const onSelect = vi.fn();
    render(<ActionMenu label="خيارات" items={[{ label: "حذف", onSelect }]} />);
    fireEvent.click(screen.getByRole("button", { name: "خيارات" }));
    fireEvent.click(screen.getByRole("menuitem", { name: "حذف" }));
    expect(onSelect).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole("menu")).toBeNull();
  });
});
