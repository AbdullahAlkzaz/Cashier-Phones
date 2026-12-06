import { describe, expect, it } from "vitest";
import { findExactBarcode, findExactImei, looksLikeCode, normalizeCode } from "../src/sales/scanMatch";

describe("looksLikeCode", () => {
  it("treats long digit strings as codes", () => {
    expect(looksLikeCode("6221031234567")).toBe(true);
    expect(looksLikeCode("٦٢٢١٠٣١٢٣٤٥٦٧")).toBe(true);
  });

  it("treats names and short numbers as searches", () => {
    expect(looksLikeCode("ايفون 13")).toBe(false);
    expect(looksLikeCode("12345")).toBe(false);
    expect(looksLikeCode("")).toBe(false);
  });
});

describe("findExactBarcode", () => {
  const items = [
    { id: 1, barcode: "6221031234567" },
    { id: 2, barcode: null },
    { id: 3 },
  ];

  it("matches only the identical barcode", () => {
    expect(findExactBarcode(items, "6221031234567")?.id).toBe(1);
    expect(findExactBarcode(items, " 6221031234567 ")?.id).toBe(1);
    expect(findExactBarcode(items, "622103123456")).toBeUndefined();
  });

  it("never matches an empty code", () => {
    expect(findExactBarcode(items, "")).toBeUndefined();
  });
});

describe("findExactImei", () => {
  const phones = [
    { id: 1, imei: "356938035643809", imei2: "356938035643817" },
    { id: 2, imei: "490154203237518", imei2: null },
  ];

  it("matches either IMEI", () => {
    expect(findExactImei(phones, "356938035643809")?.id).toBe(1);
    expect(findExactImei(phones, "356938035643817")?.id).toBe(1);
    expect(findExactImei(phones, "490154203237518")?.id).toBe(2);
  });

  it("does not match a partial IMEI", () => {
    expect(findExactImei(phones, "35693803")).toBeUndefined();
  });
});

describe("normalizeCode", () => {
  it("converts Arabic digits and trims", () => {
    expect(normalizeCode(" ١٢٣ ")).toBe("123");
  });
});
