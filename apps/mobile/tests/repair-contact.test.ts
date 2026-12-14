import { describe, expect, it } from "vitest";
import { phoneDigits, telUrl, whatsappUrl } from "../src/repairs/contact";

describe("repair contact links", () => {
  it("keeps digits only and reads Arabic-Indic digits", () => {
    expect(phoneDigits("0128 287-788908")).toBe("01282877889" + "08");
    expect(phoneDigits("٠١٢٨٧٧٨٨٩٠٨")).toBe("01287788908");
  });

  it("rejects a number that is too short", () => {
    expect(phoneDigits("123")).toBeNull();
    expect(telUrl("")).toBeNull();
    expect(whatsappUrl("abc")).toBeNull();
  });

  it("builds a tel: link", () => {
    expect(telUrl("01287788908")).toBe("tel:01287788908");
  });

  it("sends an Egyptian mobile number to WhatsApp with the 20 prefix", () => {
    expect(whatsappUrl("01287788908")).toBe("https://wa.me/201287788908");
    expect(whatsappUrl("+20 128 778 8908")).toBe("https://wa.me/201287788908");
    expect(whatsappUrl("00201287788908")).toBe("https://wa.me/201287788908");
  });
});
