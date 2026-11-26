import { describe, expect, it } from "vitest";
import { labelJob, labelSpec } from "../src/services/print/tspl.js";
import { renderSticker } from "../src/services/print/stickerRenderer.js";

const W = 240;
const H = 320;

function job(settings: Record<string, string | undefined>, copies = 1) {
  const spec = labelSpec(settings);
  const { bitmap } = renderSticker({ number: 1, fault: "عطل" }, W, H);
  return { spec, buf: labelJob(bitmap, spec, copies).toString("latin1") };
}

describe("TSPL header", () => {
  it("contains SIZE/GAP/DENSITY/SPEED/DIRECTION/REFERENCE from settings and exactly one PRINT 1,1", () => {
    const { buf } = job({
      label_width_mm: "30",
      label_height_mm: "40",
      label_gap_mm: "2",
      label_density: "7",
      label_speed: "3",
      label_direction: "1",
      label_offset_x: "-12",
      label_offset_y: "9",
    });
    expect(buf).toContain("SIZE 30 mm,40 mm\r\n");
    expect(buf).toContain("GAP 2 mm,0 mm\r\n");
    expect(buf).toContain("DENSITY 7\r\n");
    expect(buf).toContain("SPEED 3\r\n");
    expect(buf).toContain("DIRECTION 1\r\n");
    expect(buf).toContain("REFERENCE -12,9\r\n");
    expect(buf).toContain("CLS\r\n");
    expect(buf).toContain("BITMAP 0,0,30,320,0,");
    expect(buf.endsWith("\r\nPRINT 1,1\r\n")).toBe(true);
    expect(buf.match(/PRINT /g)).toHaveLength(1);
  });

  it("defaults DENSITY 8 SPEED 4 DIRECTION 0 REFERENCE 0,0; one PRINT regardless of copies", () => {
    const { buf } = job({}, 99);
    expect(buf).toContain("DENSITY 8\r\n");
    expect(buf).toContain("SPEED 4\r\n");
    expect(buf).toContain("DIRECTION 0\r\n");
    expect(buf).toContain("REFERENCE 0,0\r\n");
    expect(buf.match(/PRINT 1,1/g)).toHaveLength(1);
    expect(buf.match(/PRINT /g)).toHaveLength(1);
  });

  it("reads label_density/label_speed/label_direction/label_offset_* from settings", () => {
    const spec = labelSpec({
      label_density: "10",
      label_speed: "5",
      label_direction: "1",
      label_offset_x: "-80",
      label_offset_y: "80",
    });
    expect(spec).toMatchObject({ density: 10, speed: 5, direction: 1, offsetX: -80, offsetY: 80 });
  });
});
