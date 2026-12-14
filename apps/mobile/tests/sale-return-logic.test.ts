import { describe, expect, it } from "vitest";
import {
  clampReturnQty,
  hasSelectedReturn,
  lineReturnAmount,
  returnPreviewTotal,
  selectedReturnItems,
} from "../src/sales/returnLogic";

const product = { id: 1, phone_id: null, qty: 5, returned_qty: 1, returnable_qty: 4, unit_price: 1500 };
const phone = { id: 2, phone_id: 99, qty: 1, returned_qty: 0, returnable_qty: 1, unit_price: 500000 };

describe("sale return logic", () => {
  it("clamps qty within returnable range", () => {
    expect(clampReturnQty(2, product)).toBe(2);
    expect(clampReturnQty(10, product)).toBe(4);
    expect(clampReturnQty(0, product)).toBe(0);
    expect(clampReturnQty(-1, product)).toBe(0);
    expect(clampReturnQty(1.5, product)).toBe(0);
  });

  it("treats phone as a single unit", () => {
    expect(clampReturnQty(1, phone)).toBe(1);
    expect(clampReturnQty(2, phone)).toBe(1);
    expect(clampReturnQty(0, phone)).toBe(0);
  });

  it("returns zero when nothing is returnable", () => {
    expect(clampReturnQty(1, { ...product, returnable_qty: 0 })).toBe(0);
  });

  it("computes preview total (piasters)", () => {
    const lines = [product, phone];
    const picks = { 1: { qty: 2, damaged: false }, 2: { qty: 1, damaged: true } };
    expect(returnPreviewTotal(lines, picks)).toBe(2 * 1500 + 500000);
  });

  it("ignores invalid/zero picks in total", () => {
    const lines = [product];
    expect(returnPreviewTotal(lines, { 1: { qty: 0, damaged: false } })).toBe(0);
    expect(returnPreviewTotal(lines, {})).toBe(0);
  });

  it("builds selected items with restock flag", () => {
    const lines = [product, phone];
    const picks = { 1: { qty: 3, damaged: true }, 2: { qty: 1, damaged: false } };
    expect(selectedReturnItems(lines, picks)).toEqual([
      { sales_item_id: 1, qty: 3, restock: false },
      { sales_item_id: 2, qty: 1, restock: true },
    ]);
  });

  it("drops unselected lines", () => {
    expect(selectedReturnItems([product], { 1: { qty: 0, damaged: false } })).toEqual([]);
    expect(hasSelectedReturn([product], { 1: { qty: 0, damaged: false } })).toBe(false);
    expect(hasSelectedReturn([product], { 1: { qty: 1, damaged: false } })).toBe(true);
  });

  it("line amount is integer piasters", () => {
    expect(lineReturnAmount(product, 2)).toBe(3000);
    expect(lineReturnAmount(product, 0)).toBe(0);
  });
});
