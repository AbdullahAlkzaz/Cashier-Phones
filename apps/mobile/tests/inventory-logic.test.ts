import { describe, expect, it } from "vitest";
import {
  conditionLabel,
  countLabel,
  listCountLabel,
  marginLabel,
  moneyLabel,
  phoneDaysLabel,
  phoneStatus,
  phoneSubtitle,
  phoneTitle,
  productSubtitle,
  stockTone,
  togglePhoneStatus,
  toggleStock,
  visibleInventoryTabs,
} from "../src/inventory/logic";

describe("inventory tabs", () => {
  it("shows only the tabs the user may open", () => {
    const onlyPhones = (name: string) => name === "tab.inventory.phones";
    expect(visibleInventoryTabs(onlyPhones).map((tab) => tab.key)).toEqual(["phones"]);
    expect(visibleInventoryTabs(() => true).map((tab) => tab.key)).toEqual(["products", "phones", "shortages"]);
    const onlyShortages = (name: string) => name === "view.shortages";
    expect(visibleInventoryTabs(onlyShortages).map((tab) => tab.key)).toEqual(["shortages"]);
    expect(visibleInventoryTabs(() => false)).toEqual([]);
  });
});

describe("stock filter", () => {
  it("toggles a stat card on and off", () => {
    expect(toggleStock("all", "low")).toBe("low");
    expect(toggleStock("low", "low")).toBe("all");
    expect(toggleStock("low", "out")).toBe("out");
  });

  it("maps the server stock status to chip tones", () => {
    expect(stockTone("in")).toBe("available");
    expect(stockTone("low")).toBe("low");
    expect(stockTone("out")).toBe("out");
  });
});

describe("labels", () => {
  it("formats integer piasters and hides missing figures", () => {
    expect(moneyLabel(1568145)).toBe("15,681.45 ج.م");
    expect(moneyLabel(12000)).toBe("120.00 ج.م");
    expect(moneyLabel(undefined)).toBe("—");
    expect(moneyLabel(null)).toBe("—");
  });

  it("builds product subtitle from sku or barcode and category", () => {
    expect(productSubtitle({ sku: "PRD-000006", barcode: null, category_name: "كاترات" })).toBe("PRD-000006 · كاترات");
    expect(productSubtitle({ sku: null, barcode: "6221", category_name: null })).toBe("6221");
  });

  it("shows margin only when the server sent it", () => {
    expect(marginLabel({ margin_percent: 33 })).toBe("33%");
    expect(marginLabel({ margin_percent: null })).toBeNull();
    expect(marginLabel({})).toBeNull();
  });

  it("shows placeholders while the summary loads or fails", () => {
    expect(countLabel(undefined, true, false)).toBe("…");
    expect(countLabel(undefined, false, true)).toBe("—");
    expect(countLabel(1039, false, false)).toBe("1039");
    expect(countLabel(0, false, false)).toBe("0");
  });

  it("labels phones", () => {
    expect(phoneTitle({ brand: "Apple", model: "iPhone 11", storage: "128GB", color: null })).toBe("Apple iPhone 11 128GB");
    expect(phoneSubtitle({ imei: "35123", condition: "used" })).toBe("35123 · مستعمل");
    expect(conditionLabel("new")).toBe("جديد");
    expect(phoneStatus("in_stock")).toEqual({ tone: "available", label: "متاح" });
    expect(phoneStatus("damaged").tone).toBe("out");
  });

  it("counts phones and shows days only when known", () => {
    expect(listCountLabel(18, "phone")).toBe("18 هاتف");
    expect(listCountLabel(125, "product")).toBe("125 منتج");
    expect(phoneDaysLabel(12)).toBe("في المخزون منذ 12 يوم");
    expect(phoneDaysLabel(0)).toBe("في المخزون منذ 0 يوم");
    expect(phoneDaysLabel(null)).toBeNull();
    expect(phoneDaysLabel(undefined)).toBeNull();
  });

  it("toggles the single phone status filter", () => {
    expect(togglePhoneStatus("in_stock", "in_stock")).toBe("all");
    expect(togglePhoneStatus("sold", "in_stock")).toBe("in_stock");
    expect(togglePhoneStatus("all", "all")).toBe("all");
  });
});
