import { describe, expect, it } from "vitest";
import { createHoldCounter } from "../src/navigation/tabBarHolds";

describe("tab bar holds", () => {
  it("hides while at least one screen holds it", () => {
    const seen: number[] = [];
    const counter = createHoldCounter((count) => seen.push(count));
    const releaseForm = counter.hold();
    const releaseSheet = counter.hold();
    releaseForm();
    expect(seen).toEqual([1, 2, 1]);
    releaseSheet();
    expect(seen.at(-1)).toBe(0);
  });

  it("ignores a second release of the same hold", () => {
    const seen: number[] = [];
    const counter = createHoldCounter((count) => seen.push(count));
    const release = counter.hold();
    release();
    release();
    expect(seen).toEqual([1, 0]);
  });
});
