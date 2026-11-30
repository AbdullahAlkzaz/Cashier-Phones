import { describe, expect, it } from "vitest";
import {
  likePattern,
  normalizeSearchDigits,
  numericSearch,
} from "./search.js";

describe("search input normalization", () => {
  it("normalizes Arabic-Indic and extended Arabic digits", () => {
    expect(normalizeSearchDigits("١٢٣۴۵")).toBe("12345");
    expect(normalizeSearchDigits(" ٧ ")).toBe("7");
  });

  it("treats digit-only input as an exact document number", () => {
    expect(numericSearch("١٢٣")).toBe(123);
    expect(numericSearch("abc")).toBeUndefined();
    expect(numericSearch("")).toBeUndefined();
    expect(numericSearch("999999999999999999999999")).toBeUndefined();
  });

  it("escapes LIKE wildcards for text searches", () => {
    expect(likePattern("50%_\\x")).toBe("%50\\%\\_\\\\x%");
  });
});
