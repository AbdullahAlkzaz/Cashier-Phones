import { describe, expect, it } from "vitest";
import { buildTelUrl, buildWhatsAppUrl, cleanPhoneInput, isValidPhone, parsePhone } from "./phone";

describe("phone utils", () => {
  it("cleans spaces, dashes, parens and Arabic-Indic digits", () => {
    expect(cleanPhoneInput(" 010-1234 5678 ")).toBe("01012345678");
    expect(cleanPhoneInput("(+20) 10-1234-5678")).toBe("+201012345678");
    expect(cleanPhoneInput("٠١٠١٢٣٤٥٦٧٨")).toBe("01012345678");
    expect(cleanPhoneInput("00201012345678")).toBe("+201012345678");
  });

  it("parses Egyptian mobile numbers (010/011/012/015)", () => {
    for (const n of ["01012345678", "01112345678", "01212345678", "01512345678"]) {
      const p = parsePhone(n);
      expect(p.isValid).toBe(true);
      expect(p.e164).toBe(`+2${n}`);
      expect(p.whatsappNumber).toBe(`2${n}`);
      expect(buildWhatsAppUrl(n)).toBe(`https://wa.me/2${n}`);
    }
  });

  it("handles Egyptian number with leading zero correctly (no double country code)", () => {
    const p = parsePhone("01000000000");
    expect(p.e164).toBe("+201000000000");
    expect(p.whatsappNumber).toBe("201000000000");
  });

  it("parses international number starting with +", () => {
    const p = parsePhone("+966501234567");
    expect(p.isValid).toBe(true);
    expect(p.e164).toBe("+966501234567");
    expect(p.whatsappNumber).toBe("966501234567");
    expect(buildWhatsAppUrl("+966501234567")).toBe("https://wa.me/966501234567");
  });

  it("parses international number with 00 prefix", () => {
    const p = parsePhone("00966501234567");
    expect(p.isValid).toBe(true);
    expect(p.whatsappNumber).toBe("966501234567");
  });

  it("rejects invalid numbers", () => {
    expect(isValidPhone("123")).toBe(false);
    expect(isValidPhone("not a phone")).toBe(false);
    expect(isValidPhone("")).toBe(false);
    expect(isValidPhone(null)).toBe(false);
    expect(buildWhatsAppUrl("123")).toBeNull();
    expect(buildTelUrl("abc")).toBeNull();
  });

  it("builds tel url for valid numbers", () => {
    expect(buildTelUrl("01012345678")).toBe("tel:+201012345678");
  });

  it("keeps display as original trimmed input", () => {
    expect(parsePhone(" 010 1234 5678 ").display).toBe("010 1234 5678");
  });
});
