import { describe, expect, it } from "vitest";
import {
  cairoHour,
  cairoToday,
  changePercent,
  compactAmount,
  fillDaily,
  greetingKey,
  periodFor,
  previousRange,
} from "./dashboardMath";

describe("dashboard period math", () => {
  it("builds today, week and month-to-date ranges", () => {
    expect(periodFor("today", "2026-12-05")).toEqual({ from: "2026-12-05", to: "2026-12-05" });
    expect(periodFor("week", "2026-12-05")).toEqual({ from: "2026-11-29", to: "2026-12-05" });
    expect(periodFor("month", "2026-12-05")).toEqual({ from: "2026-12-01", to: "2026-12-05" });
  });

  it("builds the previous calendar month, also across a year", () => {
    expect(periodFor("prevMonth", "2026-12-05")).toEqual({ from: "2026-11-01", to: "2026-11-30" });
    expect(periodFor("prevMonth", "2026-01-15")).toEqual({ from: "2025-12-01", to: "2025-12-31" });
  });

  it("builds the previous period of the same length", () => {
    expect(previousRange("2026-12-01", "2026-12-05")).toEqual({ from: "2026-11-26", to: "2026-11-30" });
    expect(previousRange("2026-11-01", "2026-11-30")).toEqual({ from: "2026-10-02", to: "2026-10-31" });
  });

  it("fills missing days with zero and sums duplicates", () => {
    const rows = [
      { date: "2026-12-02", value: 5 },
      { date: "2026-12-02", value: 2 },
    ];
    expect(fillDaily(rows, "2026-12-01", "2026-12-03")).toEqual([
      { date: "2026-12-01", value: 0 },
      { date: "2026-12-02", value: 7 },
      { date: "2026-12-03", value: 0 },
    ]);
  });
});

describe("dashboard number helpers", () => {
  it("computes percent change with one decimal and no baseline", () => {
    expect(changePercent(150, 100)).toBe(50);
    expect(changePercent(50, 100)).toBe(-50);
    expect(changePercent(0, 100)).toBe(-100);
    expect(changePercent(1, 3)).toBe(-66.7);
    expect(changePercent(10, 0)).toBeNull();
  });

  it("shortens axis amounts", () => {
    expect(compactAmount(0)).toBe("0");
    expect(compactAmount(99_900)).toBe("999");
    expect(compactAmount(100_000)).toBe("1ك");
    expect(compactAmount(150_000)).toBe("1.5ك");
    expect(compactAmount(-150_000)).toBe("-1.5ك");
    expect(compactAmount(250_000_000)).toBe("2.5م");
  });

  it("picks the greeting by Cairo hour", () => {
    expect(greetingKey(5)).toBe("greetingMorning");
    expect(greetingKey(11)).toBe("greetingMorning");
    expect(greetingKey(12)).toBe("greetingEvening");
    expect(greetingKey(23)).toBe("greetingEvening");
  });

  it("reads the Cairo hour and date, also around midnight", () => {
    expect(cairoHour(new Date("2026-12-05T08:30:00Z"))).toBe(10);
    expect(cairoHour(new Date("2026-12-04T22:30:00Z"))).toBe(0);
    expect(cairoToday(new Date("2026-12-04T22:30:00Z"))).toBe("2026-12-05");
    expect(cairoToday(new Date("2026-12-04T21:30:00Z"))).toBe("2026-12-04");
  });
});
