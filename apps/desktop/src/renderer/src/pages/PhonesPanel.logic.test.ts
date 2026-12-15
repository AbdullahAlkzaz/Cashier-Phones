import { describe, expect, it } from "vitest";
import {
  buildNewPhoneBatchBody,
  buildUsedPhoneBody,
  shouldClearPickedBrand,
} from "./phonesPanelLogic";

const row = {
  imei: "490154203237518",
  imei2: "",
  serial: "S1",
  storage: "128GB",
  color: "أسود",
  cost: "1000.50",
  sale: "1200",
};

describe("phones panel opening-stock body (save-path builder)", () => {
  it("includes brand + model_name separately when catalog model was picked (new)", () => {
    const body = buildNewPhoneBatchBody({
      modelName: "15 Ultra",
      brand: "Xiaomi",
      rows: [row],
    });
    expect(body).toEqual({
      brand: "Xiaomi",
      model_name: "15 Ultra",
      items: [
        {
          imei: "490154203237518",
          imei2: undefined,
          serial: "S1",
          storage: "128GB",
          color: "أسود",
          cost_price: 100050,
          sale_price: 120000,
        },
      ],
    });
  });

  it("omits brand for manual/legacy input (new)", () => {
    const body = buildNewPhoneBatchBody({
      modelName: "  Xiaomi 15 Ultra  ",
      brand: null,
      rows: [{ ...row, storage: "", color: "", serial: "" }],
    });
    expect(body).not.toHaveProperty("brand");
    expect(body.model_name).toBe("Xiaomi 15 Ultra");
  });

  it("includes brand + model_name separately when catalog model was picked (used)", () => {
    const body = buildUsedPhoneBody({
      modelName: "A52",
      brand: "Samsung",
      row: { ...row, storage: undefined, color: undefined },
      minSale: "900",
      conditionNotes: "خدوش",
    });
    expect(body.brand).toBe("Samsung");
    expect(body.model_name).toBe("A52");
    expect(body.min_sale_price).toBe(90000);
  });

  it("omits brand after manual typing clears the pick", () => {
    expect(shouldClearPickedBrand("Xiaomi 15 Ultra", "Xiaomi 15 Ultra")).toBe(false);
    expect(shouldClearPickedBrand("Xiaomi 15 Ultra", "Xiaomi 15 Ultra ")).toBe(false);
    expect(shouldClearPickedBrand("Xiaomi 15 Ultra", "Xiaomi 15 Ultr")).toBe(true);
    expect(shouldClearPickedBrand(null, "Xiaomi 15 Ultra")).toBe(true);
  });
});
