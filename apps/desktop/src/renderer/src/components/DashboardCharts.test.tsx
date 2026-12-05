// @vitest-environment jsdom
// @vitest-environment jsdom
import { cleanup as cleanupDom } from "@testing-library/react";
import { afterEach as afterEachTest } from "vitest";
afterEachTest(cleanupDom);
import { afterEach, describe, expect, it } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { HighlightBarChart, MiniLineChart, ProgressRow } from "./DashboardCharts";

afterEach(cleanup);

const fmt = (v: number) => `${Math.round(v)} ج`;
const bars = [
  { label: "1", title: "2026-12-01", value: 100 },
  { label: "2", title: "2026-12-02", value: 300 },
  { label: "3", title: "2026-12-03", value: 200 },
];

describe("HighlightBarChart", () => {
  it("shows the empty state without bars", () => {
    render(
      <HighlightBarChart bars={[]} formatValue={fmt} averageLabel="المتوسط" ariaLabel="رسم" emptyText="فاضي" />,
    );
    expect(screen.getByTestId("chart-empty")).toBeTruthy();
  });

  it("shows a tooltip with the date and amount on hover", () => {
    render(
      <HighlightBarChart bars={bars} formatValue={fmt} averageLabel="المتوسط" ariaLabel="رسم" emptyText="فاضي" />,
    );
    expect(screen.queryByText("2026-12-02")).toBeNull();
    fireEvent.mouseEnter(screen.getByTestId("bar-1"));
    expect(screen.getByText("2026-12-02")).toBeTruthy();
    expect(screen.getByText("300 ج")).toBeTruthy();
    fireEvent.mouseLeave(screen.getByTestId("bar-1"));
    expect(screen.queryByText("2026-12-02")).toBeNull();
  });

  it("labels the dashed average line", () => {
    render(
      <HighlightBarChart bars={bars} formatValue={fmt} averageLabel="المتوسط" ariaLabel="رسم" emptyText="فاضي" />,
    );
    expect(screen.getByText("المتوسط 200 ج")).toBeTruthy();
  });
});

describe("MiniLineChart", () => {
  it("renders an accessible chart with date labels", () => {
    render(
      <MiniLineChart
        series={[{ id: "a", label: "a", values: [100, 200, 300], color: "#2F55D4" }]}
        labels={["1/12", "2/12", "3/12"]}
        ariaLabel="مقارنة"
        emptyText="فاضي"
      />,
    );
    expect(screen.getByRole("img", { name: "مقارنة" })).toBeTruthy();
    expect(screen.getByText("1/12")).toBeTruthy();
    expect(screen.getByText("3/12")).toBeTruthy();
  });

  it("shows the empty state with fewer than two points", () => {
    render(
      <MiniLineChart
        series={[{ id: "a", label: "a", values: [100], color: "#2F55D4" }]}
        labels={["1/12"]}
        ariaLabel="مقارنة"
        emptyText="فاضي"
      />,
    );
    expect(screen.getByTestId("chart-empty")).toBeTruthy();
  });
});

describe("ProgressRow", () => {
  it("exposes the value and fills the bar by its share", () => {
    render(<ProgressRow label="قيد العمل" value={2} total={8} />);
    const bar = screen.getByRole("progressbar");
    expect(bar.getAttribute("aria-valuenow")).toBe("2");
    expect(bar.getAttribute("aria-valuemax")).toBe("8");
    expect((bar.firstElementChild as HTMLElement).style.width).toBe("25%");
  });
});
