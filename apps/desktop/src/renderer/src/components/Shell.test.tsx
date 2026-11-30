import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { ar } from "../lib/ar";
import { PAGE_PERMISSIONS } from "./Shell";

const shell = readFileSync(
  resolve(process.cwd(), "src/renderer/src/components/Shell.tsx"),
  "utf8",
);

describe("القائمة الجانبية للعملاء", () => {
  it("تظهر في ترتيب القائمة وتستخدم صلاحية الصفحة", () => {
    expect(ar.nav.customers).toBe("العملاء");
    expect(PAGE_PERMISSIONS.customers).toBe("page.customers");
    expect(shell).toContain('"customers"');
    expect(shell).toContain("customers: Users");
    expect(shell).toContain('customers: "page.customers"');
  });
});
