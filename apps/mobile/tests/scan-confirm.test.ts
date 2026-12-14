import { describe, expect, it } from "vitest";
import { isValidImei } from "@cashier/shared";
import {
  SCAN_HOLD_MS,
  heldScanView,
  holdScan,
} from "../src/components/scanConfirm";
import { normalizeCode } from "../src/sales/scanMatch";

const IMEI = "490154203237518";
const IMEI_2 = "356938035643809";
const NOT_IMEI = "351234567890123";

function read(raw: string, now: number) {
  return holdScan(raw, now, normalizeCode);
}

describe("scan confirm hold", () => {
  it("ignores a read that normalises to nothing", () => {
    expect(read("   ", 1000)).toBeNull();
  });

  it("turns Arabic digits into Latin ones before showing them", () => {
    const held = read("٤٩٠١٥٤٢٠٣٢٣٧٥١٨", 1000);
    expect(held?.code).toBe(IMEI);
  });

  it("enables adding a valid IMEI", () => {
    const view = heldScanView(read(IMEI, 1000), 1000, isValidImei);
    expect(view).toEqual({ code: IMEI, valid: true, canConfirm: true });
  });

  it("shows an invalid code greyed out with the add button disabled", () => {
    const view = heldScanView(read(NOT_IMEI, 1000), 1000, isValidImei);
    expect(view.code).toBe(NOT_IMEI);
    expect(view.valid).toBe(false);
    expect(view.canConfirm).toBe(false);
  });

  it("drops a code older than the hold window", () => {
    const view = heldScanView(read(IMEI, 1000), 1000 + SCAN_HOLD_MS, isValidImei);
    expect(view).toEqual({ code: "", valid: false, canConfirm: false });
  });

  it("keeps the newest code when the camera reads again", () => {
    const first = read(NOT_IMEI, 1000);
    const second = read(IMEI_2, 1100);

    expect(heldScanView(first, 1190, isValidImei).code).toBe(NOT_IMEI);
    const view = heldScanView(second, 1190, isValidImei);
    expect(view.code).toBe(IMEI_2);
    expect(view.canConfirm).toBe(true);
  });
});
