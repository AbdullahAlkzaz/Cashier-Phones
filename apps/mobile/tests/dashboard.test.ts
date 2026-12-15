import { describe, expect, it } from "vitest";
import {
  addDays,
  averageDaily,
  compactPiastersLabel,
  searchResultNavigationTarget,
  buildDailySalesBars,
  cairoToday,
  changePercent,
  comparisonLabel,
  daysBetween,
  fillDaily,
  periodFor,
  previousRange,
} from "../src/screens/dashboardLogic";

describe("dashboardLogic", () => {
  it("computes Cairo today across UTC midnight boundaries", () => {
    // Cairo is UTC+2 in January: 22:30Z is already next day in Cairo.
    expect(cairoToday(new Date("2026-01-01T22:30:00Z"))).toBe("2026-01-02");
    // 21:30Z is still the same Cairo day.
    expect(cairoToday(new Date("2026-01-01T21:30:00Z"))).toBe("2026-01-01");
    // Summer (UTC+3): 21:30Z becomes next day in Cairo.
    expect(cairoToday(new Date("2026-06-15T21:30:00Z"))).toBe("2026-06-16");
  });

  it("builds period boundaries in Cairo calendar (week/month/prev month)", () => {
    expect(periodFor("today", "2026-12-15")).toEqual({ from: "2026-12-15", to: "2026-12-15" });
    expect(periodFor("week", "2026-12-15")).toEqual({ from: "2026-12-09", to: "2026-12-15" });
    expect(periodFor("month", "2026-12-15")).toEqual({ from: "2026-12-01", to: "2026-12-15" });
    expect(periodFor("prevMonth", "2026-12-15")).toEqual({ from: "2026-11-01", to: "2026-11-30" });
  });

  it("handles month boundaries and leap year", () => {
    expect(periodFor("prevMonth", "2026-03-10")).toEqual({ from: "2026-02-01", to: "2026-02-28" });
    expect(periodFor("prevMonth", "2024-03-10")).toEqual({ from: "2024-02-01", to: "2024-02-29" });
    expect(daysBetween("2024-02-01", "2024-02-29")).toBe(29);
    expect(addDays("2024-02-28", 1)).toBe("2024-02-29");
  });

  it("computes previous range with same length", () => {
    expect(previousRange("2026-12-01", "2026-12-15")).toEqual({ from: "2026-11-16", to: "2026-11-30" });
    expect(previousRange("2026-12-15", "2026-12-15")).toEqual({ from: "2026-12-14", to: "2026-12-14" });
    expect(daysBetween("2026-11-16", "2026-11-30")).toBe(daysBetween("2026-12-01", "2026-12-15"));
  });

  it("computes change percent with null on zero/negative baseline", () => {
    expect(changePercent(120, 100)).toBe(20);
    expect(changePercent(80, 100)).toBe(-20);
    expect(changePercent(100, 0)).toBeNull();
    expect(changePercent(0, 0)).toBeNull();
    expect(changePercent(50, -10)).toBeNull();
  });

  it("formats Arabic comparison label", () => {
    expect(comparisonLabel({ from: "2026-10-17", to: "2026-10-31" })).toBe(
      "مقارنة بـ 17 أكتوبر ← 31 أكتوبر",
    );
  });

  it("fills missing days with zero and keeps known values", () => {
    const filled = fillDaily(
      [
        { date: "2026-12-02", value: 500 },
        { date: "2026-12-01", value: 100 },
      ],
      "2026-12-01",
      "2026-12-03",
    );
    expect(filled).toEqual([
      { date: "2026-12-01", value: 100 },
      { date: "2026-12-02", value: 500 },
      { date: "2026-12-03", value: 0 },
    ]);
  });

  it("builds daily sales bars with relative heights and no divide-by-zero", () => {
    const out = buildDailySalesBars(
      [
        { date: "2026-12-01", value: 0 },
        { date: "2026-12-02", value: 200 },
        { date: "2026-12-03", value: 100 },
      ],
      "2026-12-01",
      "2026-12-03",
    );
    expect(out.maxValue).toBe(200);
    expect(out.allZero).toBe(false);
    expect(out.top).toBe(300);
    expect(out.bars.map((b) => b.heightPct)).toEqual([0, 67, 33]);
    expect(out.bars.map((b) => b.label)).toEqual(["1", "2", "3"]);
    expect(out.average).toBe(100);
  });

  it("handles all-zero days and single-day ranges", () => {
    const zeros = buildDailySalesBars([], "2026-12-01", "2026-12-03");
    expect(zeros.allZero).toBe(true);
    expect(zeros.bars.every((b) => b.heightPct === 0)).toBe(true);
    expect(zeros.average).toBe(0);

    const one = buildDailySalesBars([{ date: "2026-12-05", value: 900 }], "2026-12-05", "2026-12-05");
    expect(one.bars).toHaveLength(1);
    expect(one.top).toBe(1500);
    expect(one.bars[0]).toMatchObject({ key: "2026-12-05", value: 900, heightPct: 60, label: "5" });
  });

  it("reduces labels for long months while keeping all bars", () => {
    const { bars } = buildDailySalesBars([], "2026-12-01", "2026-12-31");
    expect(bars).toHaveLength(31);
    const labels = bars.map((b) => b.label).filter(Boolean);
    expect(labels[0]).toBe("1");
    expect(labels).toContain("31");
    // 31 days should not label every day (keeps 360px readable)
    expect(labels.length).toBeLessThan(31);
    expect(labels.length).toBeGreaterThan(5);
  });

  it("computes average daily as integer piasters", () => {
    expect(averageDaily(900, "2026-12-01", "2026-12-03")).toBe(300);
    expect(averageDaily(100, "2026-12-01", "2026-12-03")).toBe(33);
    expect(averageDaily(100, "2026-12-01", "2026-11-30")).toBe(0);
  });

  it("builds nice chart ticks and compact piaster labels", () => {
    const out = buildDailySalesBars([{ date: "2026-12-01", value: 600000 }], "2026-12-01", "2026-12-01");
    expect(out.top).toBe(600000);
    expect(out.ticks).toEqual([0, 200000, 400000, 600000]);
    // 200000 piasters = 2000 EGP => 2k
    expect(out.ticks.map((t) => (t === 0 ? "0" : compactPiastersLabel(t)))).toEqual(["0", "2k", "4k", "6k"]);
  });

  it("maps search results to detail targets (unknown/phone => null)", () => {
    expect(searchResultNavigationTarget({ type: "sale", id: 10 })).toEqual({ route: "sales", kind: "sale", id: 10 });
    expect(searchResultNavigationTarget({ type: "repair", id: 7 })).toEqual({ route: "repairs", kind: "repair", id: 7 });
    expect(searchResultNavigationTarget({ type: "purchase", id: 3 })).toEqual({ route: "purchases", kind: "purchase", id: 3 });
    expect(searchResultNavigationTarget({ type: "product", id: 5 })).toEqual({ route: "inventory", kind: "product", id: 5 });
    expect(searchResultNavigationTarget({ type: "phone", id: 2 })).toBeNull();
    expect(searchResultNavigationTarget({ type: "customer", id: 1 })).toBeNull();
    expect(searchResultNavigationTarget({ type: "supplier", id: 1 })).toBeNull();
    expect(searchResultNavigationTarget({ type: "unknown", id: 1 })).toBeNull();
    expect(searchResultNavigationTarget({ type: "sale", id: 0 })).toBeNull();
  });
});
