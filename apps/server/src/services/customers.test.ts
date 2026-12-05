import { describe, expect, test } from "vitest";
import { AppError } from "../errors.js";
import * as accountsRepo from "../repositories/accountsRepository.js";
import * as allocationsRepo from "../repositories/paymentAllocationsRepository.js";
import { signedSum, freshDb, nullBusinessUnitCount } from "../testUtils.js";
import {
  collectCustomer,
  createCustomer,
  createCustomerOpening,
  customerRemaining,
  getCustomerDebts,
  getCustomerStatement,
  getCustomerSummary,
  getCustomers,
  setCustomerStatus,
  updateCustomer,
} from "./customersService.js";
import { createSaleReturn } from "./returnsService.js";
import { createSale, voidSale } from "./salesService.js";

type Db = ReturnType<typeof freshDb>;
const DAY = "2026-11-28";

function seedProduct(db: Db, name: string, price = 1000, qty = 10): number {
  const id = Number(
    db
      .prepare(
        "INSERT INTO products(name, type, cost_price, sale_price, qty) VALUES (?, 'accessory', ?, ?, ?)",
      )
      .run(name, Math.floor(price / 2), price, qty).lastInsertRowid,
  );
  db.prepare(
    "INSERT INTO stock_lots(product_id, purchase_item_id, received_at, qty_in, qty_remaining, unit_cost) VALUES (?, NULL, ?, ?, ?, ?)",
  ).run(id, DAY, qty, qty, Math.floor(price / 2));
  db.prepare(
    "INSERT INTO stock_movements(product_id, qty_change, reason, unit_cost) VALUES (?, ?, 'purchase', ?)",
  ).run(id, qty, Math.floor(price / 2));
  return id;
}

function creditSale(
  db: Db,
  customerId: number,
  productId: number,
  payments?: Array<{ account: string; amount: number }>,
) {
  return createSale(db, {
    kind: "products",
    customer_id: customerId,
    invoice_date: DAY,
    items: [
      { kind: "product", product_id: productId, qty: 1, unit_price: 1000 },
    ],
    payments,
  }) as { id: number; number: number; total: number };
}

function saleItemId(db: Db, invoiceId: number): number {
  return (
    db
      .prepare("SELECT id FROM sales_items WHERE invoice_id = ? LIMIT 1")
      .get(invoiceId) as { id: number }
  ).id;
}

function errorCode(fn: () => unknown): string | undefined {
  try {
    fn();
  } catch (error) {
    return error instanceof AppError ? error.code : undefined;
  }
  return undefined;
}

describe("customer debts", () => {
  test("customer CRUD rejects duplicates and records status changes", () => {
    const db = freshDb();
    const customer = createCustomer(db, {
      name: "عميل أول",
      phone: "01000000000",
      credit_limit: 50000,
    });
    expect(customer.credit_limit).toBe(50000);
    expect(() => createCustomer(db, { name: "عميل أول" })).toThrow(AppError);
    const updated = updateCustomer(db, customer.id, { name: "عميل معدّل" });
    expect(updated.name).toBe("عميل معدّل");
    expect(() => updateCustomer(db, customer.id, { name: "عميل معدّل" })).toThrow(
      AppError,
    );
    expect(setCustomerStatus(db, customer.id, { is_active: false }).is_active).toBe(
      0,
    );
    expect(() =>
      createCustomerOpening(db, customer.id, {
        opening_date: DAY,
        total: 100,
      }),
    ).toThrow(AppError);
    db.close();
  });

  test("opening balance is a debt document with no cash movement", () => {
    const db = freshDb();
    const customer = createCustomer(db, { name: "عميل رصيد" });
    const opening = createCustomerOpening(db, customer.id, {
      opening_date: DAY,
      total: 25000,
      notes: "رصيد سابق",
    });
    expect(customerRemaining(db, customer.id)).toBe(25000);
    expect(
      (
        db
          .prepare(
            "SELECT COUNT(*) AS n FROM transactions WHERE ref_type = 'customer_opening'",
          )
          .get() as { n: number }
      ).n,
    ).toBe(0);
    expect(() =>
      createCustomerOpening(db, customer.id, { opening_date: DAY, total: 100 }),
    ).toThrow(AppError);
    expect(getCustomerSummary(db, customer.id).stats).toMatchObject({
      opening_count: 1,
      openings_total: 25000,
      remaining: 25000,
    });
    expect(opening.total).toBe(25000);
    db.close();
  });

  test("credit sale requires a named customer and creates a debt without cash", () => {
    const db = freshDb();
    const product = seedProduct(db, "شاحن آجل");
    expect(() => creditSale(db, 0, product, [{ account: "shop", amount: 500 }])).toThrow(
      AppError,
    );
    expect(() =>
      createSale(db, {
        kind: "products",
        invoice_date: DAY,
        items: [{ kind: "product", product_id: product, qty: 1, unit_price: 1000 }],
        payments: [{ account: "shop", amount: 500 }],
      }),
    ).toThrow(AppError);
    const customer = createCustomer(db, { name: "عميل آجل", credit_limit: 10000 });
    const invoice = creditSale(db, customer.id, product, [
      { account: "shop", amount: 400 },
    ]);
    expect(customerRemaining(db, customer.id)).toBe(600);
    expect(
      (
        db
          .prepare(
            "SELECT COALESCE(SUM(amount), 0) AS n FROM transactions WHERE ref_type = 'sales_invoice'",
          )
          .get() as { n: number }
      ).n,
    ).toBe(400);
    expect(
      allocationsRepo.invoiceRemaining(db, "sales_invoice", invoice.id),
    ).toBe(600);
    db.close();
  });

  test("full credit sale posts no transactions at all", () => {
    const db = freshDb();
    const product = seedProduct(db, "كابل آجل");
    const customer = createCustomer(db, { name: "عميل كامل", credit_limit: 10000 });
    const invoice = creditSale(db, customer.id, product, []);
    expect(
      (
        db
          .prepare("SELECT COUNT(*) AS n FROM transactions WHERE ref_type = 'sales_invoice'")
          .get() as { n: number }
      ).n,
    ).toBe(0);
    expect(allocationsRepo.invoiceRemaining(db, "sales_invoice", invoice.id)).toBe(1000);
    expect(customerRemaining(db, customer.id)).toBe(1000);
    db.close();
  });

  test("credit limit: NULL means unlimited, 0 forbids credit, positive caps the balance", () => {
    const db = freshDb();
    const product = seedProduct(db, "حد ائتمان", 1000, 30);
    const unlimited = createCustomer(db, { name: "بدون حد" });
    expect(unlimited.credit_limit).toBeNull();
    creditSale(db, unlimited.id, product, []);
    creditSale(db, unlimited.id, product, []);
    expect(customerRemaining(db, unlimited.id)).toBe(2000);

    const blocked = createCustomer(db, { name: "ممنوع الآجل", credit_limit: 0 });
    expect(blocked.credit_limit).toBe(0);
    expect(() => creditSale(db, blocked.id, product, [])).toThrow(AppError);

    const limited = createCustomer(db, { name: "بحد", credit_limit: 1000 });
    creditSale(db, limited.id, product, []);
    expect(customerRemaining(db, limited.id)).toBe(1000);
    expect(() => creditSale(db, limited.id, product, [])).toThrow(AppError);
    db.close();
  });

  test("credit limit includes the existing balance", () => {
    const db = freshDb();
    const product = seedProduct(db, "سماعة", 1000, 20);
    const customer = createCustomer(db, { name: "عميل حد", credit_limit: 900 });
    creditSale(db, customer.id, product, [{ account: "shop", amount: 500 }]);
    expect(() =>
      creditSale(db, customer.id, product, [{ account: "shop", amount: 500 }]),
    ).toThrow(AppError);
    expect(customerRemaining(db, customer.id)).toBe(500);
    db.close();
  });

  test("dry run previews oldest-first allocation and commit links splits to cash rows", () => {
    const db = freshDb();
    db.prepare("INSERT INTO accounts(code,name,type) VALUES ('instapay','إنستاباي','instapay')").run();
    const product = seedProduct(db, "قطعة", 1000, 20);
    const customer = createCustomer(db, { name: "عميل تحصيل", credit_limit: 20000 });
    createCustomerOpening(db, customer.id, { opening_date: "2026-11-20", total: 5000 });
    const first = creditSale(db, customer.id, product, []);
    expect(first).toBeTruthy();
    const preview = collectCustomer(db, customer.id, {
      amount: 3000,
      dry_run: true,
    });
    expect(preview.dry_run).toBe(true);
    expect(preview.transaction_id).toBeUndefined();
    expect(preview.allocations).toHaveLength(1);
    expect(preview.allocations[0]).toMatchObject({
      doc_type: "customer_opening",
      amount: 3000,
    });
    expect(
      (
        db
          .prepare("SELECT COUNT(*) AS n FROM transactions WHERE ref_type = 'customer_payment'")
          .get() as { n: number }
      ).n,
    ).toBe(0);

    const committed = collectCustomer(db, customer.id, {
      amount: 6000,
      payments: [
        { account: "shop", amount: 5000 },
        { account: "instapay", amount: 1000 },
      ],
    });
    expect(committed.dry_run).toBe(false);
    expect(committed.allocations.map((a) => a.amount)).toEqual([5000, 1000]);
    const txs = db
      .prepare(
        `SELECT t.id, t.amount, a.code FROM transactions t
         JOIN accounts a ON a.id = t.account_id
         WHERE t.ref_type = 'customer_payment' ORDER BY t.id`,
      )
      .all() as Array<{ id: number; amount: number; code: string }>;
    expect(txs.map((t) => `${t.code}:${t.amount}`)).toEqual([
      "shop:5000",
      "instapay:1000",
    ]);
    const perTx = db
      .prepare(
        `SELECT t.id, COALESCE(SUM(a.amount), 0) AS n FROM transactions t
         LEFT JOIN payment_allocations a ON a.transaction_id = t.id
         WHERE t.ref_type = 'customer_payment' GROUP BY t.id ORDER BY t.id`,
      )
      .all() as Array<{ id: number; n: number }>;
    expect(perTx).toEqual([
      { id: txs[0]!.id, n: 5000 },
      { id: txs[1]!.id, n: 1000 },
    ]);
    expect(customerRemaining(db, customer.id)).toBe(0);
    expect(() =>
      collectCustomer(db, customer.id, { amount: 1 }),
    ).toThrow(AppError);
    const shop = accountsRepo.findAccount(db, "shop")!;
    expect(signedSum(db, shop.id)).toBe(5000);
    expect(nullBusinessUnitCount(db)).toBe(0);
    db.close();
  });

  test("statement mixes sales, openings, collections and returns", () => {
    const db = freshDb();
    const product = seedProduct(db, "منتج كشف", 1000, 20);
    const customer = createCustomer(db, { name: "عميل كشف", credit_limit: 20000 });
    createCustomerOpening(db, customer.id, { opening_date: "2026-11-20", total: 5000 });
    creditSale(db, customer.id, product, [{ account: "shop", amount: 200 }]);
    collectCustomer(db, customer.id, { amount: 1000, note: "دفعة نقدية" });
    const statement = getCustomerStatement(db, customer.id);
    expect(statement.documents).toHaveLength(2);
    expect(statement.lines.map((line) => line.type)).toEqual([
      "opening",
      "sale",
      "payment",
      "payment",
    ]);
    expect(statement.lines[2]).toMatchObject({
      amount: -200,
      method: "خزنة المحل",
      status: "paid",
    });
    expect(statement.lines[3]).toMatchObject({ amount: -1000, status: "paid" });
    expect(statement.cards).toMatchObject({
      sales: 1000,
      openings: 5000,
      collected: 1200,
      remaining: 4800,
    });
    expect(statement.total_remaining).toBe(4800);
    db.close();
  });

  test("sale with a later collection cannot be voided until it is reversed", () => {
    const db = freshDb();
    const product = seedProduct(db, "هاتف", 1000, 20);
    const customer = createCustomer(db, { name: "عميل إلغاء", credit_limit: 20000 });
    const invoice = creditSale(db, customer.id, product, [
      { account: "shop", amount: 1000 },
    ]);
    expect(() => voidSale(db, invoice.id)).not.toThrow();
    expect(
      (
        db
          .prepare("SELECT status FROM sales_invoices WHERE id = ?")
          .get(invoice.id) as { status: string }
      ).status,
    ).toBe("void");
    const second = creditSale(db, customer.id, product, [
      { account: "shop", amount: 500 },
    ]);
    collectCustomer(db, customer.id, { amount: 500 });
    expect(() => voidSale(db, second.id)).toThrow(AppError);
    db.close();
  });

  test("deactivation refuses to hide an unpaid customer", () => {
    const db = freshDb();
    const product = seedProduct(db, "عميل مدين", 1000, 5);
    const customer = createCustomer(db, { name: "عميل موقوف" });
    creditSale(db, customer.id, product, []);
    let statusError: unknown;
    try {
      setCustomerStatus(db, customer.id, { is_active: false });
    } catch (error) {
      statusError = error;
    }
    expect(statusError).toBeInstanceOf(AppError);
    expect((statusError as AppError).code).toBe("CUSTOMER_HAS_DEBT");
    expect((statusError as AppError).messageAr).toBe(
      "العميل عليه 10.00 ج.م. حصّل الدين الأول قبل الإيقاف.",
    );
    expect(repoCustomerActive(db, customer.id)).toBe(1);
    db.close();
  });

  test("customerDebts includes inactive debtors, skips settled customers and sorts by amount", () => {
    const db = freshDb();
    const product = seedProduct(db, "ديون مرتبة", 1000, 10);
    const big = createCustomer(db, { name: "عميل كبير" });
    const small = createCustomer(db, { name: "عميل صغير" });
    const clean = createCustomer(db, { name: "عميل مسدد" });
    creditSale(db, big.id, product, []);
    creditSale(db, small.id, product, [{ account: "shop", amount: 600 }]);
    db.prepare("UPDATE customers SET is_active = 0 WHERE id = ?").run(small.id);
    const debts = getCustomerDebts(db, { page: 1, pageSize: 20 });
    expect(debts.total).toBe(2);
    expect(debts.items.map((row) => row.id)).toEqual([big.id, small.id]);
    expect(debts.items.map((row) => row.remaining)).toEqual([1000, 400]);
    expect(debts.items.some((row) => row.id === clean.id)).toBe(false);
    db.close();
  });

  test("all customer debt views agree after a voided document, a partial return and a split collection", () => {
    const db = freshDb();
    db.prepare("INSERT INTO accounts(code,name,type) VALUES ('instapay','إنستاباي','instapay')").run();
    const product = seedProduct(db, "اتساق المتبقي", 1000, 50);
    const customer = createCustomer(db, { name: "عميل الاتساق", credit_limit: 100000 });
    createCustomerOpening(db, customer.id, {
      opening_date: "2026-11-20",
      total: 5000,
    });

    const partial = creditSale(db, customer.id, product, [
      { account: "shop", amount: 400 },
    ]);
    createSaleReturn(db, {
      sales_invoice_id: partial.id,
      return_date: DAY,
      items: [{ sales_item_id: saleItemId(db, partial.id), qty: 1, restock: true }],
    });

    const voided = creditSale(db, customer.id, product, []);
    createSaleReturn(db, {
      sales_invoice_id: voided.id,
      return_date: DAY,
      items: [{ sales_item_id: saleItemId(db, voided.id), qty: 1, restock: true }],
    });
    db.prepare("UPDATE sales_invoices SET status = 'void' WHERE id = ?").run(voided.id);

    creditSale(db, customer.id, product, []);
    collectCustomer(db, customer.id, {
      amount: 5500,
      payments: [
        { account: "shop", amount: 3000 },
        { account: "instapay", amount: 2500 },
      ],
    });

    const listed = getCustomers(db, {
      search: "",
      status: "all",
      dueOnly: false,
      page: 1,
      pageSize: 20,
    }).items.find((row) => row.id === customer.id)!;
    const debtRow = getCustomerDebts(db, { page: 1, pageSize: 20 }).items.find(
      (row) => row.id === customer.id,
    )!;
    const summary = getCustomerSummary(db, customer.id).stats.remaining;
    const statement = getCustomerStatement(db, customer.id);
    const openDocuments = allocationsRepo
      .openDocumentsByCustomer(db, customer.id)
      .reduce((sum, doc) => sum + doc.remaining, 0);

    expect([
      listed.remaining,
      debtRow.remaining,
      summary,
      statement.total_remaining,
      statement.cards.remaining,
      openDocuments,
      customerRemaining(db, customer.id),
    ]).toEqual([500, 500, 500, 500, 500, 500, 500]);
    expect(statement.lines.filter((line) => line.type === "return")).toHaveLength(1);
    db.close();
  });

  test("a stale preview is rejected when a collection changes the distribution", () => {
    const db = freshDb();
    db.prepare("INSERT INTO accounts(code,name,type) VALUES ('instapay','إنستاباي','instapay')").run();
    const product = seedProduct(db, "توزيع قديم", 1000, 20);
    const customer = createCustomer(db, { name: "عميل توزيع", credit_limit: 20000 });
    createCustomerOpening(db, customer.id, {
      opening_date: "2026-11-20",
      total: 5000,
    });
    creditSale(db, customer.id, product, []);
    const preview = collectCustomer(db, customer.id, { amount: 2000, dry_run: true });
    expect(preview.allocations.map((row) => [row.doc_type, row.amount])).toEqual([
      ["customer_opening", 2000],
    ]);

    collectCustomer(db, customer.id, {
      amount: 4000,
      payments: [{ account: "shop", amount: 4000 }],
    });
    expect(
      errorCode(() =>
        collectCustomer(db, customer.id, {
          amount: 2000,
          expected_allocations: preview.allocations.map(({ doc_type, doc_id, amount }) => ({
            doc_type,
            doc_id,
            amount,
          })),
        }),
      ),
    ).toBe("CUSTOMER_PAYMENT_PLAN_MISMATCH");
    expect(
      errorCode(() => collectCustomer(db, customer.id, { amount: 0 })),
    ).toBe("CUSTOMER_PAYMENT_INVALID");
    db.close();
  });
});

describe("customer collection payment accounts", () => {
  test("wallet is accepted while the main safe and the service box are rejected", () => {
    const db = freshDb();
    db.prepare("INSERT INTO accounts(code,name,type) VALUES ('wallet3','محفظة تحصيل','wallet')").run();
    const product = seedProduct(db, "قطعة تحصيل", 1000, 5);
    const customer = createCustomer(db, { name: "عميل حساب", credit_limit: 50000 });
    creditSale(db, customer.id, product, []);

    expect(
      errorCode(() =>
        collectCustomer(db, customer.id, {
          amount: 100,
          payments: [{ account: "main", amount: 100 }],
        }),
      ),
    ).toBe("PAYMENT_ACCOUNT_INVALID");
    expect(
      errorCode(() =>
        collectCustomer(db, customer.id, {
          amount: 100,
          payments: [{ account: "services", amount: 100 }],
        }),
      ),
    ).toBe("PAYMENT_ACCOUNT_INVALID");

    collectCustomer(db, customer.id, {
      amount: 100,
      payments: [{ account: "wallet3", amount: 100 }],
    });
    expect(
      db
        .prepare(
          `SELECT t.amount, a.code FROM transactions t
           JOIN accounts a ON a.id = t.account_id
           WHERE t.ref_type = 'customer_payment'`,
        )
        .get(),
    ).toMatchObject({ amount: 100, code: "wallet3" });
    db.close();
  });
});

function repoCustomerActive(db: Db, id: number): number {
  return (
    db.prepare("SELECT is_active FROM customers WHERE id = ?").get(id) as {
      is_active: number;
    }
  ).is_active;
}
