import { describe, expect, it } from "vitest";
import {
  WORKSHOP_SECTIONS,
  repairActionAllowed,
  technicianDisplayName,
} from "../src/repairs/logic";

describe("workshop sections", () => {
  it("has the three workshop statuses in order", () => {
    expect(WORKSHOP_SECTIONS.map((s) => s.key)).toEqual(["received", "in_progress", "ready"]);
  });
});

describe("repairActionAllowed", () => {
  it("shows action only when server explicitly returns true", () => {
    expect(repairActionAllowed({ actions: { start: true } }, "start")).toBe(true);
    expect(repairActionAllowed({ actions: { start: false } }, "start")).toBe(false);
  });

  it("hides action when field is missing or actions missing", () => {
    expect(repairActionAllowed({}, "finish")).toBe(false);
    expect(repairActionAllowed({ actions: {} }, "finish")).toBe(false);
    expect(repairActionAllowed({ actions: undefined }, "finish")).toBe(false);
  });

  it("reads each action key independently", () => {
    const row = { actions: { start: false, finish: true, add_part: true, edit: false } };
    expect(repairActionAllowed(row, "start")).toBe(false);
    expect(repairActionAllowed(row, "finish")).toBe(true);
    expect(repairActionAllowed(row, "add_part")).toBe(true);
    expect(repairActionAllowed(row, "edit")).toBe(false);
  });
});

describe("technicianDisplayName", () => {
  it("returns trimmed name when present", () => {
    expect(technicianDisplayName({ technician_name: "  أحمد  " })).toBe("أحمد");
  });

  it("returns null when missing or blank", () => {
    expect(technicianDisplayName({})).toBeNull();
    expect(technicianDisplayName({ technician_name: null })).toBeNull();
    expect(technicianDisplayName({ technician_name: "   " })).toBeNull();
  });
});
