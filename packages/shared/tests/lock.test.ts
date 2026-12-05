import { describe, expect, it } from "vitest";
import {
  checkLockPair,
  isValidLockPattern,
  lockPatternError,
  lockPatternPoints,
  resolveLockType,
} from "../src";
import { z } from "zod";

describe("repair lock pattern", () => {
  it("accepts 4 to 9 distinct dots written as 1-5-9-8", () => {
    expect(isValidLockPattern("1-5-9-8")).toBe(true);
    expect(isValidLockPattern("1-2-3-4-5-6-7-8-9")).toBe(true);
    expect(lockPatternPoints("1-5-9-8")).toEqual([1, 5, 9, 8]);
  });

  it("explains each rejection in Arabic", () => {
    expect(lockPatternError("")).toBe("ارسم النقش أو اكتب أرقامه");
    expect(lockPatternError("1598")).toBe("أرقام النقش من 1 إلى 9 مفصولة بـ -");
    expect(lockPatternError("0-1-2-3")).toBe("أرقام النقش من 1 إلى 9 مفصولة بـ -");
    expect(lockPatternError("1-2-3")).toBe("النقش لازم يكون من 4 نقط على الأقل");
    expect(lockPatternError("1-5-5-8")).toBe("لا يمكن تكرار نفس النقطة في النقش");
    expect(lockPatternError("1-2-3-4-5-6-7-8-9-1")).toBe("النقش لا يزيد عن 9 نقط");
  });

  it("keeps old clients working: a code alone means text, no code means none", () => {
    expect(resolveLockType(undefined, "1234")).toBe("text");
    expect(resolveLockType(undefined, null)).toBe("none");
    expect(resolveLockType("pattern", "1-5-9-8")).toBe("pattern");
  });

  it("rejects 'none' carrying a code at the schema boundary", () => {
    const schema = z
      .object({ lock_type: z.enum(["none", "text", "pattern"]), lock_code: z.string().optional() })
      .superRefine(checkLockPair);
    expect(schema.safeParse({ lock_type: "none" }).success).toBe(true);
    const bad = schema.safeParse({ lock_type: "none", lock_code: "1234" });
    expect(bad.success).toBe(false);
    expect(bad.error?.issues[0]?.message).toBe("امسح الكود أو اختر نوع القفل");
  });
});
