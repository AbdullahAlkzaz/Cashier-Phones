import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cairoDate } from "./cairoDate";

describe("cairoDate", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("returns the Cairo winter date at UTC night (2026-12-04T23:30Z => 2026-12-05)", () => {
    vi.setSystemTime(new Date("2026-12-04T23:30:00Z"));
    expect(cairoDate()).toBe("2026-12-05");
  });

  it("returns the Cairo summer date at UTC night (2026-07-14T21:30Z => 2026-07-15)", () => {
    vi.setSystemTime(new Date("2026-07-14T21:30:00Z"));
    expect(cairoDate()).toBe("2026-07-15");
  });

  it("keeps the same date when UTC and Cairo agree", () => {
    vi.setSystemTime(new Date("2026-12-05T10:00:00Z"));
    expect(cairoDate()).toBe("2026-12-05");
  });
});
