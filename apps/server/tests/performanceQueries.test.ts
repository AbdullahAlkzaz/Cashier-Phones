import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { migrate, openDb, type Db } from "../src/db/index.js";
import {
  listLedger,
  productHistory,
} from "../src/repositories/inventoryRepository.js";
import { listSales } from "../src/repositories/salesRepository.js";
import { listPurchases } from "../src/repositories/purchasesRepository.js";
import { listTickets } from "../src/repositories/repairsRepository.js";
import {
  listPurchaseReturns,
  listSaleReturns,
} from "../src/repositories/returnsRepository.js";
import { listSalesDashboard } from "../src/repositories/salesDashboardRepository.js";

let db: Db;
beforeEach(() => {
  db = openDb(":memory:");
  migrate(db);
});
afterEach(() => db.close());

function product(name: string): number {
  return Number(
    db
      .prepare(
        "INSERT INTO products(name, type, cost_price, sale_price, qty) VALUES (?, 'accessory', 1000, 2000, 0)",
      )
      .run(name).lastInsertRowid,
  );
}

function movement(productId: number, reason: string, at: string): number {
  const qty = reason === "purchase" ? 5 : -1;
  return Number(
    db
      .prepare(
        "INSERT INTO stock_movements(product_id, qty_change, reason, unit_cost, at) VALUES (?, ?, ?, 1000, ?)",
      )
      .run(productId, qty, reason, at).lastInsertRowid,
  );
}

function invoice(number: number, customerId?: number): number {
  return Number(
    db
      .prepare(
        `INSERT INTO sales_invoices(number, kind, customer_id, invoice_date, subtotal, total, status)
         VALUES (?, 'products', ?, '2026-11-29', 2000, 2000, 'posted')`,
      )
      .run(number, customerId ?? null).lastInsertRowid,
  );
}

describe("paginated ledger", () => {
  it("pages and filters in SQL with the same newest-first order", () => {
    const battery = product("بطارية");
    const cable = product("كابل");
    const ids = [
      movement(battery, "purchase", "2026-11-01 10:00:00"),
      movement(cable, "purchase", "2026-11-02 10:00:00"),
      movement(battery, "sale", "2026-11-03 10:00:00"),
      movement(cable, "sale", "2026-11-04 10:00:00"),
      movement(battery, "adjustment", "2026-11-05 10:00:00"),
    ];
    const first = listLedger(db, { page: 1, pageSize: 2 });
    expect(first.total).toBe(5);
    expect(first.items.map((row) => row.id)).toEqual([ids[4], ids[3]]);
    const second = listLedger(db, { page: 2, pageSize: 2 });
    expect(second.items.map((row) => row.id)).toEqual([ids[2], ids[1]]);
    const third = listLedger(db, { page: 3, pageSize: 2 });
    expect(third.items.map((row) => row.id)).toEqual([ids[0]]);

    const sales = listLedger(db, { reason: "sale", page: 1, pageSize: 10 });
    expect(sales.total).toBe(2);
    expect(sales.items.map((row) => row.id)).toEqual([ids[3], ids[2]]);
    const batteryOnly = listLedger(db, {
      productId: battery,
      page: 1,
      pageSize: 10,
    });
    expect(batteryOnly.items.map((row) => row.id)).toEqual([
      ids[4],
      ids[2],
      ids[0],
    ]);
    const text = listLedger(db, { q: "بطارية", page: 1, pageSize: 10 });
    expect(text.total).toBe(3);
    const ranged = listLedger(db, {
      from: "2026-11-03",
      to: "2026-11-04 23:59:59",
      page: 1,
      pageSize: 10,
    });
    expect(ranged.items.map((row) => row.id)).toEqual([ids[3], ids[2]]);
  });

  it("pages a product history with a SQL running balance", () => {
    const id = product("شاحن");
    const ids = [
      movement(id, "purchase", "2026-11-01 10:00:00"),
      movement(id, "sale", "2026-11-02 10:00:00"),
      movement(id, "sale", "2026-11-03 10:00:00"),
    ];
    const first = productHistory(db, id, 1, 2);
    expect(first.movements_total).toBe(3);
    expect(first.movements.map((row) => row.id)).toEqual([ids[2], ids[1]]);
    expect(first.movements.map((row) => row.balance_after)).toEqual([3, 4]);
    const second = productHistory(db, id, 2, 2);
    expect(second.movements.map((row) => row.id)).toEqual([ids[0]]);
    expect(second.movements[0]?.balance_after).toBe(5);
  });
});

function purchase(number: number): void {
  db.prepare(
    `INSERT INTO purchase_invoices(number, kind, invoice_date, subtotal, total, status)
     VALUES (?, 'products', '2026-11-30', 1000, 1000, 'posted')`,
  ).run(number);
}

function repair(number: number): void {
  db.prepare(
    `INSERT INTO repair_tickets(number, customer_name, customer_phone, device_model, fault, received_at)
     VALUES (?, 'عميل', '01000000000', 'هاتف', 'عطل', '2026-11-30T10:00:00.000Z')`,
  ).run(number);
}

function saleReturn(number: number): void {
  const saleId = invoice(10_000 + number);
  db.prepare(
    `INSERT INTO sales_returns(number, sales_invoice_id, return_date, subtotal, total_refund)
     VALUES (?, ?, '2026-11-30', 1000, 1000)`,
  ).run(number, saleId);
}

function purchaseReturn(number: number): void {
  db.prepare(
    `INSERT INTO purchase_returns(number, purchase_invoice_id, return_date, subtotal, total_refund)
     VALUES (?, NULL, '2026-11-30', 1000, 1000)`,
  ).run(number);
}

describe("document number and text search", () => {
  it("applies exact-first partial number search to every document list", () => {
    for (const number of [20, 2, 12]) {
      invoice(number);
      purchase(number);
      repair(number);
      saleReturn(number);
      purchaseReturn(number);
    }
    const numbers = (rows: Array<Record<string, unknown>>) =>
      rows.map((row) => row.number);
    expect(
      numbers(listPurchases(db, { search: "2", page: 1, pageSize: 10 }).items),
    ).toEqual([2, 12, 20]);
    expect(
      numbers(
        listTickets(db, { search: "2", status: "all", page: 1, pageSize: 10 }).items,
      ),
    ).toEqual([2, 12, 20]);
    expect(
      numbers(listSaleReturns(db, { search: "2", page: 1, pageSize: 10 }).items),
    ).toEqual([2, 12, 20]);
    expect(
      numbers(listPurchaseReturns(db, { search: "2", page: 1, pageSize: 10 }).items),
    ).toEqual([2, 12, 20]);
  });

  it("puts exact document numbers first and keeps contained numbers after them", () => {
    invoice(12);
    invoice(12345);
    invoice(999);
    expect(
      listSales(db, { search: "12345", page: 1, pageSize: 10 }).items.map(
        (row) => row.number,
      ),
    ).toEqual([12345]);
    expect(
      listSales(db, { search: "١٢", page: 1, pageSize: 10 }).items.map(
        (row) => row.number,
      ),
    ).toEqual([12, 12345]);
    expect(listSales(db, { search: "zzz", page: 1, pageSize: 10 }).total).toBe(0);
    expect(listSales(db, { search: "", page: 1, pageSize: 10 }).total).toBe(3);
  });

  it("orders digits-only searches by exact invoice number first, then by containment", () => {
    for (const number of [20, 21, 22, 12, 2, 120]) invoice(number);
    const found = listSales(db, { search: "2", page: 1, pageSize: 10 });
    expect(found.items.map((row) => row.number)).toEqual([2, 120, 12, 22, 21, 20]);
    expect(
      listSales(db, { search: "١٢", page: 1, pageSize: 10 }).items.map(
        (row) => row.number,
      ),
    ).toEqual([12, 120]);
  });

  it("keeps a partial number search reasonably fast on a synthetic ledger", () => {
    db.transaction(() => {
      for (let number = 1; number <= 20_000; number += 1) {
        db.prepare(
          `INSERT INTO sales_invoices(number, kind, invoice_date, subtotal, total, status)
           VALUES (?, 'products', '2026-11-30', 1000, 1000, 'posted')`,
        ).run(number);
      }
    })();
    // One cold run can spike (shared CI). Take the median of five, so a single
    // 53 ms sample does not fail a query that is normally ~3 ms.
    const samples: number[] = [];
    for (let run = 0; run < 5; run += 1) {
      const started = performance.now();
      const found = listSales(db, { search: "1999", page: 1, pageSize: 20 });
      samples.push(performance.now() - started);
      expect(found.items[0]?.number).toBe(1999);
    }
    samples.sort((a, b) => a - b);
    const median = samples[Math.floor(samples.length / 2)]!;
    console.log(
      `numeric partial search median: ${median.toFixed(1)} ms (${samples
        .map((value) => value.toFixed(1))
        .join(", ")})`,
    );
    expect(median).toBeLessThan(100);
  }, 60_000);

  it("keeps customer-name and numeric IMEI searches on the dashboard", () => {
    const customerId = Number(
      db
        .prepare("INSERT INTO customers(name, phone) VALUES (?, ?)")
        .run("أحمد", "01001234567").lastInsertRowid,
    );
    invoice(77, customerId);
    const phoneId = Number(
      db
        .prepare(
          `INSERT INTO phones(brand, model, imei, condition, cost_price, sale_price, status)
           VALUES ('Apple', 'iPhone', ?, 'new', 100000, 200000, 'sold')`,
        )
        .run("490154203237518").lastInsertRowid,
    );
    const phoneInvoice = invoice(88);
    db.prepare(
      `INSERT INTO sales_items(invoice_id, phone_id, qty, unit_price, unit_cost, cost_total, line_total)
       VALUES (?, ?, 1, 200000, 100000, 100000, 200000)`,
    ).run(phoneInvoice, phoneId);

    const byName = listSalesDashboard(db, {
      search: "أحمد",
      page: 1,
      pageSize: 10,
    });
    expect(byName.items.map((row) => row.number)).toEqual([77]);
    const byImei = listSalesDashboard(db, {
      search: "490154203237518",
      page: 1,
      pageSize: 10,
    });
    expect(byImei.items.map((row) => row.number)).toEqual([88]);
    const byNumber = listSalesDashboard(db, {
      search: "٧٧",
      page: 1,
      pageSize: 10,
    });
    expect(byNumber.items.map((row) => row.number)).toEqual([77]);
    expect(
      listSalesDashboard(db, { search: "", page: 1, pageSize: 10 }).total,
    ).toBe(2);
  });
});
