import { describe, expect, it } from "vitest";
import { formatDateTime } from "./shared";

/** The same Intl call the app uses for Cairo display, as the expected value. */
function cairo(iso: string): string {
  return new Intl.DateTimeFormat("en-GB", {
    timeZone: "Africa/Cairo",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).format(new Date(iso));
}

describe("formatDateTime (accounts shared)", () => {
  it("converts the stored UTC datetime to Africa/Cairo display", () => {
    expect(formatDateTime("2026-11-22 06:40:00")).toBe(
      cairo("2026-11-22T06:40:00Z"),
    );
  });

  it("shows the Cairo time past UTC midnight", () => {
    expect(formatDateTime("2026-11-22 00:30:00")).toBe(
      cairo("2026-11-22T00:30:00Z"),
    );
  });

  it("returns the input unchanged when it cannot be parsed", () => {
    expect(formatDateTime("")).toBe("");
    expect(formatDateTime("nonsense")).toBe("nonsense");
  });
});
