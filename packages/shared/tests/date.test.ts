import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cairoDate } from "../src";

describe("cairoDate", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("returns the Cairo winter date when UTC is still on the previous day (2026-12-04T23:30Z)", () => {
    vi.setSystemTime(new Date("2026-12-04T23:30:00Z"));
    expect(cairoDate()).toBe("2026-12-05");
  });

  it("returns the Cairo summer date when UTC is still on the previous day (2026-07-14T21:30Z)", () => {
    vi.setSystemTime(new Date("2026-07-14T21:30:00Z"));
    expect(cairoDate()).toBe("2026-07-15");
  });

  it("keeps the same date when UTC and Cairo agree", () => {
    vi.setSystemTime(new Date("2026-12-05T10:00:00Z"));
    expect(cairoDate()).toBe("2026-12-05");
  });

  it("does not depend on the en-CA locale pattern", () => {
    // formatToParts extracts year/month/day explicitly; the output is always YYYY-MM-DD.
    expect(cairoDate(new Date("2026-01-02T00:00:00Z"))).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  });
});
