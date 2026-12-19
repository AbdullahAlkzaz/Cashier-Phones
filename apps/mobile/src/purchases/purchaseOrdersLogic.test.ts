import { describe, expect, it } from "vitest";
import {
  poLineStatus,
  poLineStatusCounts,
  poLineStatusLabel,
  poLineStatusTone,
} from "./purchaseOrdersLogic";

describe("poLineStatus", () => {
  it("returns none when nothing received (0 of N)", () => {
    expect(poLineStatus(5, 0)).toBe("none");
  });

  it("returns partial when some received (0 < received < ordered)", () => {
    expect(poLineStatus(5, 2)).toBe("partial");
    expect(poLineStatus(10, 1)).toBe("partial");
    expect(poLineStatus(3, 2)).toBe("partial");
  });

  it("returns done when fully received", () => {
    expect(poLineStatus(5, 5)).toBe("done");
    expect(poLineStatus(1, 1)).toBe("done");
  });

  it("returns done when received is greater than ordered", () => {
    expect(poLineStatus(5, 6)).toBe("done");
    expect(poLineStatus(1, 3)).toBe("done");
  });

  it("handles zero quantities (0 ordered, 0 received)", () => {
    expect(poLineStatus(0, 0)).toBe("done");
  });

  it("treats ordered 0 with received > 0 as done", () => {
    expect(poLineStatus(0, 2)).toBe("done");
  });

  it("normalizes fractional/negative inputs to safe integers", () => {
    expect(poLineStatus(5.9, 2.1)).toBe("partial");
    expect(poLineStatus(-1, 0)).toBe("done");
    expect(poLineStatus(5, -2)).toBe("none");
  });
});

describe("poLineStatusCounts", () => {
  it("counts each status for a mixed list", () => {
    expect(
      poLineStatusCounts([
        { qty_ordered: 5, qty_received: 5 }, // done
        { qty_ordered: 4, qty_received: 1 }, // partial
        { qty_ordered: 3, qty_received: 0 }, // none
        { qty_ordered: 2, qty_received: 4 }, // done (over)
        { qty_ordered: 1, qty_received: 0 }, // none
      ]),
    ).toEqual({ done: 2, partial: 1, none: 2 });
  });

  it("returns zeros for an empty list", () => {
    expect(poLineStatusCounts([])).toEqual({ done: 0, partial: 0, none: 0 });
  });

  it("handles all-done / all-partial / all-none lists", () => {
    expect(poLineStatusCounts([{ qty_ordered: 2, qty_received: 2 }])).toEqual({ done: 1, partial: 0, none: 0 });
    expect(poLineStatusCounts([{ qty_ordered: 2, qty_received: 1 }])).toEqual({ done: 0, partial: 1, none: 0 });
    expect(poLineStatusCounts([{ qty_ordered: 2, qty_received: 0 }])).toEqual({ done: 0, partial: 0, none: 1 });
  });

  it("keeps zero-quantity boundary in aggregation", () => {
    expect(poLineStatusCounts([{ qty_ordered: 0, qty_received: 0 }])).toEqual({ done: 1, partial: 0, none: 0 });
  });
});

describe("poLineStatusLabel", () => {
  it("returns تم for done regardless of order status", () => {
    expect(poLineStatusLabel("done", "open")).toBe("تم");
    expect(poLineStatusLabel("done", "converted")).toBe("تم");
    expect(poLineStatusLabel("done", "cancelled")).toBe("تم");
  });

  it("returns جزئي for partial regardless of order status", () => {
    expect(poLineStatusLabel("partial", "open")).toBe("جزئي");
    expect(poLineStatusLabel("partial", "converted")).toBe("جزئي");
    expect(poLineStatusLabel("partial", "cancelled")).toBe("جزئي");
  });

  it("returns لسه for none when order is open", () => {
    expect(poLineStatusLabel("none", "open")).toBe("لسه");
  });

  it("returns ما جاش for none when order is closed/converted", () => {
    expect(poLineStatusLabel("none", "converted")).toBe("ما جاش");
  });

  it("returns ما جاش for none when order is cancelled", () => {
    expect(poLineStatusLabel("none", "cancelled")).toBe("ما جاش");
  });
});

describe("poLineStatusTone", () => {
  it("returns available for done regardless of order status", () => {
    expect(poLineStatusTone("done", "open")).toBe("available");
    expect(poLineStatusTone("done", "converted")).toBe("available");
    expect(poLineStatusTone("done", "cancelled")).toBe("available");
  });

  it("returns low for partial regardless of order status", () => {
    expect(poLineStatusTone("partial", "open")).toBe("low");
    expect(poLineStatusTone("partial", "converted")).toBe("low");
    expect(poLineStatusTone("partial", "cancelled")).toBe("low");
  });

  it("returns in_progress for none when order is open (same as open order tone)", () => {
    expect(poLineStatusTone("none", "open")).toBe("in_progress");
  });

  it("returns out for none when order is closed/converted", () => {
    expect(poLineStatusTone("none", "converted")).toBe("out");
  });

  it("returns out for none when order is cancelled", () => {
    expect(poLineStatusTone("none", "cancelled")).toBe("out");
  });
});
