/** Translates common Zod 4 messages to Arabic. Custom/unknown messages pass through unchanged. */
export function arabicZodMessage(message: string): string {
  const T: Array<[RegExp | string, string | ((m: RegExpMatchArray) => string)]> = [
    [/^Too small: expected string to have >=(\d+) characters$/, (m) => `يجب أن يكون ${m[1]} حروف على الأقل`],
    [/^Too big: expected string to have <=(\d+) characters$/, (m) => `يجب ألا يتجاوز ${m[1]} حروف`],
    [/^Too small: expected number to be >=(\d+)$/, (m) => `يجب أن يكون ${m[1]} أو أكثر`],
    [/^Too big: expected number to be <=(\d+)$/, (m) => `يجب أن يكون ${m[1]} أو أقل`],
    [/^Too small: expected array to have >=(\d+) items$/, (m) => `يجب أن يكون ${m[1]} عناصر على الأقل`],
    [/^Too big: expected array to have <=(\d+) items$/, (m) => `يجب ألا يتجاوز ${m[1]} عناصر`],
    [/^Invalid string: must match pattern .+$/, "تنسيق غير صحيح"],
    ["Invalid email address", "البريد الإلكتروني غير صحيح"],
    [/^Invalid option: expected one of .+$/, "القيمة غير صحيحة"],
    [/^Invalid input: expected .+, received undefined$/, "مطلوب"],
    [/^Invalid input: expected .+, received null$/, "مطلوب"],
    [/^Invalid input: expected integer.*$/, "رقم غير صحيح"],
    [/^Invalid input: expected .+$/, "القيمة غير صحيحة"],
  ];
  for (const [pattern, out] of T) {
    if (typeof pattern === "string") {
      if (message === pattern) return typeof out === "string" ? out : "";
      continue;
    }
    const m = message.match(pattern);
    if (m) return typeof out === "string" ? out : out(m);
  }
  return message;
}
