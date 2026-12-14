import { describe, expect, it } from "vitest";
import {
  cashCountTotalLegacy,
  cashCountTotalV2,
  denominationLineTotal,
  parseCashCountStored,
} from "./cashCount";

describe("cashCount v2", () => {
  it("computes pack + fraction total in piasters (including 0.50 and 0.25)", () => {
    expect(denominationLineTotal(20000, { packs: 1, loose: 2 })).toBe(102 * 20000);
    expect(denominationLineTotal(50, { packs: 1, loose: 3 })).toBe(103 * 50);
    expect(denominationLineTotal(25, { packs: 0, loose: 4 })).toBe(100);

    const total = cashCountTotalV2({
      v: 2,
      counts: {
        "20000": { packs: 0, loose: 1 }, // 200 EGP
        "100": { packs: 0, loose: 3 },   // 3 EGP
        "50": { packs: 1, loose: 0 },    // 100 * 0.50 = 50 EGP
        "25": { packs: 0, loose: 2 },    // 0.50 EGP
      },
    });
    expect(total).toBe(20000 + 300 + 5000 + 50);
  });
});

describe("cashCount legacy", () => {
  it("reads legacy pound keys and loose piasters", () => {
    const total = cashCountTotalLegacy({ "200": 1, "100": 2, "50": 1, loose: 75 });
    // 200 + 200 + 50 pounds = 45000 piasters + 75 piasters
    expect(total).toBe(45075);
  });

  it("distinguishes key 100/50 in v2 (piasters) vs legacy (pounds)", () => {
    const legacy = parseCashCountStored({ "100": 2, "50": 1 });
    expect(legacy && !("v" in legacy)).toBe(true);
    // legacy keys are pounds: 100 EGP * 2 + 50 EGP * 1 = 25000 piasters
    expect(legacy ? cashCountTotalLegacy(legacy as Record<string, number>) : null).toBe(100 * 100 * 2 + 50 * 100 * 1);

    const v2 = parseCashCountStored({ v: 2, counts: { "100": { packs: 0, loose: 2 }, "50": { packs: 0, loose: 1 } } });
    expect(v2 && "v" in v2 && v2.v === 2).toBe(true);
    // v2 keys are piasters: 100p * 2 + 50p * 1 = 250 piasters
    expect(v2 ? cashCountTotalV2(v2 as { v: 2; counts: Record<string, { packs: number; loose: number }> }) : null).toBe(100 * 2 + 50 * 1);
  });
});
