import { describe, expect, it } from "vitest";
import {
  buildPhoneConvertBody,
  buildProductConvertBody,
  buildPurchaseOrderCreateBody,
  clampReceiveQty,
  groupShortagesBySupplier,
  markProductLineNotArrived,
  openOrderFromError,
  restoreProductLineArrived,
  validatePhoneReceiveUnits,
  validateProductReceiveLines,
  computeReceiveTotals,
  splitProductLinesByRemaining,
} from "../src/purchases/purchaseOrdersLogic";

describe("purchaseOrdersLogic - grouping", () => {
  it("groups by supplier and excludes items without supplier", () => {
    const names = new Map<number, string>([[1, "مورد أ"], [2, "مورد ب"]]);
    const { groups, missingSupplierCount } = groupShortagesBySupplier(
      [
        { product_id: 10, name: "جراب", qty_requested: 2, supplier_id: 1 },
        { product_id: 11, name: "شاحن", qty_requested: 1, supplier_id: null },
        { product_id: 12, name: "سماعة", qty_requested: 3, supplier_id: 1 },
        { product_id: 13, name: "كابل", qty_requested: 5, supplier_id: 2 },
      ],
      names,
    );
    expect(missingSupplierCount).toBe(1);
    expect(groups).toHaveLength(2);
    expect(groups[0]!.supplier_id).toBe(1);
    expect(groups[0]!.items).toEqual([
      { product_id: 10, qty_ordered: 2 },
      { product_id: 12, qty_ordered: 3 },
    ]);
    expect(groups[1]!.supplier_id).toBe(2);
  });

  it("builds create body with request_id per supplier", () => {
    const body = buildPurchaseOrderCreateBody({
      request_id: "r1",
      supplier_id: 5,
      kind: "products",
      items: [{ product_id: 9, qty_ordered: 4 }],
    });
    expect(body).toMatchObject({
      request_id: "r1",
      supplier_id: 5,
      kind: "products",
      items: [{ product_id: 9, qty_ordered: 4 }],
    });
  });

  it("parses OPEN_ORDER_EXISTS details", () => {
    expect(openOrderFromError({ code: "OPEN_ORDER_EXISTS", details: { open_order: { id: 7, number: 3, item_count: 2 } } })).toEqual({ id: 7, number: 3, item_count: 2 });
    expect(openOrderFromError({ code: "OTHER" })).toBeNull();
  });
});

describe("purchaseOrdersLogic - product receive", () => {
  const baseLine = {
    order_item_id: 1,
    product_id: 10,
    name: "جراب",
    qty_ordered: 5,
    qty_received_before: 0,
    qty_remaining: 5,
    unit_cost: 1000,
    notArrived: false,
    isExtra: false,
  };

  it("full receive builds convert body", () => {
    const res = buildProductConvertBody({
      request_id: "req1",
      invoice_date: "2026-12-17",
      close_with_received: false,
      lines: [{ ...baseLine, qty_now: 5 }],
    });
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(res.body.request_id).toBe("req1");
    expect(res.body.close_with_received).toBe(false);
    expect(res.body.items).toEqual([{ order_item_id: 1, qty_received: 5, unit_cost: 1000 }]);
  });

  it("partial receive", () => {
    const res = buildProductConvertBody({
      request_id: "req1",
      invoice_date: "2026-12-17",
      close_with_received: false,
      lines: [{ ...baseLine, qty_now: 2 }],
    });
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(res.body.items).toEqual([{ order_item_id: 1, qty_received: 2, unit_cost: 1000 }]);
  });

  it("not arrived marks qty 0 and does not block when another line received", () => {
    const res = buildProductConvertBody({
      request_id: "req1",
      invoice_date: "2026-12-17",
      close_with_received: true,
      lines: [
        { ...baseLine, order_item_id: 1, qty_now: 0, notArrived: true, unit_cost: null },
        { ...baseLine, order_item_id: 2, product_id: 11, name: "شاحن", qty_now: 1, unit_cost: 500 },
      ],
    });
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(res.body.items).toEqual([
      { order_item_id: 1, qty_received: 0 },
      { order_item_id: 2, qty_received: 1, unit_cost: 500 },
    ]);
    expect(res.body.close_with_received).toBe(true);
  });

  it("extra same product is included as extras", () => {
    const res = buildProductConvertBody({
      request_id: "req1",
      invoice_date: "2026-12-17",
      close_with_received: false,
      lines: [
        { ...baseLine, qty_now: 2 },
        { ...baseLine, order_item_id: -1, isExtra: true, qty_now: 1, unit_cost: 900 },
      ],
    });
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(res.body.items).toEqual([{ order_item_id: 1, qty_received: 2, unit_cost: 1000 }]);
    expect(res.body.extras).toEqual({ product_items: [{ product_id: 10, qty_received: 1, unit_cost: 900 }], phone_items: [] });
  });

  it("all quantities zero is blocked", () => {
    const res = buildProductConvertBody({
      request_id: "req1",
      invoice_date: "2026-12-17",
      close_with_received: false,
      lines: [
        { ...baseLine, qty_now: 0, notArrived: true, unit_cost: null },
        { ...baseLine, order_item_id: 2, qty_now: 0, notArrived: true, unit_cost: null },
      ],
    });
    expect(res.ok).toBe(false);
    if (res.ok) return;
    expect(res.error).toBe("NO_RECEIVED_ITEMS");
  });

  it("clamps receive qty", () => {
    expect(clampReceiveQty(-1, 5)).toBe(0);
    expect(clampReceiveQty(9, 5)).toBe(5);
    expect(clampReceiveQty(2.8, 5)).toBe(2);
  });
});

describe("purchaseOrdersLogic - phone receive", () => {
  it("builds phone convert with extra same model", () => {
    const res = buildPhoneConvertBody({
      request_id: "reqp",
      invoice_date: "2026-12-17",
      close_with_received: true,
      orderItemIds: [10],
      units: [
        {
          localId: "a",
          order_item_id: 10,
          device_model_id: 5,
          description: "Apple iPhone 15",
          notArrived: false,
          isExtra: false,
          unit_cost: 40000,
          phone: { brand: "Apple", model: "iPhone 15", imei: "490154203237518", condition: "new", sale_price: 50000 },
        },
        {
          localId: "b",
          order_item_id: 10,
          device_model_id: 5,
          description: "Apple iPhone 15",
          notArrived: false,
          isExtra: true,
          unit_cost: 40000,
          phone: { brand: "Apple", model: "iPhone 15", imei: "490154203237526", condition: "new", sale_price: 50000 },
        },
      ],
    });
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(res.body.items).toEqual([
      { order_item_id: 10, qty_received: 1, phones: [{ unit_cost: 40000, phone: expect.objectContaining({ imei: "490154203237518" }) }] },
    ]);
    expect(res.body.extras).toEqual({
      product_items: [],
      phone_items: [
        { device_model_id: 5, description: "Apple iPhone 15", phones: [{ unit_cost: 40000, phone: expect.objectContaining({ imei: "490154203237526" }) }] },
      ],
    });
  });

  it("all phone units not arrived / zero => blocked", () => {
    const res = buildPhoneConvertBody({
      request_id: "reqp",
      invoice_date: "2026-12-17",
      close_with_received: false,
      orderItemIds: [10],
      units: [
        {
          localId: "a",
          order_item_id: 10,
          device_model_id: 5,
          description: "Apple iPhone 15",
          notArrived: true,
          isExtra: false,
          unit_cost: null,
          phone: null,
        },
      ],
    });
    expect(res.ok).toBe(false);
    if (res.ok) return;
    expect(res.error).toBe("NO_RECEIVED_ITEMS");
  });
});

describe("purchaseOrdersLogic - receive validation/state", () => {
  const baseLine = {
    order_item_id: 1,
    product_id: 10,
    name: "جراب",
    qty_ordered: 5,
    qty_received_before: 0,
    qty_remaining: 5,
    unit_cost: 1000 as number | null,
    notArrived: false,
    isExtra: false,
    qty_now: 5,
  };

  it("not arrived after edit resets qty and keeps form valid state for other lines", () => {
    const edited = { ...baseLine, qty_now: 3 };
    const marked = markProductLineNotArrived(edited);
    expect(marked.notArrived).toBe(true);
    expect(marked.qty_now).toBe(0);
    // restore brings remaining
    const restored = restoreProductLineArrived(marked);
    expect(restored.notArrived).toBe(false);
    expect(restored.qty_now).toBe(5);
  });

  it("extra/over remaining is blocked for normal line without manage", () => {
    const err = validateProductReceiveLines([{ ...baseLine, qty_now: 6 }], false);
    expect(err).toBe("الكمية المستلمة أكبر من المتبقي");
  });

  it("extra line requires manage", () => {
    const err = validateProductReceiveLines([
      { ...baseLine, qty_now: 0, notArrived: true, unit_cost: null },
      { ...baseLine, order_item_id: -1, isExtra: true, qty_now: 1, unit_cost: 900 },
    ], false);
    expect(err).toBe("إضافة صنف زيادة تحتاج صلاحية الإدارة");
  });

  it("phone without IMEI is blocked", () => {
    const err = validatePhoneReceiveUnits([
      {
        localId: "a",
        order_item_id: 10,
        device_model_id: 5,
        description: "Apple iPhone 15",
        notArrived: false,
        isExtra: false,
        unit_cost: 40000,
        phone: { brand: "Apple", model: "iPhone 15", imei: "", condition: "new", sale_price: 50000 },
      },
    ], true);
    expect(err).toBe("رقم IMEI مطلوب");
  });

  it("retry keeps same request_id in convert body", () => {
    const body1 = buildProductConvertBody({
      request_id: "same-req",
      invoice_date: "2026-12-17",
      close_with_received: false,
      lines: [{ ...baseLine, qty_now: 2 }],
    });
    const body2 = buildProductConvertBody({
      request_id: "same-req",
      invoice_date: "2026-12-17",
      close_with_received: false,
      lines: [{ ...baseLine, qty_now: 2 }],
    });
    expect(body1.ok && body1.body.request_id).toBe("same-req");
    expect(body2.ok && body2.body.request_id).toBe("same-req");
  });

  it("computes live totals from received qty * unit cost", () => {
    const totals = computeReceiveTotals([
      { qty: 2, unit_cost: 1500, notArrived: false },
      { qty: 3, unit_cost: 2000, notArrived: false },
      { qty: 5, unit_cost: 9999, notArrived: true },
    ]);
    expect(totals.subtotal).toBe(9000);
    expect(totals.total).toBe(9000);
  });

  it("hides fully-received (remaining zero) lines from receivable list", () => {
    const { receivable, fullyReceived } = splitProductLinesByRemaining([
      { order_item_id: 1, qty_remaining: 0, isExtra: false, name: "A" },
      { order_item_id: 2, qty_remaining: 2, isExtra: false, name: "B" },
      { order_item_id: -1, qty_remaining: 0, isExtra: true, name: "C" },
    ]);
    expect(fullyReceived.map((x) => x.order_item_id)).toEqual([1]);
    expect(receivable.map((x) => x.order_item_id)).toEqual([2, -1]);
  });
});
