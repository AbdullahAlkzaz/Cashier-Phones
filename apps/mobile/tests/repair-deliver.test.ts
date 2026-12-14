import { beforeEach, describe, expect, it } from "vitest";
import {
  defaultDeliverText,
  deliveryAgreed,
  deliveryHeld,
  piastersToEgpText,
  validateDelivery,
  type DeliveryTicket,
} from "../src/repairs/deliver";
import {
  claimRepairAutoPrint,
  releaseRepairAutoPrint,
  resetRepairAutoPrint,
} from "../src/repairs/repairPrint";

const ticket = (over: Partial<DeliveryTicket> = {}): DeliveryTicket => ({
  final_price: null,
  estimated_price: 130000,
  deposits_paid: 30000,
  refunded: 0,
  ...over,
});

describe("delivery", () => {
  it("agreed price is the final price, else the estimate", () => {
    expect(deliveryAgreed(ticket())).toBe(130000);
    expect(deliveryAgreed(ticket({ final_price: 120000 }))).toBe(120000);
    expect(deliveryAgreed(ticket({ estimated_price: null }))).toBeNull();
  });

  it("held is deposits minus refunds", () => {
    expect(deliveryHeld(ticket({ refunded: 5000 }))).toBe(25000);
  });

  it("writes pounds for the price field", () => {
    expect(piastersToEgpText(130000)).toBe("1300");
    expect(piastersToEgpText(130050)).toBe("1300.50");
    expect(piastersToEgpText(null)).toBe("");
    expect(defaultDeliverText(ticket())).toBe("1300");
  });

  it("asks for a price, and refuses a price above the agreed one", () => {
    expect(validateDelivery("", ticket()).error).toBe("اكتب السعر النهائي");
    expect(validateDelivery("0", ticket()).error).toBe("اكتب السعر النهائي");
    expect(validateDelivery("1400", ticket()).error).toContain("أعلى من المتفق عليه");
  });

  it("refuses a deposit bigger than the final price", () => {
    const result = validateDelivery("200", ticket());
    expect(result.error).toContain("العربون أكبر");
    expect(result.due).toBe(-10000);
  });

  it("computes what is left to collect, also after a discount", () => {
    expect(validateDelivery("1300", ticket())).toEqual({ finalPrice: 130000, due: 100000, error: null });
    expect(validateDelivery("1000", ticket())).toEqual({ finalPrice: 100000, due: 70000, error: null });
    expect(validateDelivery("300", ticket()).due).toBe(0);
  });

  it("with nothing agreed yet, any price is the first price", () => {
    const first = ticket({ estimated_price: null, deposits_paid: 0 });
    expect(validateDelivery("900", first)).toEqual({ finalPrice: 90000, due: 90000, error: null });
  });
});

describe("auto print release", () => {
  beforeEach(() => resetRepairAutoPrint());

  it("lets the receipt print again for the same ticket after it was released", () => {
    expect(claimRepairAutoPrint(5, "receipt")).toBe(true);
    expect(claimRepairAutoPrint(5, "receipt")).toBe(false);
    releaseRepairAutoPrint(5, "receipt");
    expect(claimRepairAutoPrint(5, "receipt")).toBe(true);
    expect(claimRepairAutoPrint(5, "receipt")).toBe(false);
  });

  it("releases only the given ticket and kind", () => {
    claimRepairAutoPrint(5, "receipt");
    claimRepairAutoPrint(5, "sticker");
    claimRepairAutoPrint(6, "receipt");
    releaseRepairAutoPrint(5, "receipt");
    expect(claimRepairAutoPrint(5, "sticker")).toBe(false);
    expect(claimRepairAutoPrint(6, "receipt")).toBe(false);
  });
});
