import { describe, expect, it } from "vitest";
import { PERMISSION_CATALOG } from "@cashier/shared";
import { PERMISSION_GROUPS, PERMISSION_LABELS, roleLabel } from "./permissionLabels";

describe("permission labels", () => {
  it("has an Arabic label for every permission in the catalog", () => {
    const missing = PERMISSION_CATALOG.filter((key) => !PERMISSION_LABELS[key]);
    expect(missing).toEqual([]);
  });

  it("has no label for a key that is not in the catalog", () => {
    const known = new Set<string>(PERMISSION_CATALOG);
    expect(Object.keys(PERMISSION_LABELS).filter((key) => !known.has(key))).toEqual([]);
  });

  it("puts every permission in exactly one group", () => {
    for (const key of PERMISSION_CATALOG) {
      expect(PERMISSION_GROUPS.filter((group) => group.match(key)).length).toBe(1);
    }
  });

  it("names roles in Arabic with a safe fallback", () => {
    expect(roleLabel("cashier")).toBe("كاشير");
    expect(roleLabel("technician")).toBe("فني");
    expect(roleLabel(undefined)).toBe("موظف");
  });
});
