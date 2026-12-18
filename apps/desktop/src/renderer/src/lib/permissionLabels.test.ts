import { describe, expect, it } from "vitest";
import { PERMISSION_CATALOG } from "@cashier/shared";
import { PERMISSION_GROUPS, PERMISSION_LABELS, roleLabel } from "./permissionLabels";
import { PERMISSION_GROUPS as EMPLOYEE_PERMISSION_GROUPS, groupChildren, visiblePermissions } from "../pages/employees/permissionTree";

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

  it("gives every tab.* permission a name starting with 'تبويب '", () => {
    for (const key of PERMISSION_CATALOG.filter((k) => k.startsWith("tab."))) {
      expect(PERMISSION_LABELS[key]?.startsWith("تبويب ")).toBe(true);
    }
  });

  it("uses no Latin letters in labels except Excel, IMEI, PIN", () => {
    for (const [key, label] of Object.entries(PERMISSION_LABELS)) {
      const stripped = label
        .replaceAll("Excel", "")
        .replaceAll("IMEI", "")
        .replaceAll("PIN", "");
      expect(stripped, `${key} has disallowed Latin letters`).not.toMatch(/[A-Za-z]/);
    }
  });

  it("gives every permission shown on the employee permissions page an Arabic name", () => {
    const visible = new Set(visiblePermissions(PERMISSION_CATALOG));
    for (const group of EMPLOYEE_PERMISSION_GROUPS) {
      const keys = [group.page, ...groupChildren(group)].filter((k) => visible.has(k));
      for (const key of keys) {
        const label = PERMISSION_LABELS[key];
        expect(label, `missing label for ${key}`).toBeTruthy();
        expect(label).not.toBe(key);
      }
    }
  });

  it("has no duplicate permission names within the same employee-page group", () => {
    const visible = new Set(visiblePermissions(PERMISSION_CATALOG));
    for (const group of EMPLOYEE_PERMISSION_GROUPS) {
      const keys = [group.page, ...groupChildren(group)].filter((k) => visible.has(k));
      const labels = keys.map((k) => PERMISSION_LABELS[k] ?? k);
      expect(new Set(labels).size, `duplicate labels in group ${group.page}`).toBe(labels.length);
    }
  });
});
