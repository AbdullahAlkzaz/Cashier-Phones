import { describe, expect, it } from "vitest";
import type { Db } from "../src/db/index.js";
import { freshDb } from "../src/testUtils.js";
import { getProfitReport, resolvePeriod } from "../src/services/reportsService.js";
import {
  getSalesDashboard,
  getSalesDashboardSummary,
  scopeFor,
} from "../src/services/salesDashboardService.js";

const now = Date.parse("2026-12-05T10:00:00Z");

function product(db: Db): number {
  return Number(
    db
      .prepare(
        "INSERT INTO products(name, type, cost_price, sale_price, qty) VALUES ('جهاز', 'accessory', 5000, 10000, 10)",
      )
      .run().lastInsertRowid,
  );
}

function sale(
  db: Db,
  input: {
    number: number;
    date: string;
    qty: number;
    total: number;
    costTotal: number;
    unitCost: number;
  },
): { invoiceId: number; itemId: number } {
  const invoiceId = Number(
    db
      .prepare(
        `INSERT INTO sales_invoices(number, kind, invoice_date, subtotal, discount, tax_rate_bp, tax, total, status)
         VALUES (?, 'products', ?, ?, 0, 0, 0, ?, 'posted')`,
      )
      .run(input.number, input.date, input.total, input.total).lastInsertRowid,
  );
  const itemId = Number(
    db
      .prepare(
        `INSERT INTO sales_items(invoice_id, product_id, qty, unit_price, unit_cost, discount, line_total, cost_total)
         VALUES (?, ?, ?, ?, ?, 0, ?, ?)`,
      )
      .run(
        invoiceId,
        product(db),
        input.qty,
        input.total / input.qty,
        input.unitCost,
        input.total,
        input.costTotal,
      ).lastInsertRowid,
  );
  return { invoiceId, itemId };
}

function ret(
  db: Db,
  input: {
    number: number;
    invoiceId: number;
    itemId: number | null;
    date: string;
    qty: number;
    total: number;
    unitCost: number;
    restock: 0 | 1;
  },
): void {
  const returnId = Number(
    db
      .prepare(
        `INSERT INTO sales_returns(number, sales_invoice_id, return_date, subtotal, tax, total_refund)
         VALUES (?, ?, ?, ?, 0, ?)`,
      )
      .run(input.number, input.invoiceId, input.date, input.total, input.total)
      .lastInsertRowid,
  );
  const productId = (
    db.prepare("SELECT product_id FROM sales_items WHERE invoice_id = ? LIMIT 1").get(input.invoiceId) as {
      product_id: number;
    }
  ).product_id;
  db.prepare(
    `INSERT INTO sales_return_items(return_id, sales_item_id, product_id, qty, unit_refund, unit_cost, line_total, restock)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    returnId,
    input.itemId,
    productId,
    input.qty,
    input.total / input.qty,
    input.unitCost,
    input.total,
    input.restock,
  );
}

/** Dashboard cards (month profit) and the invoice list profit for the same state. */
function dashboard(db: Db) {
  const scope = scopeFor(db, { isOwner: true, now });
  const list = getSalesDashboard(db, { search: "", page: 1, page_size: 50 }, scope);
  return {
    listProfit: (list.items[0] as { profit: number }).profit,
    monthProfit: getSalesDashboardSummary(db, scope, now).month_profit,
  };
}

describe("return cost in profit (D9)", () => {
  it("full healthy return of a two-lot sale is exactly zero", () => {
    const db = freshDb();
    const s = sale(db, {
      number: 1,
      date: "2026-12-02",
      qty: 2,
      total: 20_000,
      costTotal: 11_001,
      unitCost: 5_501,
    });
    ret(db, {
      number: 1,
      invoiceId: s.invoiceId,
      itemId: s.itemId,
      date: "2026-12-03",
      qty: 2,
      total: 20_000,
      unitCost: 5_501,
      restock: 1,
    });

    const report = getProfitReport(db, resolvePeriod("2026-12-01", "2026-12-31"));
    expect(report.summary).toEqual({
      net_sales: 0,
      net_cost: 0,
      damaged_cost: 0,
      profit: 0,
    });
    expect(dashboard(db)).toEqual({ listProfit: 0, monthProfit: 0 });
    db.close();
  });

  it("two partial healthy returns allocate exactly the line cost", () => {
    const db = freshDb();
    const s = sale(db, {
      number: 1,
      date: "2026-12-02",
      qty: 2,
      total: 20_000,
      costTotal: 11_001,
      unitCost: 5_501,
    });
    // First piece: round(11001 × 1 / 2) − 0 = 5501.
    ret(db, {
      number: 1,
      invoiceId: s.invoiceId,
      itemId: s.itemId,
      date: "2026-12-02",
      qty: 1,
      total: 10_000,
      unitCost: 5_501,
      restock: 1,
    });
    // Second piece: round(11001 × 2 / 2) − 5501 = 11001 − 5501 = 5500.
    ret(db, {
      number: 2,
      invoiceId: s.invoiceId,
      itemId: s.itemId,
      date: "2026-12-03",
      qty: 1,
      total: 10_000,
      unitCost: 5_501,
      restock: 1,
    });

    const report = getProfitReport(db, resolvePeriod("2026-12-01", "2026-12-31"));
    // 12-02 holds the sale (cost 11,001) and the first return (credit 5,501) → 5,500.
    expect(report.days[0]!.net_cost).toBe(5_500);
    // 12-03 holds the second return only (credit 5,500).
    expect(report.days[1]!.net_cost).toBe(-5_500);
    expect(report.summary.net_cost).toBe(0);
    expect(report.summary.profit).toBe(0);
    expect(dashboard(db)).toEqual({ listProfit: 0, monthProfit: 0 });
    db.close();
  });

  it("damaged full return keeps the cost as a loss", () => {
    const db = freshDb();
    const s = sale(db, {
      number: 1,
      date: "2026-12-02",
      qty: 1,
      total: 10_000,
      costTotal: 6_000,
      unitCost: 6_000,
    });
    ret(db, {
      number: 1,
      invoiceId: s.invoiceId,
      itemId: s.itemId,
      date: "2026-12-03",
      qty: 1,
      total: 10_000,
      unitCost: 6_000,
      restock: 0,
    });

    const report = getProfitReport(db, resolvePeriod("2026-12-01", "2026-12-31"));
    expect(report.summary).toEqual({
      net_sales: 0,
      net_cost: 6_000,
      damaged_cost: 6_000,
      profit: -6_000,
    });
    expect(dashboard(db)).toEqual({ listProfit: -6_000, monthProfit: -6_000 });
    db.close();
  });

  it("mixed healthy and damaged pieces split the exact cost", () => {
    const db = freshDb();
    const s = sale(db, {
      number: 1,
      date: "2026-12-02",
      qty: 2,
      total: 20_000,
      costTotal: 11_001,
      unitCost: 5_501,
    });
    // Healthy piece: 5501 credited back.
    ret(db, {
      number: 1,
      invoiceId: s.invoiceId,
      itemId: s.itemId,
      date: "2026-12-02",
      qty: 1,
      total: 10_000,
      unitCost: 5_501,
      restock: 1,
    });
    // Damaged piece: remaining 5500 stays a cost and is reported as damaged_cost.
    ret(db, {
      number: 2,
      invoiceId: s.invoiceId,
      itemId: s.itemId,
      date: "2026-12-03",
      qty: 1,
      total: 10_000,
      unitCost: 5_501,
      restock: 0,
    });

    const report = getProfitReport(db, resolvePeriod("2026-12-01", "2026-12-31"));
    expect(report.summary).toEqual({
      net_sales: 0,
      net_cost: 5_500,
      damaged_cost: 5_500,
      profit: -5_500,
    });
    expect(dashboard(db)).toEqual({ listProfit: -5_500, monthProfit: -5_500 });
    db.close();
  });

  it("allocates cumulatively when returns land in different months", () => {
    const db = freshDb();
    const s = sale(db, {
      number: 1,
      date: "2026-11-29",
      qty: 2,
      total: 20_000,
      costTotal: 11_001,
      unitCost: 5_501,
    });
    ret(db, {
      number: 1,
      invoiceId: s.invoiceId,
      itemId: s.itemId,
      date: "2026-11-30",
      qty: 1,
      total: 10_000,
      unitCost: 5_501,
      restock: 1,
    });
    ret(db, {
      number: 2,
      invoiceId: s.invoiceId,
      itemId: s.itemId,
      date: "2026-12-01",
      qty: 1,
      total: 10_000,
      unitCost: 5_501,
      restock: 1,
    });

    const november = getProfitReport(db, resolvePeriod("2026-11-01", "2026-11-30"));
    const december = getProfitReport(db, resolvePeriod("2026-12-01", "2026-12-31"));
    // November sale 20,000, cost 11,001, healthy return of 10,000 allocated 5,501.
    expect(november.summary).toEqual({
      net_sales: 10_000,
      net_cost: 5_500,
      damaged_cost: 0,
      profit: 4_500,
    });
    // December sees only the second return: no sale, cost credit 5,500.
    expect(december.summary).toEqual({
      net_sales: -10_000,
      net_cost: -5_500,
      damaged_cost: 0,
      profit: -4_500,
    });
    // The two allocations are 5,501 + 5,500 = 11,001, never 5,501 twice.
    expect(november.days.find((day) => day.date === "2026-11-30")!.net_cost).toBe(-5_501);
    expect(december.days[0]!.net_cost).toBe(-5_500);
    db.close();
  });

  it("falls back to qty × unit_cost when a return line has no sales_item_id", () => {
    const db = freshDb();
    const s = sale(db, {
      number: 1,
      date: "2026-12-02",
      qty: 2,
      total: 20_000,
      costTotal: 12_000,
      unitCost: 6_000,
    });
    // Legacy unlinked line: healthy, keeps the restock filter and uses its own unit_cost.
    ret(db, {
      number: 1,
      invoiceId: s.invoiceId,
      itemId: null,
      date: "2026-12-03",
      qty: 1,
      total: 1_000,
      unitCost: 2_500,
      restock: 1,
    });
    // Legacy unlinked damaged line: reported as damaged cost, not credited back.
    ret(db, {
      number: 2,
      invoiceId: s.invoiceId,
      itemId: null,
      date: "2026-12-04",
      qty: 1,
      total: 500,
      unitCost: 700,
      restock: 0,
    });

    const report = getProfitReport(db, resolvePeriod("2026-12-01", "2026-12-31"));
    expect(report.summary).toEqual({
      // Sales 20,000 − refunds 1,500 = 18,500; cost 12,000 − healthy 2,500 = 9,500.
      net_sales: 18_500,
      net_cost: 9_500,
      damaged_cost: 700,
      profit: 9_000,
    });
    expect(dashboard(db)).toEqual({ listProfit: 9_000, monthProfit: 9_000 });
    db.close();
  });
});
