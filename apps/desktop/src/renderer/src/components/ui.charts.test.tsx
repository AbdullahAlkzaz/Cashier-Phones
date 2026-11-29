// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  BarChart,
  ChartCard,
  LineAreaChart,
  PeriodFilter,
  StatCard,
  type ChartSeries,
} from "./ui";

afterEach(cleanup);

describe("shared cards and charts", () => {
  it("StatCard shows a big number and follows the digit setting", () => {
    const view = render(<StatCard label="الرصيد" value={12} digits="western" />);
    expect(screen.getByText("الرصيد")).toBeTruthy();
    expect(screen.getByText("12")).toBeTruthy();
    view.rerender(<StatCard label="الرصيد" value={12} digits="arabic" />);
    expect(screen.getByText("١٢")).toBeTruthy();
  });

  it("PeriodFilter exposes week/month/all as a pressed-state group", () => {
    const onChange = vi.fn();
    render(<PeriodFilter value="all" onChange={onChange} />);
    const group = screen.getByRole("group", { name: "فلتر الفترة" });
    expect(group).toBeTruthy();
    expect(screen.getByRole("button", { name: "الكل" }).getAttribute("aria-pressed")).toBe("true");
    fireEvent.click(screen.getByRole("button", { name: "أسبوع" }));
    expect(onChange).toHaveBeenCalledWith("week");
    fireEvent.click(screen.getByRole("button", { name: "شهر" }));
    expect(onChange).toHaveBeenCalledWith("month");
  });

  it("ChartCard covers loading, error, empty and loaded states", () => {
    const onChange = vi.fn();
    const view = render(
      <ChartCard title="رحلة الأسعار" period="all" onPeriodChange={onChange} loading>
        <div>محتوى الرسم</div>
      </ChartCard>,
    );
    expect(screen.getByRole("status").textContent).toContain("جاري تحميل الرسم");

    view.rerender(
      <ChartCard title="رحلة الأسعار" period="all" onPeriodChange={onChange} error="تعذر التحميل">
        <div>محتوى الرسم</div>
      </ChartCard>,
    );
    expect(screen.getByRole("alert").textContent).toContain("تعذر التحميل");

    view.rerender(
      <ChartCard title="رحلة الأسعار" period="all" onPeriodChange={onChange} empty>
        <div>محتوى الرسم</div>
      </ChartCard>,
    );
    expect(screen.getByTestId("chart-empty")).toBeTruthy();

    view.rerender(
      <ChartCard title="رحلة الأسعار" period="all" onPeriodChange={onChange}>
        <div>محتوى الرسم</div>
      </ChartCard>,
    );
    expect(screen.getByText("محتوى الرسم")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "أسبوع" }));
    expect(onChange).toHaveBeenCalledWith("week");
  });

  it("LineAreaChart draws dashed series, endpoint dots, a readable axis and a hover tooltip", () => {
    const series: ChartSeries[] = [
      {
        id: "listed",
        label: "سعر البيع المعروض",
        points: [
          { t: Date.UTC(2024, 0, 1), v: 12000 },
          { t: Date.UTC(2024, 0, 8), v: 14000 },
        ],
      },
      {
        id: "actual",
        label: "سعر البيع الفعلي",
        points: [
          { t: Date.UTC(2024, 0, 2), v: 11000 },
          { t: Date.UTC(2024, 0, 9), v: 13000 },
        ],
        dash: "7 5",
      },
    ];
    const view = render(<LineAreaChart series={series} digits="western" />);
    expect(screen.getByRole("img", { name: "رسم خطي لـ 2 سلاسل" })).toBeTruthy();
    expect(view.container.querySelectorAll("path[stroke-dasharray='7 5']").length).toBeGreaterThan(0);
    expect(view.container.querySelectorAll("circle[r='5.5']")).toHaveLength(4);
    expect(view.container.querySelectorAll("text").length).toBeGreaterThanOrEqual(4);

    const hit = screen.getAllByTestId("chart-hit")[0]!;
    fireEvent.mouseEnter(hit);
    const tooltip = screen.getByTestId("chart-tooltip");
    expect(tooltip.textContent).toContain("سعر البيع المعروض");
    expect(tooltip.textContent).toContain("120\u00a0ج.م");
    fireEvent.mouseLeave(hit);
    expect(screen.queryByTestId("chart-tooltip")).toBeNull();
  });

  it("لا تحذير مفاتيح عند تطابق نقطتين، والـ tooltip يعرض كل السلاسل عند نفس التاريخ", () => {
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});
    const t = Date.UTC(2024, 0, 10);
    const duplicated: ChartSeries[] = [
      {
        id: "listed",
        label: "سعر البيع المعروض",
        points: [
          { t, v: 12000 },
          { t: t + 86400000, v: 13000 },
        ],
      },
      {
        id: "actual",
        label: "سعر البيع الفعلي",
        points: [
          { t, v: 12000 },
          { t: t + 86400000, v: 12500 },
        ],
      },
    ];

    const view = render(<LineAreaChart series={duplicated} digits="western" />);
    expect(screen.getAllByTestId("chart-hit")).toHaveLength(4);
    expect(errorSpy).not.toHaveBeenCalled();
    expect(warnSpy).not.toHaveBeenCalled();

    fireEvent.mouseEnter(screen.getAllByTestId("chart-hit")[0]!);
    const tooltip = screen.getByTestId("chart-tooltip");
    expect(tooltip.textContent).toContain("سعر البيع المعروض");
    expect(tooltip.textContent).toContain("سعر البيع الفعلي");
    expect(tooltip.querySelectorAll("text")).toHaveLength(4);
    expect(errorSpy).not.toHaveBeenCalled();
    expect(warnSpy).not.toHaveBeenCalled();

    view.unmount();
    errorSpy.mockRestore();
    warnSpy.mockRestore();
  });

  it("يستخدم محور الساعات في اليوم الواحد، وتواريخ بلا تكرار في الأيام المتعددة", () => {
    const sameDay = render(
      <LineAreaChart
        compact
        series={[
          {
            id: "cost",
            label: "سعر الشراء",
            points: [
              { t: Date.UTC(2024, 0, 1, 9), v: 1000 },
              { t: Date.UTC(2024, 0, 1, 11), v: 1200 },
            ],
          },
        ]}
      />,
    );
    const svg = sameDay.container.querySelector("svg")!;
    expect(svg.getAttribute("viewBox")).toBe("0 0 720 220");
    expect(svg.getAttribute("class")).toContain("w-full");
    const labels = [...sameDay.container.querySelectorAll("text")].map((n) => n.textContent ?? "");
    expect(labels.some((text) => /ص|م/.test(text))).toBe(true);
    expect(labels.some((text) => text.includes("يناير"))).toBe(false);
    sameDay.unmount();

    const manyDays = render(
      <LineAreaChart
        series={[
          {
            id: "cost",
            label: "سعر الشراء",
            points: [
              { t: Date.UTC(2024, 0, 1), v: 1000 },
              { t: Date.UTC(2024, 0, 8), v: 1200 },
              { t: Date.UTC(2024, 0, 15), v: 1400 },
            ],
          },
        ]}
      />,
    );
    const dateLabels = [...manyDays.container.querySelectorAll("text")]
      .map((n) => n.textContent ?? "")
      .filter((text) => text.includes("يناير"));
    expect(new Set(dateLabels).size).toBe(dateLabels.length);
    expect(dateLabels).toContain("1 يناير");
    expect(dateLabels).toContain("15 يناير");
  });

  it("LineAreaChart and BarChart explain an empty dataset", () => {
    const line = render(
      <LineAreaChart
        series={[{ id: "one", label: "نقطة واحدة", points: [{ t: 0, v: 1 }] }]}
      />,
    );
    expect(line.getByTestId("chart-empty").textContent).toContain("لا توجد بيانات كافية");
    line.unmount();

    const bars = render(<BarChart bars={[]} />);
    expect(bars.getByTestId("chart-empty")).toBeTruthy();
    bars.unmount();

    const drawn = render(<BarChart bars={[{ label: "أسبوع", value: 3 }]} digits="western" />);
    expect(drawn.container.querySelector("rect")).toBeTruthy();
    expect(screen.getByText("3")).toBeTruthy();
  });
});
