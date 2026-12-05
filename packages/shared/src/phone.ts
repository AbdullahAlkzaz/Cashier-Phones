import { parsePhoneNumberFromString } from "libphonenumber-js";

export type PhoneParseResult = {
  raw: string;
  cleaned: string;
  e164: string | null;
  whatsappNumber: string | null;
  tel: string | null;
  display: string;
  isValid: boolean;
};

const ARABIC_INDIC_MAP: Record<string, string> = {
  "٠": "0", "١": "1", "٢": "2", "٣": "3", "٤": "4",
  "٥": "5", "٦": "6", "٧": "7", "٨": "8", "٩": "9",
  "۰": "0", "۱": "1", "۲": "2", "۳": "3", "۴": "4",
  "۵": "5", "۶": "6", "۷": "7", "۸": "8", "۹": "9",
};

function normalizeDigits(value: string): string {
  return value.replace(/[\u0660-\u0669\u06F0-\u06F9]/g, (d) => ARABIC_INDIC_MAP[d] ?? d);
}

/** Cleans a phone number for parsing: trims, converts Arabic-Indic digits, removes spaces/dashes/parens. Keeps a single leading +. */
export function cleanPhoneInput(raw: string | null | undefined): string {
  const s = normalizeDigits((raw ?? "").trim());
  if (!s) return "";
  const plusIndex = s.indexOf("+");
  const digitIndex = s.search(/\d/);
  const hasPlus = plusIndex !== -1 && (digitIndex === -1 || plusIndex < digitIndex);
  // keep digits only; also handle 00 international prefix
  const digits = s.replace(/[^\d]/g, "");
  if (!digits) return "";
  if (!hasPlus && digits.startsWith("00")) {
    // 0020... -> +20...
    return `+${digits.slice(2)}`;
  }
  return hasPlus ? `+${digits}` : digits;
}

/**
 * Parses a phone number. Default country is EG so local Egyptian numbers (010..., 02...) are recognized.
 * Does NOT mutate stored data; use for validation/linking/display decisions.
 */
export function parsePhone(raw: string | null | undefined, defaultCountry: "EG" = "EG"): PhoneParseResult {
  const original = (raw ?? "").trim();
  if (!original) {
    return { raw: "", cleaned: "", e164: null, whatsappNumber: null, tel: null, display: "", isValid: false };
  }
  const cleaned = cleanPhoneInput(original);
  if (!cleaned) {
    return { raw: original, cleaned: "", e164: null, whatsappNumber: null, tel: null, display: original, isValid: false };
  }

  const candidates: Array<{ number: string; country?: "EG" }> = [];
  if (cleaned.startsWith("+")) {
    candidates.push({ number: cleaned });
  } else {
    // Egyptian local (starts with 0) or national digits.
    candidates.push({ number: cleaned, country: defaultCountry });
    // Also try as international if it starts with country code without +
    if (cleaned.startsWith("20") && cleaned.length >= 11) {
      candidates.push({ number: `+${cleaned}` });
    }
  }

  for (const c of candidates) {
    const parsed = parsePhoneNumberFromString(c.number, c.country);
    if (parsed && parsed.isValid()) {
      const e164 = parsed.number;
      return {
        raw: original,
        cleaned,
        e164,
        whatsappNumber: e164.replace(/^\+/, ""),
        tel: e164,
        display: original,
        isValid: true,
      };
    }
  }

  return { raw: original, cleaned, e164: null, whatsappNumber: null, tel: null, display: original, isValid: false };
}

export function buildWhatsAppUrl(raw: string | null | undefined, defaultCountry: "EG" = "EG"): string | null {
  const p = parsePhone(raw, defaultCountry);
  if (!p.isValid || !p.whatsappNumber) return null;
  return `https://wa.me/${p.whatsappNumber}`;
}

export function buildTelUrl(raw: string | null | undefined, defaultCountry: "EG" = "EG"): string | null {
  const p = parsePhone(raw, defaultCountry);
  if (!p.isValid || !p.tel) return null;
  return `tel:${p.tel}`;
}

export function isValidPhone(raw: string | null | undefined, defaultCountry: "EG" = "EG"): boolean {
  return parsePhone(raw, defaultCountry).isValid;
}
