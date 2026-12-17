import { describe, expect, it } from "vitest";
import {
  buildShortageUpsertBody,
  nextShortageStatus,
  shortageStatusActionLabel,
} from "../src/inventory/shortageLogic";

describe("shortage saved logic", () => {
  it("builds upsert body with trimmed note and nullable supplier", () => {
    expect(
      buildShortageUpsertBody({ productId: 5, qtyNeeded: 3, supplierId: 10, note: "  عاجل  " }),
    ).toEqual({ product_id: 5, qty_needed: 3, supplier_id: 10, note: "عاجل" });

    expect(
      buildShortageUpsertBody({ productId: 5, qtyNeeded: 0, supplierId: null, note: "   " }),
    ).toEqual({ product_id: 5, qty_needed: 1, supplier_id: null, note: "" });
  });

  it("maps saved item status to next status and action label", () => {
    expect(nextShortageStatus("open")).toBe("ordered");
    expect(nextShortageStatus("ordered")).toBe("open");
    expect(shortageStatusActionLabel("open")).toBe("تم الطلب");
    expect(shortageStatusActionLabel("ordered")).toBe("إعادة فتح");
  });
});
