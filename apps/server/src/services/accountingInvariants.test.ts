import { describe, expect, test } from "vitest";
import * as accountsRepo from "../repositories/accountsRepository.js";
import * as allocationsRepo from "../repositories/paymentAllocationsRepository.js";
import * as inventoryRepo from "../repositories/inventoryRepository.js";
import * as purchasesRepo from "../repositories/purchasesRepository.js";
import { lastInsertRowid } from "./fifoService.js";
import * as suppliersRepo from "../repositories/suppliersRepository.js";
import { freshDb, signedSum } from "../testUtils.js";

type Db = ReturnType<typeof freshDb>;

function nextNumber(db: Db, table: string): number {
  return (
    db.prepare(`SELECT COALESCE(MAX(number), 0) + 1 AS n FROM ${table}`).get() as { n: number }
  ).n;
}

function selectOne(db: Db, sql: string, params: unknown[] = []): Record<string, unknown> {
  return db.prepare(sql).get(...params) as Record<string, unknown>;
}

function seed(db: Db): void {
  const shopId = accountsRepo.findAccount(db, "shop")!.id;
  const repairId = accountsRepo.findAccount(db, "repair")!.id;
  const productId = inventoryRepo.insertProduct(db, {
    name: "قطعة",
    type: "accessory",
    cost_price: 100,
    sale_price: 200,
    min_qty: 0,
    sku: null,
    barcode: null,
    category_id: null,
  });
  db.prepare("INSERT INTO stock_movements(product_id, qty_change, reason, unit_cost) VALUES (?, 10, 'purchase', 100)").run(productId);
  db.prepare("UPDATE products SET qty = 10 WHERE id = ?").run(productId);
  const supplierId = suppliersRepo.insertSupplier(db, {
    name: "مورد",
    phone: "0123456789",
    address: null,
    business: null,
    notes: null,
  });

  // Purchase invoice (Part B): total 200 — paid_now 100 (allocation 100) → remaining 100.
  const purchaseNumber = purchasesRepo.nextPurchaseNumber(db);
  const purchaseId = purchasesRepo.insertInvoice(db, {
    number: purchaseNumber,
    request_id: null,
    kind: "products",
    supplier_id: supplierId,
    invoice_date: "2026-11-22",
    subtotal: 200,
    tax_rate_bp: 0,
    tax: 0,
    total: 200,
    notes: null,
  });
  purchasesRepo.insertProductItem(db, {
    invoice_id: purchaseId,
    product_id: productId,
    qty: 2,
    unit_cost: 100,
    line_total: 200,
  });
  const purchaseItemId = lastInsertRowid(db);
  purchasesRepo.insertStockMovement(db, {
    product_id: productId,
    qty_change: 2,
    unit_cost: 100,
    invoice_id: purchaseId,
  });
  purchasesRepo.insertTransaction(db, {
    accountId: shopId,
    amount: 100,
    invoiceId: purchaseId,
    invoiceNumber: purchaseNumber,
  });
  allocationsRepo.insertAllocation(db, {
    partyType: "supplier",
    docType: "purchase_invoice",
    docId: purchaseId,
    transactionId: lastInsertRowid(db),
    amount: 100,
  });

  // Purchase return on the half-paid invoice: debt_reduction = min(60, 100) = 60, no cash row.
  const purchaseReturnNumber = nextNumber(db, "purchase_returns");
  db.prepare(
    "INSERT INTO purchase_returns(number, purchase_invoice_id, supplier_id, return_date, subtotal, total_refund, debt_reduction) VALUES (?, ?, ?, '2026-11-22', 60, 60, 60)",
  ).run(purchaseReturnNumber, purchaseId, supplierId);

  // Sale invoice + sale return (refund out of the shop).
  db.prepare(
    "INSERT INTO sales_invoices(number, kind, invoice_date, subtotal, total, status) VALUES (?, 'products', '2026-11-22', 500, 500, 'posted')",
  ).run(nextNumber(db, "sales_invoices"));
  const saleId = selectOne(db, "SELECT id FROM sales_invoices ORDER BY id DESC LIMIT 1").id as number;
  db.prepare(
    "INSERT INTO sales_items(invoice_id, product_id, qty, unit_price, unit_cost, line_total) VALUES (?, ?, 2, 250, 100, 500)",
  ).run(saleId, productId);
  const saleTx = db.prepare(
    "INSERT INTO transactions(account_id, direction, amount, kind, ref_type, ref_id, description, business_unit) VALUES (?, 'in', 500, 'sale', 'sales_invoice', ?, 'بيع', 'shop')",
  ).run(shopId, saleId);
  allocationsRepo.insertAllocation(db, {
    partyType: "customer",
    docType: "sales_invoice",
    docId: saleId,
    transactionId: Number(saleTx.lastInsertRowid),
    amount: 500,
  });
  db.prepare(
    "INSERT INTO sales_returns(number, sales_invoice_id, return_date, subtotal, total_refund, debt_reduction) VALUES (?, ?, '2026-11-22', 200, 200, 0)",
  ).run(nextNumber(db, "sales_returns"), saleId);
  const saleReturnId = selectOne(db, "SELECT id FROM sales_returns ORDER BY id DESC LIMIT 1").id as number;
  db.prepare(
    "INSERT INTO transactions(account_id, direction, amount, kind, ref_type, ref_id, description, business_unit) VALUES (?, 'out', 200, 'sale_return', 'sales_return', ?, 'مرتجع بيع', 'shop')",
  ).run(shopId, saleReturnId);

  // Repair ticket + stock part with the FIFO movement and a voided-pair transfer.
  db.prepare(
    "INSERT INTO repair_tickets(number, customer_name, customer_phone, device_model, fault, status, final_price) VALUES (?, 'أحمد', '0123456789', 'Galaxy A10', 'شاحن', 'received', 1000)",
  ).run(nextNumber(db, "repair_tickets"));
  const ticketId = selectOne(db, "SELECT id FROM repair_tickets ORDER BY id DESC LIMIT 1").id as number;
  db.prepare("INSERT INTO repair_parts(ticket_id, product_id, qty, unit_cost, cost_total) VALUES (?, ?, 2, 100, 200)").run(ticketId, productId);
  const partId = selectOne(db, "SELECT id FROM repair_parts ORDER BY id DESC LIMIT 1").id as number;
  db.prepare("INSERT INTO repair_part_lots(part_id, lot_id, qty, unit_cost) VALUES (?, NULL, 2, 100)").run(partId);
  db.prepare(
    "INSERT INTO stock_movements(product_id, qty_change, reason, ref_type, ref_id, unit_cost) VALUES (?, -2, 'repair_use', 'repair_part', ?, 100)",
  ).run(productId, partId);
  const repairOrigId = Number(
    db
      .prepare(
        "INSERT INTO transactions(account_id, direction, amount, kind, ref_type, ref_id, description, business_unit) VALUES (?, 'out', 200, 'transfer', 'repair_part', ?, 'تحويل', 'repair')",
      )
      .run(repairId, partId).lastInsertRowid,
  );
  db.prepare(
    "INSERT INTO transactions(account_id, direction, amount, kind, ref_type, ref_id, description, reverses_id, business_unit) VALUES (?, 'in', 200, 'transfer', 'repair_part_void', ?, 'عكس', ?, 'repair')",
  ).run(repairId, repairOrigId, repairOrigId);
}

describe("accounting invariants over a populated test database", () => {
  test("(a) balance == sum(transactions) per account; (b) no NULL business_unit", () => {
    const db = freshDb();
    seed(db);
    for (const acc of accountsRepo.listAccounts(db)) {
      expect(accountsRepo.balanceOf(db, acc.id)).toBe(signedSum(db, acc.id));
    }
    expect(
      db.prepare("SELECT COUNT(*) AS n FROM transactions WHERE business_unit IS NULL").get(),
    ).toMatchObject({ n: 0 });
  });

  test("(c) every document keeps 0 <= remaining <= total; (d) returns never push remaining negative", () => {
    const db = freshDb();
    seed(db);
    const sales = db
      .prepare(
        `SELECT si.total AS total,
                COALESCE((SELECT SUM(a.amount) FROM payment_allocations a WHERE a.doc_type = 'sales_invoice' AND a.doc_id = si.id), 0) AS paid,
                COALESCE((SELECT SUM(sr.debt_reduction) FROM sales_returns sr WHERE sr.sales_invoice_id = si.id), 0) AS reduced
         FROM sales_invoices si`,
      )
      .all() as Array<{ total: number; paid: number; reduced: number }>;
    for (const s of sales) {
      const remaining = s.total - s.paid - s.reduced;
      expect(remaining).toBeGreaterThanOrEqual(0);
      expect(remaining).toBeLessThanOrEqual(s.total);
    }
    const purchases = db
      .prepare(
        `SELECT pi.total AS total,
                COALESCE((SELECT SUM(a.amount) FROM payment_allocations a WHERE a.doc_type = 'purchase_invoice' AND a.doc_id = pi.id), 0) AS paid,
                COALESCE((SELECT SUM(pr.debt_reduction) FROM purchase_returns pr WHERE pr.purchase_invoice_id = pi.id), 0) AS reduced
         FROM purchase_invoices pi`,
      )
      .all() as Array<{ total: number; paid: number; reduced: number }>;
    for (const p of purchases) {
      const remaining = p.total - p.paid - p.reduced;
      expect(remaining).toBeGreaterThanOrEqual(0);
      expect(remaining).toBeLessThanOrEqual(p.total);
    }
    const tickets = db
      .prepare(
        `SELECT t.final_price AS final_price,
                COALESCE((SELECT SUM(p.amount) FROM repair_payments p WHERE p.ticket_id = t.id AND p.type = 'deposit'), 0) AS deposits,
                COALESCE((SELECT SUM(p.amount) FROM repair_payments p WHERE p.ticket_id = t.id AND p.type = 'final'), 0) AS finals,
                COALESCE((SELECT SUM(p.amount) FROM repair_payments p WHERE p.ticket_id = t.id AND p.type = 'refund'), 0) AS refunds
         FROM repair_tickets t`,
      )
      .all() as Array<{ final_price: number | null; deposits: number; finals: number; refunds: number }>;
    for (const t of tickets) {
      if (t.final_price === null) continue;
      expect(t.final_price - t.deposits - t.finals + t.refunds).toBeGreaterThanOrEqual(0);
    }
  });

  test("a legacy sale transaction without an allocation (before 0029) stays within range", () => {
    const db = freshDb();
    const shopId = accountsRepo.findAccount(db, "shop")!.id;
    db.prepare(
      "INSERT INTO sales_invoices(number, kind, invoice_date, subtotal, total, status) VALUES (1, 'products', '2026-11-29', 500, 500, 'posted')",
    ).run();
    const saleId = selectOne(db, "SELECT id FROM sales_invoices WHERE number=1").id as number;
    db.prepare(
      "INSERT INTO transactions(account_id, direction, amount, kind, ref_type, ref_id, description, user_id, business_unit) VALUES (?, 'in', 500, 'sale', 'sales_invoice', ?, 'بيع قديم', ?, 'shop')",
    ).run(shopId, saleId, null);
    // Pre-backfill shape: the cash row exists but no payment_allocations row does.
    expect(allocationsRepo.allocationsOf(db, "sales_invoice", saleId)).toEqual([]);
    const remaining = allocationsRepo.invoiceRemaining(db, "sales_invoice", saleId);
    expect(remaining).toBe(500);
    expect(remaining).toBeGreaterThanOrEqual(0);
    expect(remaining).toBeLessThanOrEqual(500);
    db.close();
  });
});
