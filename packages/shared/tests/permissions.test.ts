import { describe, expect, it } from "vitest";
import {
  DEFAULT_TEMPLATES,
  OWNER_ONLY,
  PERMISSION_CATALOG,
  PERMISSION_SET,
  can,
  isPermission,
} from "../src";

describe("per-user permission catalog", () => {
  it("has unique, well-formed permission names", () => {
    expect(new Set(PERMISSION_CATALOG).size).toBe(PERMISSION_CATALOG.length);
    for (const permission of PERMISSION_CATALOG) {
      expect(permission).toMatch(/^(page|tab|action|view|settings)\./);
      expect(isPermission(permission)).toBe(true);
    }
  });

  it("keeps OWNER_ONLY to exactly the five session-only permissions", () => {
    expect([...OWNER_ONLY].sort()).toEqual(
      [
        "action.backup.manage",
        "action.device.manage",
        "action.permission.manage",
        "action.security.manage",
        "action.user.manage",
      ].sort(),
    );
    for (const permission of OWNER_ONLY) expect(PERMISSION_SET.has(permission)).toBe(true);
  });

  it("never puts OWNER_ONLY or money-reading permissions in staff templates", () => {
    for (const template of Object.values(DEFAULT_TEMPLATES)) {
      expect(new Set(template).size).toBe(template.length);
      for (const permission of template) expect(isPermission(permission)).toBe(true);
      for (const permission of OWNER_ONLY) expect(template).not.toContain(permission);
      expect(template).not.toContain("view.cost");
      expect(template).not.toContain("page.purchases");
    }
  });

  it("keeps the cashier and technician templates distinct", () => {
    expect(DEFAULT_TEMPLATES.cashier).toContain("action.sale.create");
    expect(DEFAULT_TEMPLATES.cashier).toContain("action.expense.create");
    expect(DEFAULT_TEMPLATES.cashier).toContain("view.repairs.all");
    expect(DEFAULT_TEMPLATES.cashier).toContain("action.print.repair");
    expect(DEFAULT_TEMPLATES.technician).toContain("action.repair.work");
    expect(DEFAULT_TEMPLATES.technician).toContain("action.print.repair");
    expect(DEFAULT_TEMPLATES.technician).not.toContain("view.repairs.all");
    for (const money of [
      "action.sale.create",
      "action.expense.create",
      "action.deposit.create",
      "action.repair.collectPayment",
      "action.repair.deliver",
      "action.repair.decidePrice",
    ])
      expect(DEFAULT_TEMPLATES.technician).not.toContain(money);
  });

  it("checks membership in a per-user permission set, not a role", () => {
    const cashier = new Set(DEFAULT_TEMPLATES.cashier);
    expect(can(cashier, "action.sale.create")).toBe(true);
    expect(can(cashier, "action.supplier.pay")).toBe(false);
    expect(can(cashier, "made.up.permission")).toBe(false);
    expect(can([], "action.sale.create")).toBe(false);
  });
});
