import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { PERMISSION_SET } from "@cashier/shared";

const here = dirname(fileURLToPath(import.meta.url));
const TARGETS = [
  "PurchasesPage.tsx",
  "IndividualPurchases.tsx",
  "SuppliersPage.tsx",
  "SupplierDetails.tsx",
  "SettingsPage.tsx",
  "RepairsPage.tsx",
  "settings/ShopTab.tsx",
  "settings/PrintingTab.tsx",
] as const;

function source(name: string): string {
  return readFileSync(join(here, name), "utf8");
}

const LEGACY_HOOK = "use" + "Owner";

describe("Static guard — flexible permissions on the six target pages", () => {
  it("no owner-password dialog or legacy owner hook remains on target pages", () => {
    for (const name of TARGETS) {
      const text = source(name);
      for (const forbidden of [
        LEGACY_HOOK,
        "hasOwnerToken",
        "onOwnerTokenChange",
        "كلمة سر المالك",
        "صلاحية المالك",
        "فتح صلاحية المالك",
      ]) {
        expect(text.includes(forbidden), `${name} must not contain ${forbidden}`).toBe(false);
      }
      expect(/owner\.[A-Za-z]/.test(text), `${name} must not read owner.*`).toBe(false);
    }
  });

  it("every permission-looking literal comes from the shared catalog", () => {
    for (const name of TARGETS) {
      const text = source(name);
      const found = text.match(/(?:["'])((?:page|tab|action|view|settings)\.[A-Za-z.]+)\1/g) ?? [];
      for (const quoted of found) {
        const permission = quoted.slice(1, -1);
        expect(PERMISSION_SET.has(permission), `${name} uses unknown permission ${permission}`).toBe(true);
      }
    }
  });
});
