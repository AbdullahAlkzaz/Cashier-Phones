import { describe, expect, it } from "vitest";
import { voidPurchase } from "../src/services/purchasesService.js";
import { freshDb } from "../src/testUtils.js";

function addInvoice(db: ReturnType<typeof freshDb>, number: number): number {
  return Number(
    db
      .prepare(
        `INSERT INTO purchase_invoices(number, kind, invoice_date, subtotal, discount, tax_rate_bp, tax, total, status)
         VALUES (?, 'products', '2026-12-01', 10000, 0, 0, 0, 10000, 'posted')`,
      )
      .run(number).lastInsertRowid,
  );
}

describe("voiding a purchase invoice", () => {
  it("is refused when the invoice has a purchase return, and the invoice stays posted", () => {
    const db = freshDb();
    const id = addInvoice(db, 1);
    db.prepare(
      `INSERT INTO purchase_returns(number, purchase_invoice_id, return_date, subtotal, tax, total_refund)
       VALUES (1, ?, '2026-12-02', 4000, 0, 4000)`,
    ).run(id);

    expect(() => voidPurchase(db, id)).toThrowError(
      expect.objectContaining({ code: "PURCHASE_HAS_RETURNS" }),
    );
    const row = db.prepare("SELECT status FROM purchase_invoices WHERE id = ?").get(id) as {
      status: string;
    };
    expect(row.status).toBe("posted");
    db.close();
  });

  it("still voids an invoice that has no return", () => {
    const db = freshDb();
    const id = addInvoice(db, 1);
    const result = voidPurchase(db, id);
    expect(result.status).toBe("void");
    db.close();
  });
});
