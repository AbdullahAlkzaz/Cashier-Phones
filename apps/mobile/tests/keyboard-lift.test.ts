import { describe, expect, it } from "vitest";
import { keyboardLift } from "../src/lib/keyboardLift";

describe("keyboardLift", () => {
  it("returns 0 when keyboard hidden", () => {
    expect(keyboardLift(0, 34, "ios")).toBe(0);
    expect(keyboardLift(-1, 0, "android")).toBe(0);
  });

  it("subtracts bottom inset on iOS", () => {
    expect(keyboardLift(300, 34, "ios")).toBe(266);
    expect(keyboardLift(34, 34, "ios")).toBe(0);
  });

  it("uses full height on Android", () => {
    expect(keyboardLift(300, 0, "android")).toBe(300);
    expect(keyboardLift(280, 24, "android")).toBe(280);
  });
});
