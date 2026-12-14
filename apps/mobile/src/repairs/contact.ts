/** Phone links for a repair ticket. Egyptian mobile numbers are sent to WhatsApp in international form. */

function latinDigits(value: string): string {
  return value.replace(/[٠-٩]/g, (digit) => String("٠١٢٣٤٥٦٧٨٩".indexOf(digit)));
}

/** Digits only (Arabic-Indic digits accepted); null when there are too few to be a phone number. */
export function phoneDigits(phone: string): string | null {
  const digits = latinDigits(phone).replace(/\D/g, "");
  return digits.length >= 8 ? digits : null;
}

export function telUrl(phone: string): string | null {
  const digits = phoneDigits(phone);
  return digits ? `tel:${digits}` : null;
}

/** 01012345678 -> 201012345678; 0020… and +20… are kept; any other number is used as typed. */
export function whatsappUrl(phone: string): string | null {
  let digits = phoneDigits(phone);
  if (!digits) return null;
  if (digits.startsWith("00")) digits = digits.slice(2);
  else if (digits.startsWith("0")) digits = `20${digits.slice(1)}`;
  return `https://wa.me/${digits}`;
}
