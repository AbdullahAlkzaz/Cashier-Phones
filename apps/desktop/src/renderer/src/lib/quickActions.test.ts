import { afterEach, describe, expect, it } from "vitest";
import { clearQuickAction, peekQuickAction, requestQuickAction } from "./quickActions";

afterEach(() => {
  clearQuickAction("sale");
  clearQuickAction("repair");
});

describe("quick actions", () => {
  it("is honoured for the requested action only, within the time window", () => {
    requestQuickAction("sale", 1000);
    expect(peekQuickAction("sale", 1000)).toBe(true);
    expect(peekQuickAction("sale", 5999)).toBe(true);
    expect(peekQuickAction("sale", 6001)).toBe(false);
    expect(peekQuickAction("repair", 1000)).toBe(false);
  });

  it("is cleared only by the matching action", () => {
    requestQuickAction("sale", 1000);
    clearQuickAction("repair");
    expect(peekQuickAction("sale", 1000)).toBe(true);
    clearQuickAction("sale");
    expect(peekQuickAction("sale", 1000)).toBe(false);
  });

  it("a newer request replaces the older one", () => {
    requestQuickAction("sale", 1000);
    requestQuickAction("repair", 1000);
    expect(peekQuickAction("sale", 1000)).toBe(false);
    expect(peekQuickAction("repair", 1000)).toBe(true);
  });
});
