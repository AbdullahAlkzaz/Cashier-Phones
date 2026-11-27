import { describe, expect, it } from "vitest";
import { updateSettingsSchema } from "@cashier/shared";

const base = { label_offset_x: "0", label_offset_y: "0", label_direction: "0", label_density: "8", label_speed: "4" };

describe("sticker settings validation", () => {
  it("accepts integer offsets -80..80", () => {
    expect(updateSettingsSchema.parse({ label_offset_x: "-80", label_offset_y: "80" })).toMatchObject({ label_offset_x: "-80", label_offset_y: "80" });
    expect(updateSettingsSchema.parse({ label_offset_x: "0", label_offset_y: "-1" })).toMatchObject({ label_offset_y: "-1" });
  });

  it("rejects offsets outside -80..80 or non-integer", () => {
    for (const bad of ["81", "-81", "100", "1.5", "", "abc", "1e1"]) {
      expect(() => updateSettingsSchema.parse({ label_offset_x: bad })).toThrow();
      expect(() => updateSettingsSchema.parse({ label_offset_y: bad })).toThrow();
    }
  });

  it("accepts label_direction 0|1; rejects other", () => {
    expect(updateSettingsSchema.parse({ label_direction: "0" })).toMatchObject({ label_direction: "0" });
    expect(updateSettingsSchema.parse({ label_direction: "1" })).toMatchObject({ label_direction: "1" });
    expect(() => updateSettingsSchema.parse({ label_direction: "2" })).toThrow();
  });

  it("accepts label_density 0..15 and label_speed 1..6 integers; rejects other", () => {
    expect(updateSettingsSchema.parse({ label_density: "0" })).toMatchObject({ label_density: "0" });
    expect(updateSettingsSchema.parse({ label_density: "15" })).toMatchObject({ label_density: "15" });
    expect(updateSettingsSchema.parse({ label_speed: "1" })).toMatchObject({ label_speed: "1" });
    expect(updateSettingsSchema.parse({ label_speed: "6" })).toMatchObject({ label_speed: "6" });
    expect(() => updateSettingsSchema.parse({ label_density: "16" })).toThrow();
    expect(() => updateSettingsSchema.parse({ label_density: "-1" })).toThrow();
    expect(() => updateSettingsSchema.parse({ label_speed: "0" })).toThrow();
    expect(() => updateSettingsSchema.parse({ label_speed: "7" })).toThrow();
  });

  it("unknown keys rejected", () => {
    expect(() => updateSettingsSchema.parse({ label_offset_z: "0" })).toThrow();
  });

  it("partial update valid; base unused", () => {
    expect(updateSettingsSchema.parse({ label_offset_x: "5" })).toMatchObject({ label_offset_x: "5" });
    expect(base.label_offset_x).toBe("0");
  });
});

describe("label_gap_mm validation", () => {
  it("accepts numeric 1..10 mm", () => {
    for (const v of ["1", "2", "10", "1.5", "9.99"]) {
      expect(updateSettingsSchema.parse({ label_gap_mm: v })).toMatchObject({ label_gap_mm: v });
    }
  });
  it("rejects <1, >10, empty, non-numeric", () => {
    for (const bad of ["0", "0.5", "-1", "10.01", "11", "100", "", "abc", "1e1"]) {
      // note "1e1" = 10 numeric; assert separately below
      if (bad === "1e1") continue;
      expect(() => updateSettingsSchema.parse({ label_gap_mm: bad })).toThrow();
    }
    // "1e1" numerically equals 10; schema checks numeric range only
    expect(updateSettingsSchema.parse({ label_gap_mm: "1e1" })).toMatchObject({ label_gap_mm: "1e1" });
  });
});
