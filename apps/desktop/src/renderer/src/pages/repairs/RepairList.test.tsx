// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { RepairList } from "./RepairList";
import { TicketProgress } from "./components";
import type { Panel, Row } from "./shared";

afterEach(cleanup);

const baseRow: Row = {
  id: 1,
  number: 7,
  customer_name: "أحمد",
  customer_phone: "01012345678",
  device_model: "A15",
  fault: "شاشة مكسورة",
  status: "received",
  estimated_price: null,
  final_price: null,
  received_at: "2026-11-28T10:00:00Z",
  deposits_paid: 0,
};

function renderList(
  rows: Row[],
  {
    canDeliver = false,
    canStart = false,
  }: {
    canDeliver?: boolean;
    canStart?: boolean;
  } = {},
) {
  const onOpen = vi.fn((row: Row, panel?: Exclude<Panel, null>) => {
    void row;
    void panel;
  });
  const onStart = vi.fn((row: Row) => {
    void row;
  });
  render(
    <RepairList
      status="all"
      onStatus={vi.fn()}
      search=""
      onSearch={vi.fn()}
      data={{ items: rows, total: rows.length, page: 1, page_size: 10 }}
      loading={false}
      error=""
      page={1}
      pages={1}
      onPage={vi.fn()}
      canSeeMoney
      canDeliver={canDeliver}
      canStart={canStart}
      onOpen={onOpen}
      onStart={onStart}
    />,
  );
  return { onOpen, onStart };
}

describe("صف التذكرة: إجراء سريع حسب الحالة والدور", () => {
  it("الكاشير يسلّم جهازًا جاهزًا من الصف مباشرة", async () => {
    const user = userEvent.setup();
    const ready = { ...baseRow, status: "ready" as const };
    const { onOpen, onStart } = renderList([ready], { canDeliver: true });

    await user.click(screen.getByRole("button", { name: "تسليم" }));
    expect(onOpen).toHaveBeenCalledWith(ready, "deliver");
    expect(onStart).not.toHaveBeenCalled();
  });

  it("الفني يبدأ الصيانة من الصف، ولا يرى زر التسليم", async () => {
    const user = userEvent.setup();
    const { onOpen, onStart } = renderList([baseRow], { canStart: true });

    expect(screen.queryByRole("button", { name: "تسليم" })).toBeNull();
    await user.click(screen.getByRole("button", { name: "بدء الصيانة" }));
    expect(onStart).toHaveBeenCalledWith(baseRow);
    expect(onOpen).not.toHaveBeenCalled();
  });

  it("بدون صلاحية لا يظهر إجراء سريع، ويبقى زر فتح", () => {
    renderList([{ ...baseRow, status: "ready" }]);
    expect(screen.queryByRole("button", { name: "تسليم" })).toBeNull();
    expect(screen.queryByRole("button", { name: "بدء الصيانة" })).toBeNull();
    expect(screen.getByRole("button", { name: "فتح" })).toBeTruthy();
  });
});

describe("شريط تقدّم التذكرة", () => {
  it("يعلّم المرحلة الحالية فقط", () => {
    render(<TicketProgress status="in_progress" />);
    expect(screen.getByTestId("progress-in_progress").getAttribute("aria-current")).toBe("step");
    expect(screen.getByTestId("progress-received").getAttribute("aria-current")).toBeNull();
    expect(screen.getByTestId("progress-ready").getAttribute("aria-current")).toBeNull();
    expect(screen.getByTestId("progress-delivered").getAttribute("aria-current")).toBeNull();
  });

  it("التذكرة الملغاة تعرض تنبيهًا بدل المراحل", () => {
    render(<TicketProgress status="cancelled" />);
    expect(screen.getByRole("status").textContent).toContain("ملغاة");
    expect(screen.queryByTestId("progress-received")).toBeNull();
  });});
