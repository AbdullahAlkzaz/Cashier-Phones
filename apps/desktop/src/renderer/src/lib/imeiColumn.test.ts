import { describe, expect, it } from "vitest";
import { showsImeiColumn } from "./imeiColumn";

describe("showsImeiColumn", () => {
  it("فاتورة بلا هواتف: لا تظهر العمود", () => {
    expect(
      showsImeiColumn([
        { phone_id: null },
        { phone_id: null },
      ]),
    ).toBe(false);
    expect(showsImeiColumn([])).toBe(false);
    expect(showsImeiColumn(null)).toBe(false);
    expect(showsImeiColumn(undefined)).toBe(false);
  });

  it("هواتف فقط: يظهر العمود", () => {
    expect(showsImeiColumn([{ phone_id: 5 }, { phone_id: 6 }])).toBe(true);
  });

  it("مختلطة (منتجات وهواتف): يظهر العمود", () => {
    expect(showsImeiColumn([{ phone_id: null }, { phone_id: 5 }])).toBe(true);
  });

  it("هاتف بدون IMEI (بيانات قديمة): يظهر العمود لأن phone_id مضبوط", () => {
    expect(showsImeiColumn([{ phone_id: 5 }])).toBe(true);
  });

  it("القاعدة على phone_id لا على قيمة IMEI", () => {
    // سطر منتج قد يحمل قيمة IMEI شاذة، لكنه ليس هاتفًا.
    expect(
      showsImeiColumn([{ phone_id: null, imei: "490154203237518" } as never]),
    ).toBe(false);
    // غياب phone_id أصلًا (رد قديم) لا يُظهر العمود.
    expect(showsImeiColumn([{}])).toBe(false);
    expect(showsImeiColumn([{ phone_id: undefined }])).toBe(false);
  });
});
