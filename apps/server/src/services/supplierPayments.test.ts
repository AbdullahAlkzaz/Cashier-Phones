import { describe, expect, test } from "vitest";
import { AppError } from "../errors.js";
import * as allocationsRepo from "../repositories/paymentAllocationsRepository.js";
import * as inventoryRepo from "../repositories/inventoryRepository.js";
import * as suppliersRepo from "../repositories/suppliersRepository.js";
import { freshDb } from "../testUtils.js";
import * as purchasesService from "./purchasesService.js";
import { getPurchases } from "./purchasesService.js";
import * as returnsService from "./returnsService.js";
import {
  paySupplier,
  getSupplierStatement,
  getSupplierDebts,
} from "./supplierPaymentsService.js";

type Db = ReturnType<typeof freshDb>;
type PurchaseResult = { id: number; number: number; items: Array<{ id: number }> };

function seedSupplier(db: Db): number {
  return suppliersRepo.insertSupplier(db, {
    name: "مورد اختبار",
    phone: null,
    address: null,
    business: null,
    notes: null,
  });
}

function seedProduct(db: Db, cost = 100, qty = 5): number {
  const product = inventoryRepo.insertProduct(db, {
    name: "قطعة",
    type: "spare_part",
    cost_price: cost,
    sale_price: 200,
    min_qty: 0,
    sku: null,
    barcode: null,
    category_id: null,
  });
  db.prepare("INSERT INTO stock_movements(product_id, qty_change, reason, unit_cost) VALUES (?, ?, 'purchase', ?)").run(product, qty, cost);
  db.prepare("UPDATE products SET qty = ?").run(qty);
  return product;
}

function createPurchase(
  db: Db,
  product: number,
  supplier: number,
  opts: { qty?: number; unit_cost?: number; paid_now?: number } = {},
): PurchaseResult {
  return purchasesService.createPurchase(db, {
    kind: "products",
    supplier_id: supplier,
    invoice_date: "2026-11-22",
    items: [
      {
        kind: "product",
        product_id: product,
        qty: opts.qty ?? 1,
        unit_cost: opts.unit_cost ?? 100,
      },
    ],
    paid_now: opts.paid_now,
  }) as PurchaseResult;
}

function first(db: Db, sql: string, params: unknown[] = []): Record<string, unknown> {
  return db.prepare(sql).get(...params) as Record<string, unknown>;
}

describe("Part B: supplier debts", () => {
  test("createPurchase with paid_now < total: allocations sum = paid_now; invoice has debt", () => {
    const db = freshDb();
    const supplier = seedSupplier(db);
    const product = seedProduct(db);
    const invoice = createPurchase(db, product, supplier, { paid_now: 50 });
    expect(invoice.id).toBeTruthy();
    const tx = first(db, "SELECT amount, direction FROM transactions WHERE kind = 'purchase' AND ref_type = 'purchase_invoice'");
    expect(tx).toMatchObject({ amount: 50, direction: "out" });
    expect(allocationsRepo.invoiceRemaining(db, "purchase_invoice", invoice.id)).toBe(50);
    expect(
      allocationsRepo.allocationsOf(db, "purchase_invoice", invoice.id).reduce((s, a) => s + a.amount, 0),
    ).toBe(50);
  });

  test("createPurchase with paid_now = 0: no cash row, full debt", () => {
    const db = freshDb();
    const supplier = seedSupplier(db);
    const product = seedProduct(db);
    const invoice = createPurchase(db, product, supplier, { paid_now: 0 });
    expect(invoice.id).toBeTruthy();
    expect(first(db, "SELECT COUNT(*) AS n FROM transactions WHERE kind = 'purchase'")).toMatchObject({ n: 0 });
    expect(allocationsRepo.invoiceRemaining(db, "purchase_invoice", invoice.id)).toBe(100);
  });

  test("createPurchase default: fully paid", () => {
    const db = freshDb();
    const supplier = seedSupplier(db);
    const product = seedProduct(db);
    const invoice = createPurchase(db, product, supplier);
    expect(allocationsRepo.invoiceRemaining(db, "purchase_invoice", invoice.id)).toBe(0);
  });

  test("paid_now out of range rejected", () => {
    const db = freshDb();
    const supplier = seedSupplier(db);
    const product = seedProduct(db);
    expect(() => createPurchase(db, product, supplier, { paid_now: 101 })).toThrow(AppError);
    expect(() => createPurchase(db, product, supplier, { paid_now: -1 })).toThrow(AppError);
  });

  test("individual seller must pay in full", () => {
    const db = freshDb();
    const phone = { brand: "شاومي", model: "X1", imei: "123456789012345", condition: "new" as const };
    const seller = { name: "أحمد", phone: "0123456789", national_id: "23012345678901" };
    const items = [{ kind: "phone" as const, unit_cost: 100, phone }];
    expect(() =>
      purchasesService.createPurchase(db, { kind: "phones", seller, invoice_date: "2026-11-22", items, paid_now: 50 }),
    ).toThrow(AppError);
    const invoice = purchasesService.createPurchase(db, {
      kind: "phones",
      seller,
      invoice_date: "2026-11-22",
      items,
      paid_now: 100,
    });
    expect(invoice.id).toBeTruthy();
  });

  test("free payment spanning two invoices allocates oldest first and sums exactly", () => {
    const db = freshDb();
    const supplier = seedSupplier(db);
    const product = seedProduct(db, 100, 10);
    const inv1 = createPurchase(db, product, supplier, { paid_now: 0 });
    const inv2 = createPurchase(db, product, supplier, { paid_now: 0 });
    const result = paySupplier(db, supplier, { amount: 150 });
    expect(result.allocations).toEqual([
      { doc_id: inv1.id, invoice_number: 1, amount: 100 },
      { doc_id: inv2.id, invoice_number: 2, amount: 50 },
    ]);
    expect(allocationsRepo.invoiceRemaining(db, "purchase_invoice", inv1.id)).toBe(0);
    expect(allocationsRepo.invoiceRemaining(db, "purchase_invoice", inv2.id)).toBe(50);
  });

  test("payment above remaining rejected", () => {
    const db = freshDb();
    const supplier = seedSupplier(db);
    const product = seedProduct(db, 100, 10);
    createPurchase(db, product, supplier, { paid_now: 0 }); // remaining 100
    expect(() => paySupplier(db, supplier, { amount: 101 })).toThrow(AppError);
  });

  test("purchase return on a half-paid invoice: reduces debt first, refunds the excess", () => {
    const db = freshDb();
    const supplier = seedSupplier(db);
    const product = seedProduct(db);
    const invoice = createPurchase(db, product, supplier, { qty: 2, unit_cost: 100, paid_now: 100 });
    expect(allocationsRepo.invoiceRemaining(db, "purchase_invoice", invoice.id)).toBe(100);
    const itemId = (invoice.items[0] as { id: number }).id;
    const ret = returnsService.createPurchaseReturn(db, {
      purchase_invoice_id: invoice.id,
      return_date: "2026-11-22",
      items: [{ purchase_item_id: itemId, qty: 2 }],
    });
    expect(ret.id).toBeTruthy();
    const row = first(db, "SELECT total_refund, debt_reduction FROM purchase_returns WHERE id = ?", [ret.id]);
    expect(row).toMatchObject({ total_refund: 200, debt_reduction: 100 });
    const tx = first(db, "SELECT amount, direction FROM transactions WHERE kind = 'purchase_return'");
    expect(tx).toMatchObject({ amount: 100, direction: "in" });
    expect(allocationsRepo.invoiceRemaining(db, "purchase_invoice", invoice.id)).toBe(0);

    const returnLine = getSupplierStatement(db, supplier).lines.find((line) => line.type === "return");
    expect(returnLine).toMatchObject({
      number: invoice.number,
      return_number: ret.number,
      refund_amount: 200,
      debt_reduction: 100,
    });
    expect(typeof returnLine?.method).toBe("string");
    expect(returnLine?.method).toBeTruthy();
  });

  test("purchase return that fully covers the debt: no cash row, remaining zero", () => {
    const db = freshDb();
    const supplier = seedSupplier(db);
    const product = seedProduct(db);
    const invoice = createPurchase(db, product, supplier, { qty: 2, unit_cost: 100, paid_now: 100 });
    const itemId = (invoice.items[0] as { id: number }).id;
    returnsService.createPurchaseReturn(db, {
      purchase_invoice_id: invoice.id,
      return_date: "2026-11-22",
      items: [{ purchase_item_id: itemId, qty: 1 }],
    });
    // return_total 100, remaining 100 → debt_reduction 100, cash 0 → no cash row.
    expect(first(db, "SELECT COUNT(*) AS n FROM transactions WHERE kind = 'purchase_return'")).toMatchObject({ n: 0 });
    expect(first(db, "SELECT debt_reduction FROM purchase_returns")).toMatchObject({ debt_reduction: 100 });
    expect(allocationsRepo.invoiceRemaining(db, "purchase_invoice", invoice.id)).toBe(0);
  });

  test("dry_run returns the allocation plan without inserting; commit inserts + writes audit_log", () => {
    const db = freshDb();
    const supplier = seedSupplier(db);
    const product = seedProduct(db);
    createPurchase(db, product, supplier, { paid_now: 0 }); // remaining 100
    const plan = paySupplier(db, supplier, { amount: 30, dry_run: true });
    expect(plan.dry_run).toBe(true);
    expect(plan.allocations.reduce((s, a) => s + a.amount, 0)).toBe(30);
    expect(first(db, "SELECT COUNT(*) AS n FROM transactions WHERE kind = 'purchase' AND ref_type = 'supplier_payment'")).toMatchObject({ n: 0 });
    const committed = paySupplier(db, supplier, { amount: 30 });
    expect(committed.dry_run).toBe(false);
    expect(committed.transaction_id).toBeTruthy();
    expect(committed.allocations).toEqual(plan.allocations);
    expect(first(db, "SELECT COUNT(*) AS n FROM transactions WHERE kind = 'purchase' AND ref_type = 'supplier_payment'")).toMatchObject({ n: 1 });
    expect(allocationsRepo.supplierRemaining(db, supplier)).toBe(70);
    const auditCount = (db.prepare("SELECT COUNT(*) AS n FROM audit_log").get() as { n: number }).n;
    expect(auditCount).toBeGreaterThan(0);
  });

  test("dry_run never warns; commit returns a low-balance warning without blocking", () => {
    const db = freshDb();
    const supplier = seedSupplier(db);
    const product = seedProduct(db, 100, 10);
    createPurchase(db, product, supplier, { paid_now: 0 }); // remaining 100
    const plan = paySupplier(db, supplier, { amount: 100, dry_run: true });
    expect(plan.warning).toBeUndefined();
    const committed = paySupplier(db, supplier, { amount: 100 });
    expect(committed.warning).toEqual({
      code: "DRAWER_LOW",
      message_ar: "مبلغ أكبر من الرصيد في الدرج. أكمل العملية بعد سداد الدرج أولاً.",
    });
    expect(allocationsRepo.supplierRemaining(db, supplier)).toBe(0);
  });

  test("a supplier payment from the main safe returns SAFE_LOW and still posts", () => {
    const db = freshDb();
    const supplier = seedSupplier(db);
    const product = seedProduct(db, 100, 10);
    createPurchase(db, product, supplier, { paid_now: 0 });
    const committed = paySupplier(db, supplier, {
      amount: 100,
      payments: [{ account: "main", amount: 100 }],
    });
    expect(committed.warning).toEqual({
      code: "SAFE_LOW",
      message_ar: "رصيد الخزنة الرئيسية أقل من المبلغ",
    });
    expect((db.prepare("SELECT direction, amount FROM transactions WHERE ref_type = 'supplier_payment'").get() as { direction: string; amount: number })).toEqual({ direction: "out", amount: 100 });
    expect(allocationsRepo.supplierRemaining(db, supplier)).toBe(0);
  });

  test("voidPurchase keeps payment_allocations rows; debt ignores the voided invoice", () => {
    const db = freshDb();
    const supplier = seedSupplier(db);
    const product = seedProduct(db);
    const invoice = createPurchase(db, product, supplier, { paid_now: 50 });
    const rowsBefore = allocationsRepo.allocationsOf(db, "purchase_invoice", invoice.id).map((a) => ({ ...a }));
    expect(rowsBefore.length).toBeGreaterThan(0);
    const result = purchasesService.voidPurchase(db, invoice.id);
    expect(result.status).toBe("void");
    // Allocation rows stay after the void — no history rewriting.
    expect(allocationsRepo.allocationsOf(db, "purchase_invoice", invoice.id)).toEqual(rowsBefore);
    expect(first(db, "SELECT COUNT(*) AS n FROM payment_allocations WHERE doc_id = ?", [invoice.id])).toMatchObject({ n: rowsBefore.length });
    // Debt excludes the voided invoice everywhere.
    expect(allocationsRepo.invoiceRemaining(db, "purchase_invoice", invoice.id)).toBe(0);
    expect(allocationsRepo.supplierRemaining(db, supplier)).toBe(0);
    expect(allocationsRepo.openInvoicesBySupplier(db, supplier)).toEqual([]);
    expect(getSupplierStatement(db, supplier).total_remaining).toBe(0);
    expect(getSupplierDebts(db).some((d) => d.id === supplier)).toBe(false);
  });

  test("supplier statement: invoices with paid/returned/remaining", () => {
    const db = freshDb();
    const supplier = seedSupplier(db);
    const product = seedProduct(db);
    const invoice = createPurchase(db, product, supplier, { paid_now: 0 });
    const st = getSupplierStatement(db, supplier);
    expect(st.total_remaining).toBe(100);
    expect(st.invoices.length).toBe(1);
    expect(st.invoices[0]).toMatchObject({
      id: invoice.id,
      paid: 0,
      returned: 0,
      remaining: 100,
    });
  });

  test("supplierDebts: suppliers with debt, largest first, with oldest invoice date", () => {
    const db = freshDb();
    const s1 = seedSupplier(db);
    const s2 = seedSupplier(db);
    const p1 = seedProduct(db, 100, 10);
    const p2 = seedProduct(db, 100, 10);
    createPurchase(db, p1, s1, { paid_now: 0 });
    createPurchase(db, p2, s2, { paid_now: 0 });
    const debts = getSupplierDebts(db);
    expect(debts.length).toBe(2);
    for (const d of debts) {
      expect(d.remaining).toBe(100);
      expect(d.oldest_invoice_date).toBeTruthy();
    }
  });
});

describe("purchase list read-only money fields", () => {
  const listFor = (db: Db, id: number) =>
    getPurchases(db, { search: "", page: 1, page_size: 20 }).items.find(
      (row) => row.id === id,
    );

  test("paid, partial and unpaid invoices report paid/remaining/status in one list query", () => {
    const db = freshDb();
    const supplier = seedSupplier(db);
    const product = seedProduct(db, 100, 10);
    const paid = createPurchase(db, product, supplier, { paid_now: 100 });
    const partial = createPurchase(db, product, supplier, { paid_now: 40 });
    const unpaid = createPurchase(db, product, supplier, { paid_now: 0 });
    expect(listFor(db, paid.id)).toMatchObject({
      paid: 100,
      returned: 0,
      remaining: 0,
      payment_status: "paid",
    });
    expect(listFor(db, partial.id)).toMatchObject({
      paid: 40,
      remaining: 60,
      payment_status: "partial",
    });
    expect(listFor(db, unpaid.id)).toMatchObject({
      paid: 0,
      remaining: 100,
      payment_status: "unpaid",
    });
  });

  test("cash refund does not reduce the remaining; discount refund does", () => {
    const db = freshDb();
    const supplier = seedSupplier(db);
    const product = seedProduct(db, 100, 20);
    const cash = createPurchase(db, product, supplier, { qty: 2, unit_cost: 100, paid_now: 100 });
    const cashItemId = (cash.items[0] as { id: number }).id;
    returnsService.createPurchaseReturn(db, {
      purchase_invoice_id: cash.id,
      return_date: "2026-11-23",
      items: [{ purchase_item_id: cashItemId, qty: 2 }],
    });
    expect(listFor(db, cash.id)).toMatchObject({
      paid: 100,
      returned: 200,
      remaining: 0,
      payment_status: "paid",
    });

    const discount = createPurchase(db, product, supplier, { paid_now: 0 });
    const discountItemId = (discount.items[0] as { id: number }).id;
    returnsService.createPurchaseReturn(db, {
      purchase_invoice_id: discount.id,
      return_date: "2026-11-23",
      items: [{ purchase_item_id: discountItemId, qty: 1 }],
    });
    expect(listFor(db, discount.id)).toMatchObject({
      paid: 0,
      returned: 100,
      remaining: 0,
      payment_status: "paid",
    });
    expect(
      first(db, "SELECT debt_reduction, total_refund - debt_reduction AS cash FROM purchase_returns WHERE purchase_invoice_id = ?", [discount.id]),
    ).toMatchObject({ debt_reduction: 100, cash: 0 });
  });
});
