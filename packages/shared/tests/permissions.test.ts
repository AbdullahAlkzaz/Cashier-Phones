import { describe, it, expect } from "vitest";
import {
  PERMISSIONS,
  ROLES,
  can,
  permissionRoles,
  type Role,
} from "../src";

describe("permission matrix", () => {
  it("gives the owner every permission", () => {
    for (const permission of PERMISSIONS) expect(can("owner", permission)).toBe(true);
  });

  it("never leaves a permission without a role", () => {
    for (const permission of PERMISSIONS) {
      expect(permissionRoles[permission].length).toBeGreaterThan(0);
      for (const role of permissionRoles[permission]) expect(ROLES).toContain(role);
    }
  });

  it("keeps purchases owner-only for now", () => {
    expect(can("cashier", "purchases.create")).toBe(false);
    expect(can("technician", "purchases.create")).toBe(false);
    expect(can("owner", "purchases.create")).toBe(true);
    expect(can("cashier", "purchases.view")).toBe(false);
    expect(can("owner", "purchases.view")).toBe(true);
  });

  it("keeps price decisions and sales away from the technician", () => {
    expect(can("cashier", "repairs.decide_price")).toBe(true);
    expect(can("technician", "repairs.decide_price")).toBe(false);
    expect(can("cashier", "sales.create")).toBe(true);
    expect(can("technician", "sales.create")).toBe(false);
    expect(can("technician", "sales.return")).toBe(false);
    expect(can("technician", "repairs.request_price")).toBe(true);
    expect(can("cashier", "repairs.request_price")).toBe(false);
  });

  it("maps printing and reduced settings exactly as decided", () => {
    expect(can("cashier", "print.sale")).toBe(true);
    expect(can("technician", "print.sale")).toBe(false);
    expect(can("cashier", "print.repair")).toBe(true);
    expect(can("technician", "print.repair")).toBe(true);
    for (const permission of [
      "print.test",
      "print.label_test",
      "print.label_calibrate",
      "print.preview",
    ] as const) {
      expect(can("cashier", permission)).toBe(false);
      expect(can("technician", permission)).toBe(false);
      expect(can("owner", permission)).toBe(true);
    }
    for (const role of ROLES) expect(can(role, "settings.read_minimal")).toBe(true);
    expect(can("cashier", "settings.manage")).toBe(false);
    expect(can("technician", "settings.manage")).toBe(false);
  });

  it("returns false for a role that is not in the matrix entry", () => {
    expect(can("technician" as Role, "suppliers.pay")).toBe(false);
    expect(can("cashier", "cashbox.view")).toBe(false);
    expect(can("cashier", "safe.count")).toBe(false);
    expect(can("cashier", "reports.view")).toBe(false);
  });

  it("keeps staff money rules distinct", () => {
    expect(can("cashier", "closing.count")).toBe(true);
    expect(can("technician", "closing.count")).toBe(false);
    expect(can("cashier", "deposits.create")).toBe(true);
    expect(can("technician", "deposits.create")).toBe(false);
    expect(can("cashier", "inventory.view")).toBe(true);
    expect(can("technician", "inventory.view")).toBe(true);
    expect(can("technician", "inventory.manage")).toBe(false);
  });
});
